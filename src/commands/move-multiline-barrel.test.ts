import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { scanExports } from "../core/scanner.ts";
import { createSourceFileFromText } from "../core/source-file.ts";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { moveTool } from "../mcp-tools/mutating.ts";
import { makeFixture, parseMcpTextPayload, runCli } from "./__test-helpers.ts";
import { moveInFixture } from "./move-test-helpers.ts";

async function multilineFixture() {
	const files = {
		"pnpm-workspace.yaml": "packages:\n  - packages/*\n",
		"tsconfig.json": JSON.stringify({
			compilerOptions: {
				module: "NodeNext",
				moduleResolution: "NodeNext",
				strict: true,
				types: [],
			},
			include: ["packages/*/src/**/*.ts"],
		}),
		"packages/source/package.json": JSON.stringify({
			name: "@fixture/source",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/destination/package.json": JSON.stringify({
			name: "@fixture/destination",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/source/src/index.ts":
			'export {\n  moved,\n} from "./move-me";\nexport const retained = 2;\n',
		"packages/source/src/move-me.ts": "export const moved = 1;\n",
		"packages/destination/src/existing.ts":
			"export const first = 1;\nexport const second = 2;\n",
		"packages/destination/src/index.ts":
			'export {\n  first,\n  second,\n} from "./existing";\n\nconst local = true;\n',
	};
	const dir = await makeFixture("move-multiline-barrel", files, {
		outsideRepo: true,
	});
	return { dir, files };
}

test("multiline barrel previews match CLI/MCP and valid applied output (#275)", async () => {
	const { dir, files } = await multilineFixture();
	const source = "packages/source/src/move-me.ts";
	const target = "packages/destination/src/move-me.ts";
	const barrel = "packages/destination/src/index.ts";
	const preview = await moveInFixture(dir, source, target, true);
	expect(preview.success).toBe(true);
	const expectedEdits = serializeStructuredEdits(preview.edits, (file) =>
		path.relative(dir, file)
	);
	const cli = await runCli([
		"move",
		path.join(dir, source),
		path.join(dir, target),
		"-p",
		dir,
		"--dry-run",
		"--json",
	]);
	expect(cli.exitCode).toBe(0);
	const cliPayload: { success: boolean; edits: SerializedEdit[] } = JSON.parse(
		cli.stdout
	);
	expect(cliPayload.success).toBe(true);
	expect(cliPayload.edits).toEqual(expectedEdits);
	const mcp = parseMcpTextPayload<{
		success: boolean;
		edits: SerializedEdit[];
	}>(
		await moveTool({
			source: path.join(dir, source),
			target: path.join(dir, target),
			project: dir,
			dryRun: true,
			verify: false,
			force: false,
			verbose: false,
		})
	);
	expect(mcp.success).toBe(true);
	expect(mcp.edits).toEqual(expectedEdits);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
	}
	expect(await Bun.file(path.join(dir, target)).exists()).toBe(false);
	const applied = await moveInFixture(dir, source, target);
	expect(applied.success).toBe(true);
	expect(applied.edits).toEqual(preview.edits);
	for (const [file, content] of Object.entries(files)) {
		const writtenPath = path.join(dir, file === source ? target : file);
		expect(await Bun.file(writtenPath).text()).toBe(
			applyStructuredEdits(
				content,
				preview.edits.filter((edit) => edit.file === writtenPath)
			)
		);
	}
	expect(await Bun.file(path.join(dir, source)).exists()).toBe(false);
	expect(
		await Bun.file(path.join(dir, "packages/source/src/index.ts")).text()
	).toBe("export const retained = 2;\n");
	const output = await Bun.file(path.join(dir, barrel)).text();
	expect(output).toBe(
		'export {\n  first,\n  second,\n} from "./existing";\nexport * from "./move-me";\n\nconst local = true;\n'
	);
	expect(
		ts.transpileModule(output, { reportDiagnostics: true }).diagnostics
	).toEqual([]);
	expect(
		scanExports(createSourceFileFromText(barrel, output)).map(
			(item) => item.name
		)
	).toEqual(["first", "second"]);
});

test("a conflicting multiline destination export refuses writes (#275)", async () => {
	const { dir, files } = await multilineFixture();
	const source = "packages/source/src/move-me.ts";
	await Bun.write(path.join(dir, source), "export const first = 3;\n");
	const result = await moveInFixture(
		dir,
		source,
		"packages/destination/src/move-me.ts"
	);
	expect(result.success).toBe(false);
	expect(await Bun.file(path.join(dir, source)).text()).toBe(
		"export const first = 3;\n"
	);
	expect(
		await Bun.file(
			path.join(dir, "packages/destination/src/move-me.ts")
		).exists()
	).toBe(false);
	for (const [file, content] of Object.entries(files)) {
		if (file !== source) {
			expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
		}
	}
});
