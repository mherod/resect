import { expect, test } from "bun:test";
import path from "node:path";
import { loadProject } from "../core/project.ts";
import { setLargeProjectSourceFiles } from "../core/project-scale.ts";
import { runTypeCheckDetailed } from "../core/verify.ts";
import { moveTool } from "../mcp-tools/mutating.ts";
import { cleanup, makeFixture, runCli } from "./__test-helpers.ts";
import { moveBatch } from "./move-batch.ts";

const sourcePath = "packages/source/src/move-me.ts";
const destinationPath = "packages/destination/src/move-me.ts";
const finalPath = "packages/final/src/move-me.ts";
const consumerConfig = "packages/consumer/tsconfig.json";
const consumerFiles = [
	"packages/consumer/src/aliased.ts",
	"packages/consumer/src/relative.ts",
] as const;

async function makeWorkspaceFixture(linkDestination: boolean): Promise<string> {
	const compilerOptions = {
		module: "ESNext",
		moduleResolution: "Bundler",
		types: [],
	};
	const packages = ["source", "destination", "final", "consumer"];
	const files: Record<string, string> = {
		"package.json": JSON.stringify({
			name: "move-workspace-fixture",
			private: true,
			workspaces: ["packages/*"],
		}),
		"tsconfig.json": JSON.stringify({
			references: packages.map((name) => ({ path: `./packages/${name}` })),
		}),
		"packages/source/src/index.ts": 'export { moveMe } from "./move-me";\n',
		"packages/destination/src/index.ts": "export const existing = 0;\n",
		"packages/final/src/index.ts": "export const existing = 0;\n",
		[sourcePath]: "export const moveMe = 1;\n",
		[consumerFiles[0]]:
			'import { moveMe } from "@source/move-me"; export const value = moveMe;\n',
		[consumerFiles[1]]:
			'import { moveMe } from "../../source/src/move-me"; export const value = moveMe;\n',
	};
	for (const name of packages) {
		files[`packages/${name}/package.json`] = JSON.stringify({
			name: `@fixture/${name}`,
			type: "module",
			exports: { ".": "./src/index.ts" },
		});
		files[`packages/${name}/tsconfig.json`] = JSON.stringify({
			compilerOptions: {
				...compilerOptions,
				...(name === "consumer"
					? {
							paths: {
								"@source/*": ["../source/src/*"],
								"@fixture/final": ["../final/src/index.ts"],
								...(linkDestination
									? {
											"@fixture/destination": ["../destination/src/index.ts"],
										}
									: {}),
							},
						}
					: { composite: true }),
			},
			include: ["src/**/*.ts"],
		});
	}
	return makeFixture("move-workspace", files, { outsideRepo: true });
}

async function verifyConsumer(dir: string) {
	return runTypeCheckDetailed(loadProject(path.join(dir, consumerConfig)));
}

test("single CLI workspace move previews and applies both sibling imports", async () => {
	const dir = await makeWorkspaceFixture(true);
	try {
		expect((await verifyConsumer(dir)).errors).toEqual([]);
		const args = [
			"move",
			sourcePath,
			destinationPath,
			"-p",
			".",
			"--workspace",
			"--verify",
			"--json",
		];
		const cliOptions = {
			cwd: dir,
			env: {
				PATH: [
					path.resolve(import.meta.dir, "../../node_modules/.bin"),
					process.env.PATH ?? "",
				].join(path.delimiter),
			},
		};
		const preview = await runCli([...args, "--dry-run"], cliOptions);
		expect(preview.exitCode).toBe(0);
		for (const file of consumerFiles) {
			expect(preview.stdout).toContain(path.relative("packages/source", file));
		}
		expect(await Bun.file(path.join(dir, sourcePath)).exists()).toBeTrue();
		expect(
			await Bun.file(path.join(dir, destinationPath)).exists()
		).toBeFalse();

		const applied = await runCli(args, cliOptions);
		expect(applied.exitCode, `${applied.stderr}\n${applied.stdout}`).toBe(0);
		expect(JSON.parse(applied.stdout)).toMatchObject({
			success: true,
			typecheck: { success: true },
		});
		for (const file of consumerFiles) {
			const source = await Bun.file(path.join(dir, file)).text();
			expect(source).toContain('from "@fixture/destination"');
		}
		expect((await verifyConsumer(dir)).errors).toEqual([]);
	} finally {
		await cleanup(dir);
	}
});

test("single MCP workspace move surfaces unresolved sibling imports", async () => {
	const dir = await makeWorkspaceFixture(false);
	try {
		expect((await verifyConsumer(dir)).errors).toEqual([]);
		const result = await moveTool({
			source: path.join(dir, sourcePath),
			target: path.join(dir, destinationPath),
			project: dir,
			workspace: true,
			dryRun: false,
			force: false,
			verify: true,
			verbose: false,
		});
		const block = result.content[0];
		if (block?.type !== "text") {
			throw new Error("Expected JSON move result");
		}
		const report = JSON.parse(block.text);
		expect(report).toMatchObject({
			success: false,
			rolledBack: false,
			typecheck: { success: false, verificationIncomplete: false },
		});
		for (const file of consumerFiles) {
			expect(block.text).toContain(path.basename(file));
		}
		expect(report.typecheck.newErrors).toHaveLength(2);
		expect(await Bun.file(path.join(dir, destinationPath)).exists()).toBeTrue();
	} finally {
		await cleanup(dir);
	}
});

test("compact workspace planning reports sibling edits without writing", async () => {
	const dir = await makeWorkspaceFixture(true);
	try {
		setLargeProjectSourceFiles(1);
		const result = await moveTool({
			source: path.join(dir, sourcePath),
			target: path.join(dir, destinationPath),
			project: dir,
			workspace: true,
			dryRun: true,
			force: false,
			verify: true,
			verbose: false,
		});
		const block = result.content[0];
		if (block?.type !== "text") {
			throw new Error("Expected JSON move result");
		}
		expect(JSON.parse(block.text)).toMatchObject({ success: true });
		for (const file of consumerFiles) {
			expect(block.text).toContain(path.basename(file));
			expect(await Bun.file(path.join(dir, file)).text()).toContain("source");
		}
		expect(
			await Bun.file(path.join(dir, destinationPath)).exists()
		).toBeFalse();
	} finally {
		setLargeProjectSourceFiles(undefined);
		await cleanup(dir);
	}
});

test("workspace batch carries sibling imports through successive package moves", async () => {
	const dir = await makeWorkspaceFixture(true);
	try {
		const options = {
			baseDir: dir,
			project: dir,
			workspace: true,
			moves: [
				{ source: sourcePath, target: destinationPath },
				{ source: destinationPath, target: finalPath },
			],
		};
		const preview = await moveBatch({ ...options, dryRun: true });
		expect(preview.success).toBeTrue();
		const result = await moveBatch(options);
		expect(result.success).toBeTrue();
		expect(result.typecheck?.success).toBeTrue();
		for (const file of consumerFiles) {
			const absoluteFile = path.join(dir, file);
			for (const report of [preview, result]) {
				expect(report.items[1]?.result.updatedReferences).toContainEqual(
					expect.objectContaining({
						file: absoluteFile,
						newSpecifier: "@fixture/final",
					})
				);
			}
			expect(await Bun.file(absoluteFile).text()).toContain(
				'from "@fixture/final"'
			);
		}
		expect((await verifyConsumer(dir)).errors).toEqual([]);
	} finally {
		await cleanup(dir);
	}
});
