import { expect, test } from "bun:test";
import { loadProject } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { makeProject } from "./__test-helpers.ts";
import { executeConvertExport } from "./convert-export.ts";
import { planConvertExport } from "./convert-export-plan.ts";

for (const example of [
	{
		kind: "function",
		source:
			"export function Foo() { return 1; } export const original = Foo; export function replace() { Foo = () => 2; }",
		read: "Foo()",
	},
	{
		kind: "class",
		source:
			"export class Foo { value = 1; } export const original = Foo; export function replace() { Foo = class { value = 2; }; }",
		read: "new Foo().value",
	},
	{
		kind: "const object",
		source:
			"export const Foo = { value: 1 }; export const original = Foo; export function replace() { Foo.value = 2; }",
		read: "Foo.value",
	},
]) {
	test(`[BDD:EXPC-001,EXPC-002,EXPC-005] library round trip preserves live ${example.kind} identity and behavior`, async () => {
		const fixture = await makeProject({
			name: "conversion-live-roundtrip",
			outsideRepo: true,
			tsconfig: "bundler",
			files: {
				"source.ts": example.source,
				"consumer.ts": `import { Foo, original, replace } from "./source"; const same = Foo === original; const before = ${example.read}; replace(); console.log(JSON.stringify({ same, before, after: ${example.read} }));`,
			},
		});
		const project = loadProject(fixture.path("tsconfig.json"));
		for (const direction of [
			undefined,
			["Foo", "default"],
			["default", "Foo"],
		] as const) {
			if (direction) {
				const outcome = await executeConvertExport(
					{
						file: fixture.path("source.ts"),
						oldName: direction[0],
						newName: direction[1],
						verify: false,
					},
					project
				);
				expect(outcome.success).toBe(true);
				expect(outcome.result?.errors).toEqual([]);
			}
			const process = Bun.spawn(["bun", fixture.path("consumer.ts")], {
				stdout: "pipe",
				stderr: "pipe",
			});
			const [stdout, stderr, exit] = await Promise.all([
				new Response(process.stdout).text(),
				new Response(process.stderr).text(),
				process.exited,
			]);
			expect(stderr).toBe("");
			expect(exit).toBe(0);
			expect(JSON.parse(stdout)).toEqual({ same: true, before: 1, after: 2 });
		}
	});
}

