import { expect, test } from "bun:test";
import path from "node:path";
import {
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import {
	executeRename,
	loadProject,
	type RenameOptions,
	type RenameResult,
} from "../index.ts";
import { renameTool } from "../mcp-tools/mutating.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";

type RenameJson = Omit<RenameResult, "edits"> & { edits: SerializedEdit[] };

async function propagationFixture(files: Record<string, string>) {
	return makeProject({
		name: "rename-propagation",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
}

for (const flag of [undefined, "--propagate=false"]) {
	test(`[BDD:REN-007] ${flag ?? "omitted propagation"} retains the consumer binding`, async () => {
		const fixture = await propagationFixture({
			"source.ts": "export function foo() { return 1; }\n",
			"consumer.ts":
				'import { foo } from "./source";\nexport const value = foo();\n',
		});
		const result = await fixture.run([
			"rename",
			fixture.path("source.ts"),
			"foo",
			"bar",
			"--no-verify",
			"--json",
			...(flag ? [flag] : []),
		]);
		expect(result.exitCode).toBe(0);
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
			'import { bar as foo } from "./source";\nexport const value = foo();\n'
		);
	});
}

test("[BDD:REN-008] CLI propagates through named and local re-exports while preserving aliases and keys", async () => {
	const files = {
		"source.ts": "export function foo(value: number) { return value + 1; }\n",
		"bridge.ts": 'export { foo } from "./source";\n',
		"through.ts":
			'import { foo } from "./bridge";\nexport { foo };\nexport const box = { foo };\n',
		"consumer.ts":
			'import { foo } from "./through";\nimport { foo as local } from "./source";\nexport const result = foo(2) + local(3);\nexport function shadow(foo: number) { return foo; }\n',
		"aliased.ts": 'export { foo as publicFoo } from "./source";\n',
		"alias-consumer.ts":
			'import { publicFoo } from "./aliased";\nexport const result = publicFoo(1);\n',
	};
	const fixture = await propagationFixture(files);
	const args = [
		"rename",
		fixture.path("source.ts"),
		"foo",
		"bar",
		"--propagate",
		"--no-verify",
		"--json",
	];
	const preview = await fixture.run([...args, "--dry-run"]);
	expect(preview.exitCode).toBe(0);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	const applied = await fixture.run(args);
	expect(applied.exitCode).toBe(0);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(
		"export function bar(value: number) { return value + 1; }\n"
	);
	expect(await Bun.file(fixture.path("bridge.ts")).text()).toBe(
		'export { bar } from "./source";\n'
	);
	expect(await Bun.file(fixture.path("through.ts")).text()).toBe(
		'import { bar } from "./bridge";\nexport { bar };\nexport const box = { foo: bar };\n'
	);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		'import { bar } from "./through";\nimport { bar as local } from "./source";\nexport const result = bar(2) + local(3);\nexport function shadow(foo: number) { return foo; }\n'
	);
	expect(await Bun.file(fixture.path("aliased.ts")).text()).toBe(
		'export { bar as publicFoo } from "./source";\n'
	);
	expect(await Bun.file(fixture.path("alias-consumer.ts")).text()).toBe(
		files["alias-consumer.ts"]
	);
});

test("[BDD:REN-013] CLI, MCP and public library previews contain the same exact edits", async () => {
	const fixture = await propagationFixture({
		"source.ts": "export const foo = 1;",
		"consumer.ts":
			'import { foo } from "./source"; export const value = { foo };',
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const options: RenameOptions = {
		file: fixture.path("source.ts"),
		oldName: "foo",
		newName: "bar",
		propagate: true,
		dryRun: true,
		verify: false,
	};
	const library = await executeRename(options, project);
	expect(library.success).toBe(true);
	const cli = await fixture.runJson<RenameJson>([
		"rename",
		options.file,
		"foo",
		"bar",
		"--propagate",
		"--dry-run",
		"--no-verify",
		"--json",
	]);
	const mcp = parseMcpTextPayload<RenameJson>(
		await renameTool({
			file: options.file,
			oldName: "foo",
			newName: "bar",
			propagate: true,
			dryRun: true,
			force: false,
			verify: false,
			verbose: false,
		})
	);
	const edits = serializeStructuredEdits(library.result?.edits ?? [], (file) =>
		path.relative(project.rootDir, file)
	);
	expect(cli.success).toBe(true);
	expect(mcp.success).toBe(true);
	expect(cli.edits).toEqual(edits);
	expect(mcp.edits).toEqual(edits);
	expect(mcp.renamedSymbol).toEqual(cli.renamedSymbol);
	expect(mcp.updatedReferences).toEqual(cli.updatedReferences);
});

for (const example of [
	{
		code: "NameConflict",
		consumer:
			'import { foo } from "./source"; function use(bar: number) { return foo + bar; }',
	},
	{
		code: "IncompleteCoverage",
		consumer: 'import * as namespace from "./source"; namespace.foo;',
	},
] as const) {
	test(`[BDD:REN-011,REN-012,REN-013] ${example.code} has matching no-write previews on all public surfaces`, async () => {
		const files = {
			"source.ts": "export const foo = 1;",
			"consumer.ts": example.consumer,
		};
		const fixture = await propagationFixture(files);
		const project = loadProject(fixture.path("tsconfig.json"));
		const options: RenameOptions = {
			file: fixture.path("source.ts"),
			oldName: "foo",
			newName: "bar",
			propagate: true,
			dryRun: true,
			force: true,
			verify: false,
		};
		const library = await executeRename(options, project);
		const cli = await fixture.run([
			"rename",
			options.file,
			"foo",
			"bar",
			"--propagate",
			"--dry-run",
			"--force",
			"--no-verify",
			"--json",
		]);
		expect(cli.exitCode).toBe(1);
		const cliReport = JSON.parse(cli.stdout) as RenameJson;
		const mcp = parseMcpTextPayload<RenameJson>(
			await renameTool({
				file: options.file,
				oldName: "foo",
				newName: "bar",
				propagate: true,
				dryRun: true,
				force: true,
				verify: false,
				verbose: false,
			})
		);
		for (const report of [library.result, cliReport, mcp]) {
			expect(report?.success).toBe(false);
			expect(report?.errors[0]?.code).toBe(example.code);
			expect(report?.edits).toEqual([]);
		}
		expect(cliReport.errors).toEqual(mcp.errors);
		for (const [file, content] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
	});
}
