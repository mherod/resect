import { expect, test } from "bun:test";
import path from "node:path";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import {
	type ConvertExportResult,
	executeConvertExport,
	loadProject,
} from "../index.ts";
import { convertExportTool } from "../mcp-tools/mutating.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";

type ConversionJson = Omit<ConvertExportResult, "edits"> & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

test("[BDD:EXPC-008,EXPC-009] CLI, MCP and public library share exact preview and apply behavior", async () => {
	const files = {
		"source.ts": "export class Foo {}\nexport const other = 1;\n",
		"consumer.ts":
			'import { type Foo as Type, Foo as Value, other } from "./source"; export const box: Type = new Value(); export { other };',
	};
	const fixture = await makeProject({
		name: "conversion-parity",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const options = {
		file: fixture.path("source.ts"),
		oldName: "Foo",
		newName: "default",
		verify: false,
		journal: true,
	};
	const project = loadProject(fixture.path("tsconfig.json"));
	const library = await executeConvertExport(
		{ ...options, dryRun: true },
		project
	);
	expect(library.success).toBe(true);
	const cli = await fixture.runJson<ConversionJson>([
		"convert-export",
		options.file,
		"Foo",
		"default",
		"--dry-run",
		"--no-verify",
		"--journal",
		"--json",
	]);
	const mcp = parseMcpTextPayload<ConversionJson>(
		await convertExportTool(options)
	);
	expect(mcp).toEqual(cli);
	expect(mcp.edits).toEqual(
		serializeStructuredEdits(library.result?.edits ?? [], (file) =>
			path.relative(project.rootDir, file)
		)
	);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
	const applied = parseMcpTextPayload<ConversionJson>(
		await convertExportTool({ ...options, dryRun: false, journal: false })
	);
	expect(applied.success).toBe(true);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(
			applyStructuredEdits(
				content,
				(library.result?.edits ?? []).filter(
					(edit) => edit.file === fixture.path(file)
				)
			)
		);
	}
});

for (const example of [
	{
		oldName: "Foo",
		newName: "Bar",
		code: "InvalidName",
		workspace: false,
		source: "export const Foo = 1;",
	},
	{
		oldName: "default",
		newName: "default",
		code: "InvalidName",
		workspace: false,
		source: "export default class Local {}",
	},
	{
		oldName: "default",
		newName: "not-valid",
		code: "InvalidName",
		workspace: false,
		source: "export default class Local {}",
	},
	{
		oldName: "not-valid",
		newName: "default",
		code: "InvalidName",
		workspace: false,
		source: "export const Foo = 1;",
	},
	{
		oldName: "Missing",
		newName: "default",
		code: "UnresolvedTarget",
		workspace: false,
		source: "export const Foo = 1;",
	},
	{
		oldName: "Foo",
		newName: "default",
		code: "NameConflict",
		workspace: false,
		source:
			"export const Foo = 1; export const Other = 2; export { Other as default };",
	},
	{
		oldName: "Foo",
		newName: "default",
		code: "InvalidScope",
		workspace: true,
		source: "export const Foo = 1;",
	},
] as const) {
	test(`[BDD:EXPC-006,EXPC-007] ${example.code} for ${example.oldName} to ${example.newName} is identical across the public surfaces`, async () => {
		const fixture = await makeProject({
			name: "conversion-refusal-parity",
			files: { "source.ts": example.source },
			tsconfig: "bundler",
			outsideRepo: true,
		});
		const options = {
			file: fixture.path("source.ts"),
			oldName: example.oldName,
			newName: example.newName,
			workspace: example.workspace,
			verify: false,
			dryRun: true,
			force: true,
			journal: true,
		};
		const library = await executeConvertExport(
			options,
			loadProject(fixture.path("tsconfig.json"))
		);
		const cli = await fixture.run([
			"convert-export",
			options.file,
			options.oldName,
			options.newName,
			"--dry-run",
			"--force",
			"--journal",
			"--no-verify",
			"--json",
			...(example.workspace ? ["--workspace"] : []),
		]);
		expect(cli.exitCode).toBe(1);
		const report = JSON.parse(cli.stdout) as ConversionJson;
		const mcp = parseMcpTextPayload<ConversionJson>(
			await convertExportTool(options)
		);
		expect(mcp).toEqual(report);
		for (const result of [library.result, report, mcp]) {
			expect(result?.success).toBe(false);
			expect(result?.errors[0]?.code).toBe(example.code);
			expect(result?.edits).toEqual([]);
		}
		expect(await Bun.file(options.file).text()).toBe(example.source);
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}

test("[BDD:EXPC-001,EXPC-003,EXPC-004,EXPC-005] named conversion preserves local bindings and barrel APIs", async () => {
	const files = {
		"source.ts":
			"export function Foo(value: number): number { return value ? Foo(value - 1) + 1 : 0; }\nexport const other = 3;\nexport const original = Foo;\n",
		"consumer.ts":
			'import { Foo } from "./source";\nexport const value = Foo(2);\n',
		"mixed.ts":
			'import { Foo as local, other } from "./source";\nexport { local };\nexport const value = local(other);\n',
		"barrel.ts": 'export { Foo, other } from "./source";\n',
		"through.ts":
			'import { Foo } from "./barrel";\nexport const value = Foo(4);\n',
		"unrelated.ts": "export const Foo = 99;\n",
	};
	const fixture = await makeProject({
		name: "convert-export",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const applied = await fixture.run([
		"convert-export",
		fixture.path("source.ts"),
		"Foo",
		"default",
		"--no-verify",
		"--json",
	]);
	expect(applied.exitCode).toBe(0);
	const report = JSON.parse(applied.stdout) as ConversionJson;
	expect(report.success).toBe(true);
	expect(report.convertedExport.oldName).toBe("Foo");
	expect(report.convertedExport.newName).toBe("default");
	const source = await Bun.file(fixture.path("source.ts")).text();
	expect(source).toContain(
		"function Foo(value: number): number { return value ? Foo(value - 1) + 1 : 0; }"
	);
	expect(source).toContain("export { Foo as default }");
	expect(source).toContain("export const original = Foo;");
	expect(source).not.toContain("export default Foo;");
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		'import Foo from "./source";\nexport const value = Foo(2);\n'
	);
	expect(await Bun.file(fixture.path("mixed.ts")).text()).toBe(
		'import { default as local, other } from "./source";\nexport { local };\nexport const value = local(other);\n'
	);
	expect(await Bun.file(fixture.path("barrel.ts")).text()).toBe(
		'export { default as Foo, other } from "./source";\n'
	);
	for (const file of ["through.ts", "unrelated.ts"] as const) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(files[file]);
	}
});

test("[BDD:EXPC-002,EXPC-003,EXPC-004,EXPC-005] reverse conversion keeps a named default declaration and import locals", async () => {
	const fixture = await makeProject({
		name: "convert-export-reverse",
		files: {
			"source.ts":
				"export default class Local { value = 2; }\nexport const original = Local;\nexport const other = 3;\n",
			"consumer.ts":
				'import Thing, { other } from "./source";\nexport const value = new Thing().value + other;\n',
			"barrel.ts": 'export { default, other } from "./source";\n',
			"through.ts":
				'import Local from "./barrel";\nexport const value = new Local().value;\n',
		},
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const result = await fixture.run([
		"convert-export",
		fixture.path("source.ts"),
		"default",
		"PublicName",
		"--no-verify",
		"--json",
	]);
	expect(result.exitCode).toBe(0);
	expect((JSON.parse(result.stdout) as ConversionJson).success).toBe(true);
	const source = await Bun.file(fixture.path("source.ts")).text();
	expect(source).toContain("class Local { value = 2; }");
	expect(source).toContain("export { Local as PublicName }");
	expect(source).toContain("export const original = Local;");
	const consumer = await Bun.file(fixture.path("consumer.ts")).text();
	expect(consumer).toContain("PublicName as Thing");
	expect(consumer).toContain("new Thing().value + other");
	expect(await Bun.file(fixture.path("barrel.ts")).text()).toBe(
		'export { PublicName as default, other } from "./source";\n'
	);
	expect(await Bun.file(fixture.path("through.ts")).text()).toBe(
		'import Local from "./barrel";\nexport const value = new Local().value;\n'
	);
});

test("[BDD:EXPC-001,EXPC-008] preview reports the exact immutable-value conversion without writing", async () => {
	const files = {
		"source.ts": "const local = { value: 3 };\nexport { local as Public };\n",
		"consumer.ts":
			'import { Public as value } from "./source";\nexport { value };\n',
	};
	const fixture = await makeProject({
		name: "convert-export-preview",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const args = [
		"convert-export",
		fixture.path("source.ts"),
		"Public",
		"default",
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
	expect((JSON.parse(applied.stdout) as ConversionJson).edits).toEqual(
		(JSON.parse(preview.stdout) as ConversionJson).edits
	);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(
		"const local = { value: 3 };\nexport { local as default };\n"
	);
});

test("[BDD:EXPC-006,EXPC-007] force cannot bypass ambiguous namespace coverage", async () => {
	const files = {
		"source.ts": "export const Foo = 1;\n",
		"consumer.ts":
			'import * as values from "./source";\nexport const value = values.Foo;\n',
	};
	const fixture = await makeProject({
		name: "convert-export-refusal",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const result = await fixture.run([
		"convert-export",
		fixture.path("source.ts"),
		"Foo",
		"default",
		"--force",
		"--no-verify",
		"--json",
	]);
	expect(result.exitCode).toBe(1);
	const report = JSON.parse(result.stdout) as ConversionJson;
	expect(report.success).toBe(false);
	expect(report.errors[0]?.code).toBe("IncompleteCoverage");
	expect(report.edits).toEqual([]);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
});