test("[BDD:EXPC-005,EXPC-008] inserted live aliases preserve CRLF formatting", async () => {
	const source = "/** keep Foo */\r\nexport const Foo = 1;\r\n";
	const fixture = await makeProject({
		name: "conversion-crlf",
		files: { "source.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const plan = await planConvertExport(
		fixture.path("source.ts"),
		"Foo",
		"default",
		loadProject(fixture.path("tsconfig.json"))
	);
	expect(plan.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, plan.result.edits)).toBe(
		"/** keep Foo */\r\nconst Foo = 1;\r\nexport { Foo as default };\r\n"
	);
});

test("[BDD:EXPC-001,EXPC-002,EXPC-003,EXPC-005,EXPC-008] Unicode names and UTF-16 offsets retain exact private and consumer text", async () => {
	const files = {
		"source.ts":
			'// 😀 Café remains private\nexport class Café { label = "Café 😀"; }\n',
		"consumer.ts":
			'// 😀 keep local identity\nimport { Café as 装置 } from "./source";\nexport const text = new 装置().label;\n',
		"unrelated.ts": 'export const Café = "Café 😀";\n',
	};
	const fixture = await makeProject({
		name: "conversion-unicode",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	for (const direction of [
		{
			oldName: "Café",
			newName: "default",
			source:
				'// 😀 Café remains private\nclass Café { label = "Café 😀"; }\nexport { Café as default };\n',
			consumer:
				'// 😀 keep local identity\nimport 装置 from "./source";\nexport const text = new 装置().label;\n',
		},
		{
			oldName: "default",
			newName: "工具",
			source:
				'// 😀 Café remains private\nclass Café { label = "Café 😀"; }\nexport { Café as 工具 };\n',
			consumer:
				'// 😀 keep local identity\nimport { 工具 as 装置 } from "./source";\nexport const text = new 装置().label;\n',
		},
	]) {
		const options = {
			file: fixture.path("source.ts"),
			oldName: direction.oldName,
			newName: direction.newName,
		};
		const preview = await executeConvertExport(
			{ ...options, dryRun: true },
			project
		);
		expect(preview.success).toBe(true);
		const expected = {
			...files,
			"source.ts": direction.source,
			"consumer.ts": direction.consumer,
		};
		for (const [name, content] of Object.entries(expected)) {
			const file = fixture.path(name);
			const current = await Bun.file(file).text();
			const edits =
				preview.result?.edits.filter((edit) => edit.file === file) ?? [];
			expect(applyStructuredEdits(current, edits)).toBe(content);
		}
		const applied = await executeConvertExport(options, project);
		expect(applied.success).toBe(true);
		expect(applied.delta?.newErrors).toEqual([]);
		expect(applied.result?.edits).toEqual(preview.result?.edits);
		for (const [name, content] of Object.entries(expected)) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(content);
		}
	}
});

for (const example of [
	{
		source: "export function Foo() { return Foo; }",
		oldName: "Foo",
		newName: "default",
		retained: "function Foo() { return Foo; }",
		exported: "Foo as default",
	},
	{
		source: "export async function* Foo() { yield 1; }",
		oldName: "Foo",
		newName: "default",
		retained: "async function* Foo() { yield 1; }",
		exported: "Foo as default",
	},
	{
		source: "export abstract class Foo {}",
		oldName: "Foo",
		newName: "default",
		retained: "abstract class Foo {}",
		exported: "Foo as default",
	},
	{
		source: "export const Foo = { value: 1 };",
		oldName: "Foo",
		newName: "default",
		retained: "const Foo = { value: 1 };",
		exported: "Foo as default",
	},
	{
		source: "export default function Local() { return Local; }",
		oldName: "default",
		newName: "Public",
		retained: "function Local() { return Local; }",
		exported: "Local as Public",
	},
	{
		source: "class Local {} export { Local as default };",
		oldName: "default",
		newName: "Public",
		retained: "class Local {}",
		exported: "Local as Public",
	},
	{
		source: "const Local = 1; export { Local as Public, Local as other };",
		oldName: "Public",
		newName: "default",
		retained: "Local as other",
		exported: "Local as default",
	},
]) {
	test(`[BDD:EXPC-001,EXPC-002,EXPC-005] preserves ${example.source}`, async () => {
		const fixture = await makeProject({
			name: "conversion-declaration",
			files: { "source.ts": example.source },
			tsconfig: "bundler",
			outsideRepo: true,
		});
		const file = fixture.path("source.ts");
		const plan = await planConvertExport(
			file,
			example.oldName,
			example.newName,
			loadProject(fixture.path("tsconfig.json"))
		);
		expect(plan.result.errors).toEqual([]);
		expect(plan.result.success).toBe(true);
		const output = applyStructuredEdits(example.source, plan.result.edits);
		expect(output).toContain(example.retained);
		expect(output).toContain(example.exported);
		expect(await Bun.file(file).text()).toBe(example.source);
	});
}

for (const consumer of [
	'import { Foo } from "./source";',
	'import { Foo as Local } from "./source";',
	'import { /* before */ Foo /* name */ as /* local */ Local, /* trailing */ } from "./source";',
	'import type { Foo } from "./source";',
	'import { type Foo } from "./source";',
	'import { type Foo as Local, other } from "./source";',
	'export { Foo, Foo as Alias, type Foo as TypeAlias } from "./source";',
]) {
	test(`[BDD:EXPC-003,EXPC-004] plans mixed and commented consumer ${consumer}`, async () => {
		const fixture = await makeProject({
			name: "conversion-consumer",
			files: {
				"source.ts": "export class Foo {} export const other = 1;",
				"consumer.ts": consumer,
			},
			tsconfig: "bundler",
			outsideRepo: true,
		});
		const plan = await planConvertExport(
			fixture.path("source.ts"),
			"Foo",
			"default",
			loadProject(fixture.path("tsconfig.json"))
		);
		expect(plan.result.errors).toEqual([]);
		expect(plan.result.success).toBe(true);
		const output = applyStructuredEdits(
			consumer,
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path("consumer.ts")
			)
		);
		expect(output).toContain('from "./source"');
		for (const comment of consumer.match(/\/\*.*?\*\//gu) ?? []) {
			expect(output).toContain(comment);
		}
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(consumer);
	});
}

for (const consumer of [
	'import type Thing from "./source"; type Value = Thing;',
	'import Thing, { other } from "./source"; const value = new Thing();',
	'import /* first */ Thing /* local */, /* separator */ { other } from "./source" with { type: "json" };',
	'import { default as Thing, type default as Type } from "./source"; const value: Type = new Thing();',
	'export { default as API, type default as Type, other } from "./source";',
	'import Thing, { /* empty */ } from "./source"; new Thing();',
]) {
	test(`[BDD:EXPC-002,EXPC-003,EXPC-004] reverse conversion preserves ${consumer}`, async () => {
		const fixture = await makeProject({
			name: "conversion-reverse-consumer",
			files: {
				"source.ts": "export default class Local {} export const other = 1;",
				"consumer.ts": consumer,
			},
			tsconfig: "bundler",
			outsideRepo: true,
		});
		const plan = await planConvertExport(
			fixture.path("source.ts"),
			"default",
			"Public",
			loadProject(fixture.path("tsconfig.json"))
		);
		expect(plan.result.errors).toEqual([]);
		const output = applyStructuredEdits(
			consumer,
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path("consumer.ts")
			)
		);
		expect(output).toContain('from "./source"');
		expect(output).toContain(
			consumer.startsWith("export") ? "Public as API" : "Public as Thing"
		);
		for (const comment of consumer.match(/\/\*.*?\*\//gu) ?? []) {
			expect(output).toContain(comment);
		}
		if (consumer.includes("with")) {
			expect(output).toContain('with { type: "json" }');
		}
		if (consumer.includes("type default as Type")) {
			expect(output).toContain("type Public as Type");
		}
		if (consumer.includes("const value: Type")) {
			expect(output).toContain("const value: Type = new Thing()");
		}
	});
}

test("[BDD:EXPC-003,EXPC-004] aliases, cycles and downstream namespaces retain their public APIs", async () => {
	const files = {
		"source.ts":
			'import { Foo as cycle } from "@src/barrel"; export function Foo() { return 1; } export const throughCycle = () => cycle();',
		"barrel.ts": 'export { Foo } from "@src/source";',
		"namespace.ts":
			'import * as values from "@src/barrel"; export const value = values.Foo();',
		"paths.ts": 'import "@src/source"; require.resolve("@src/source");',
	};
	const fixture = await makeProject({
		name: "conversion-boundaries",
		files,
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				paths: { "@src/*": ["./*"] },
			},
			include: ["**/*.ts"],
		},
	});
	const outcome = await executeConvertExport(
		{
			file: fixture.path("source.ts"),
			oldName: "Foo",
			newName: "default",
			verify: false,
		},
		loadProject(fixture.path("tsconfig.json"))
	);
	expect(outcome.success).toBe(true);
	expect(await Bun.file(fixture.path("barrel.ts")).text()).toBe(
		'export { default as Foo } from "@src/source";'
	);
	for (const file of ["namespace.ts", "paths.ts"] as const) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(files[file]);
	}
	expect(await Bun.file(fixture.path("source.ts")).text()).toContain(
		'import { Foo as cycle } from "@src/barrel"'
	);
});

