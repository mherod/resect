import { expect, test } from "bun:test";
import { loadProjectDirect } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { makeProject } from "./__test-helpers.ts";
import { planRenamePropagation } from "./rename-propagation.ts";

interface SyntaxExample {
	name: string;
	source: string;
	consumer: string;
	expectedSource: string;
	expectedConsumer: string;
	oldName?: string;
	newName?: string;
	extension?: string;
}

const examples: SyntaxExample[] = [
	{
		name: "TypeScript JSDoc stays ordinary comment text",
		source: "export interface foo { value: number }",
		consumer:
			'import { foo } from "./source";\n/** @type {import("./source").foo} */\nexport const value: foo = { value: 1 };',
		expectedSource: "export interface bar { value: number }",
		expectedConsumer:
			'import { bar } from "./source";\n/** @type {import("./source").foo} */\nexport const value: bar = { value: 1 };',
	},
	{
		name: "mixed type-only and value specifiers",
		source: "export interface foo { value: number } export const keep = 1;",
		consumer:
			'import { type foo, keep } from "./source"; export type { foo }; const value: foo = { value: keep };',
		expectedSource:
			"export interface bar { value: number } export const keep = 1;",
		expectedConsumer:
			'import { type bar, keep } from "./source"; export type { bar }; const value: bar = { value: keep };',
	},
	{
		name: "class value and type references preserve members",
		source: "export class foo { foo = 1; clone(): foo { return new foo(); } }",
		consumer:
			'import { foo } from "./source"; export const value: foo = new foo(); value.foo;',
		expectedSource:
			"export class bar { foo = 1; clone(): bar { return new bar(); } }",
		expectedConsumer:
			'import { bar } from "./source"; export const value: bar = new bar(); value.foo;',
	},
	{
		name: "destructured root retains its object property",
		source: "const record = { foo: 1 }; export const { foo } = record;",
		consumer: 'import { foo } from "./source"; export const value = { foo };',
		expectedSource:
			"const record = { foo: 1 }; export const { foo: bar } = record;",
		expectedConsumer:
			'import { bar } from "./source"; export const value = { foo: bar };',
	},
	{
		name: "same-spelling explicit public root alias",
		source: "const foo = 1; export { foo as foo }; const box = { foo };",
		consumer: 'import { foo } from "./source"; foo;',
		expectedSource:
			"const foo = 1; export { foo as bar }; const box = { foo };",
		expectedConsumer: 'import { bar } from "./source"; bar;',
	},
	{
		name: "same-spelling explicit consumer and local public aliases",
		source: "export const foo = 1;",
		consumer:
			'import { foo as foo } from "./source"; export { foo }; const box = { foo };',
		expectedSource: "export const bar = 1;",
		expectedConsumer:
			'import { bar as foo } from "./source"; export { foo }; const box = { foo };',
	},
	{
		name: "unaliased import through an explicit local export alias",
		source: "export const foo = 1;",
		consumer:
			'import { foo } from "./source"; export { foo as foo }; const box = { foo };',
		expectedSource: "export const bar = 1;",
		expectedConsumer:
			'import { bar } from "./source"; export { bar as foo }; const box = { foo: bar };',
	},
	{
		name: "private enum behind a public alias",
		source:
			"enum Local { foo } export { Local as foo }; const value = Local.foo;",
		consumer: 'import { foo } from "./source"; const value: foo = foo.foo;',
		expectedSource:
			"enum Local { foo } export { Local as bar }; const value = Local.foo;",
		expectedConsumer:
			'import { bar } from "./source"; const value: bar = bar.foo;',
	},
	{
		name: "mixed default import and import attributes",
		source: "export default 1; export const foo = 2;",
		consumer:
			'import keep, { foo } from "./source" with { type: "json" }; const value = keep + foo;',
		expectedSource: "export default 1; export const bar = 2;",
		expectedConsumer:
			'import keep, { bar } from "./source" with { type: "json" }; const value = keep + bar;',
	},
	{
		name: "JavaScript comments, strings and shadowing",
		extension: "js",
		source: '/** foo documentation */ export const foo = "foo";',
		consumer:
			'import { foo } from "./source"; const text = "foo"; function shadow(foo) { return foo; } const value = foo; // foo',
		expectedSource: '/** foo documentation */ export const bar = "foo";',
		expectedConsumer:
			'import { bar } from "./source"; const text = "foo"; function shadow(foo) { return foo; } const value = bar; // foo',
	},
	{
		name: "JSX component references retain attribute names",
		extension: "tsx",
		oldName: "Foo",
		newName: "Bar",
		source: "export function Foo(_props: { foo: unknown }) { return null; }",
		consumer:
			'import { Foo } from "./source"; export const view = <Foo foo={Foo} />;',
		expectedSource:
			"export function Bar(_props: { foo: unknown }) { return null; }",
		expectedConsumer:
			'import { Bar } from "./source"; export const view = <Bar foo={Bar} />;',
	},
];

