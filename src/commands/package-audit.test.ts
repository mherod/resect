import { expect, test } from "bun:test";
import path from "node:path";
import { cleanup, makeFixture, runCli } from "./__test-helpers.ts";
import { auditPackage } from "./package-audit.ts";

test("previews a newly reachable framework dependency through a workspace move", async () => {
	const directory = await makeFixture("package-audit-move", {
		"pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*\n",
		"tsconfig.json": JSON.stringify({
			compilerOptions: {
				moduleResolution: "bundler",
				module: "esnext",
				paths: { "@fixture/helpers": ["./packages/helpers/src/index.ts"] },
			},
			include: ["apps/**/*.ts", "packages/**/*.ts"],
		}),
		"apps/web/package.json": JSON.stringify({
			name: "@fixture/web",
			dependencies: { "@fixture/helpers": "workspace:*" },
		}),
		"apps/web/src/widget.ts":
			'import "@fixture/helpers";\nexport const widget = 1;\n',
		"packages/helpers/package.json": JSON.stringify({
			name: "@fixture/helpers",
			exports: "./src/index.ts",
		}),
		"packages/helpers/src/index.ts": 'import "next/image";\n',
		"packages/ui/package.json": JSON.stringify({
			name: "@fixture/ui",
			dependencies: { "@fixture/helpers": "workspace:*" },
			restrictedDependencies: ["next"],
			exports: {
				".": { import: "./src/index.ts", require: "./src/index.ts" },
				"./widgets/*": "./src/widgets/*.ts",
			},
		}),
		"packages/ui/src/index.ts": "export const keep = 1;\n",
		"packages/ui/src/widgets/keep.ts": "export const keepWidget = 1;\n",
	});
	const packageDirectory = path.join(directory, "packages/ui");
	const moveSource = path.join(directory, "apps/web/src/widget.ts");
	const moveTarget = path.join(packageDirectory, "src/widgets/widget.ts");
	try {
		const report = await auditPackage({
			directory: packageDirectory,
			moveSource,
			moveTarget,
			strict: true,
		});
		expect(report.boundary.status).toBe("complete");
		expect(report.boundary.entries.flatMap((entry) => entry.findings)).toEqual(
			[]
		);
		expect(report.move?.status).toBe("planned");
		expect(report.success).toBe(false);
		if (report.move?.status === "planned") {
			expect(
				report.move.introduced.map(
					({ subpath, conditions, dependency, path: steps }) => [
						subpath,
						conditions,
						dependency,
						steps.map((step) => step.specifier),
					]
				)
			).toEqual([
				[
					".",
					["import"],
					"next",
					["./widgets/widget", "@fixture/helpers", "next/image"],
				],
				[
					".",
					["require"],
					"next",
					["./widgets/widget", "@fixture/helpers", "next/image"],
				],
				["./widgets/widget", [], "next", ["@fixture/helpers", "next/image"]],
			]);
		}
		expect(await Bun.file(moveSource).exists()).toBe(true);
		expect(await Bun.file(moveTarget).exists()).toBe(false);
		expect(
			await Bun.file(path.join(packageDirectory, "src/index.ts")).text()
		).toBe("export const keep = 1;\n");
	} finally {
		await cleanup(directory);
	}
});

test("runs real Node smoke checks only when expressly requested", async () => {
	const directory = await makeFixture("package-audit-opt-in", {
		"package.json": JSON.stringify({
			name: "fixture-ui",
			exports: {
				types: "./dist/index.d.ts",
				import: "./dist/index.mjs",
				require: "./dist/index.cjs",
			},
		}),
		"dist/index.d.ts": "export declare const widget: string;",
		"dist/index.mjs": 'export const widget = "ready";',
		"src/index.cts": 'export const widget = "ready";',
	});
	try {
		const baseArgs = ["package-audit", directory, "--json"];
		const staticOnly = await runCli(baseArgs);
		expect(staticOnly.exitCode).toBe(0);
		expect(staticOnly.stdout).not.toContain('"runtime"');

		const runtime = await runCli([...baseArgs, "--node"]);
		expect(runtime.exitCode).toBe(1);
		expect(runtime.stdout).toContain('"runtime"');
		expect(runtime.stdout).toContain('"mode": "import"');
		expect(runtime.stdout).toContain('"status": "passed"');
		expect(runtime.stdout).toContain('"mode": "require"');
		expect(runtime.stdout).toContain('"status": "failed"');
		expect(runtime.stdout).toContain("index.cjs");
	} finally {
		await cleanup(directory);
	}
});