for (const extension of [
	"ts",
	"tsx",
	"js",
	"jsx",
	"mts",
	"cts",
	"mjs",
	"cjs",
]) {
	test(`[BDD:EXPC-001,EXPC-003] ${extension} consumers preserve module spelling, comments and local references`, async () => {
		const runtimeExtension = extension.endsWith("ts")
			? extension.replace("ts", "js")
			: extension;
		const specifier = `./source.${runtimeExtension}`;
		const source =
			'/** Foo documentation */ export function Foo() { return "Foo"; }';
		const suffix = extension.endsWith("sx")
			? " const view = <Foo />;"
			: " /** @type {typeof Foo} */ const value = Foo;";
		const consumer = `import { Foo } from "${specifier}"; // Foo stays local\nconst text = "Foo";${suffix}`;
		const fixture = await makeProject({
			name: "conversion-language",
			outsideRepo: true,
			files: {
				[`source.${extension}`]: source,
				[`consumer.${extension}`]: consumer,
			},
			tsconfig: {
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					allowJs: true,
					checkJs: true,
					jsx: "preserve",
					types: [],
				},
				include: ["**/*"],
			},
		});
		const plan = await planConvertExport(
			fixture.path(`source.${extension}`),
			"Foo",
			"default",
			loadProject(fixture.path("tsconfig.json"))
		);
		expect(plan.result.errors).toEqual([]);
		const output = applyStructuredEdits(
			consumer,
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path(`consumer.${extension}`)
			)
		);
		expect(output).toBe(
			`import Foo from "${specifier}"; // Foo stays local\nconst text = "Foo";${suffix}`
		);
	});
}

for (const source of [
	"export let Foo = 1;",
	"export var Foo = 1;",
	"export const { Foo } = { Foo: 1 };",
	"export const Foo = 1, other = 2;",
	"export interface Foo {}",
	"export type Foo = number;",
	"export enum Foo { A }",
	"export namespace Foo {}",
	"export declare const Foo: number;",
	"export function Foo(): number; export function Foo() { return 1; }",
	"export class Foo {} export namespace Foo {}",
	"class Foo {} export type { Foo };",
	"class Foo {} export { type Foo };",
	"export const Foo = 1; export default function() {}",
	"export const Foo = 1; export { Foo as default };",
]) {
	test(`[BDD:EXPC-006,EXPC-007] refuses unsupported or conflicting declaration ${source}`, async () => {
		const fixture = await makeProject({
			name: "conversion-root-refusal",
			files: { "source.ts": source },
			tsconfig: "bundler",
			outsideRepo: true,
		});
		const plan = await planConvertExport(
			fixture.path("source.ts"),
			"Foo",
			"default",
			loadProject(fixture.path("tsconfig.json"))
		);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors.length).toBeGreaterThan(0);
		expect(plan.result.edits).toEqual([]);
		expect(plan.writes).toEqual([]);
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	});
}