for (const example of examples) {
	test(`[BDD:REN-008,REN-009,REN-010] propagation preserves ${example.name}`, async () => {
		const extension = example.extension ?? "ts";
		const sourceName = `source.${extension}`;
		const consumerName = `consumer.${extension}`;
		const fixture = await makeProject({
			name: "propagation-syntax",
			outsideRepo: true,
			files: { [sourceName]: example.source, [consumerName]: example.consumer },
			tsconfig: {
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					target: "ESNext",
					jsx: "preserve",
					allowJs: true,
					checkJs: true,
					noEmit: true,
					types: [],
				},
				include: ["**/*"],
			},
		});
		const project = loadProjectDirect(fixture.path("tsconfig.json"));
		const plan = await planRenamePropagation(
			fixture.path(sourceName),
			example.oldName ?? "foo",
			example.newName ?? "bar",
			project
		);
		expect(plan.result.errors).toEqual([]);
		expect(plan.result.success).toBe(true);
		expect(
			applyStructuredEdits(
				example.source,
				plan.result.edits.filter(
					(edit) => edit.file === fixture.path(sourceName)
				)
			)
		).toBe(example.expectedSource);
		expect(
			applyStructuredEdits(
				example.consumer,
				plan.result.edits.filter(
					(edit) => edit.file === fixture.path(consumerName)
				)
			)
		).toBe(example.expectedConsumer);
		expect(await Bun.file(fixture.path(sourceName)).text()).toBe(
			example.source
		);
		expect(await Bun.file(fixture.path(consumerName)).text()).toBe(
			example.consumer
		);
	});
}

for (const extension of ["mts", "cts", "mjs", "cjs"]) {
	test(`[BDD:REN-008] propagation retains explicit ${extension} module specifiers`, async () => {
		const runtimeExtension = extension.endsWith("ts")
			? extension.replace("ts", "js")
			: extension;
		const source = "export const foo = 1;";
		const consumer = `import { foo } from "./source.${runtimeExtension}"; foo;`;
		const fixture = await makeProject({
			name: "propagation-extension",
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
					noEmit: true,
					types: [],
				},
				include: ["**/*"],
			},
		});
		const plan = await planRenamePropagation(
			fixture.path(`source.${extension}`),
			"foo",
			"bar",
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(plan.result.errors).toEqual([]);
		expect(
			applyStructuredEdits(
				consumer,
				plan.result.edits.filter(
					(edit) => edit.file === fixture.path(`consumer.${extension}`)
				)
			)
		).toBe(`import { bar } from "./source.${runtimeExtension}"; bar;`);
	});
}

test("[BDD:REN-008] path aliases and mixed direct type re-exports keep their spelling", async () => {
	const files = {
		"source.ts": "export interface foo {} export const keep = 1;",
		"bridge.ts": 'export { type foo, keep } from "@src/source";',
		"consumer.ts": 'import type { foo } from "@src/bridge"; type Value = foo;',
	};
	const fixture = await makeProject({
		name: "propagation-path-alias",
		outsideRepo: true,
		files,
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				paths: { "@src/*": ["./*"] },
				noEmit: true,
				types: [],
			},
			include: ["**/*.ts"],
		},
	});
	const plan = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.errors).toEqual([]);
	expect(
		applyStructuredEdits(
			files["bridge.ts"],
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path("bridge.ts")
			)
		)
	).toBe('export { type bar, keep } from "@src/source";');
	expect(
		applyStructuredEdits(
			files["consumer.ts"],
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path("consumer.ts")
			)
		)
	).toBe('import type { bar } from "@src/bridge"; type Value = bar;');
});

test("[BDD:REN-008] an aliased import closes a module cycle without changing its local name", async () => {
	const source =
		'import { foo as alias } from "./bridge"; export function foo() { return 1; } export const same = () => alias();';
	const fixture = await makeProject({
		name: "propagation-cycle",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": source,
			"bridge.ts": 'export { foo } from "./source";',
		},
	});
	const plan = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.errors).toEqual([]);
	expect(
		applyStructuredEdits(
			source,
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path("source.ts")
			)
		)
	).toBe(
		'import { bar as alias } from "./bridge"; export function bar() { return 1; } export const same = () => alias();'
	);
});
