import { afterEach, expect, test } from "bun:test";
import type { RenameRefusalCode } from "../core/lexical-rename.ts";
import { loadProjectDirect } from "../core/project.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { executeRename } from "./rename.ts";
import { planRenamePropagation } from "./rename-propagation.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

interface RefusalExample {
	name: string;
	files: Record<string, string>;
	code: RenameRefusalCode;
	oldName?: string;
	newName?: string;
}

const examples: RefusalExample[] = [
	{
		name: "default export root",
		files: { "source.ts": "export default 1;" },
		oldName: "default",
		code: "UnsupportedTarget",
	},
	{
		name: "conversion to default",
		files: { "source.ts": "export const foo = 1;" },
		newName: "default",
		code: "UnsupportedTarget",
	},
	{
		name: "direct re-export root",
		files: {
			"source.ts": 'export { foo } from "./origin";',
			"origin.ts": "export const foo = 1;",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "missing named export",
		files: { "source.ts": "export const other = 1;" },
		code: "UnresolvedTarget",
	},
	{
		name: "local module augmentation",
		files: {
			"source.ts": "export interface foo { value: number }",
			"consumer.ts":
				'export {}; declare module "./source" { interface foo { added: string } }',
		},
		code: "IncompleteCoverage",
	},
	{
		name: "merged root declarations",
		files: { "source.ts": "export interface foo {} export function foo() {}" },
		code: "AmbiguousTarget",
	},
	{
		name: "overloaded root declarations",
		files: {
			"source.ts":
				"export function foo(value: number): number; export function foo(value: number) { return value; }",
		},
		code: "AmbiguousTarget",
	},
	{
		name: "source export collision",
		files: { "source.ts": "export const foo = 1; export const bar = 2;" },
		code: "NameConflict",
	},
	{
		name: "intermediate export collision",
		files: {
			"source.ts": "export const foo = 1;",
			"bridge.ts": 'export { foo } from "./source"; export const bar = 2;',
		},
		code: "NameConflict",
	},
	{
		name: "ambiguous barrel provenance",
		files: {
			"source.ts": "export const foo = 1;",
			"other.ts": "export const foo = 2;",
			"bridge.ts":
				'export { foo } from "./source"; export { foo } from "./other";',
		},
		code: "AmbiguousTarget",
	},
	{
		name: "consumer binding collision",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts":
				'import { foo } from "./source"; const bar = 2; foo + bar;',
		},
		code: "NameConflict",
	},
	{
		name: "capture of an unresolved consumer reference",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts":
				'import { foo } from "./source"; export const value = foo + bar;',
		},
		code: "NameConflict",
	},
	{
		name: "invalid identifier",
		files: { "source.ts": "export const foo = 1;" },
		newName: "two names",
		code: "InvalidName",
	},
	{
		name: "escaped identifier input",
		files: { "source.ts": "export const foo = 1;" },
		newName: String.raw`\u0062ar`,
		code: "InvalidName",
	},
	{
		name: "malformed member",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts": "export const = ;",
		},
		code: "InvalidSource",
	},
	{
		name: "unresolved local dependency",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts": 'import { other } from "./missing"; other;',
		},
		code: "IncompleteCoverage",
	},
	{
		name: "computed module load",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts": 'const target = "./source"; import(target);',
		},
		code: "IncompleteCoverage",
	},
	{
		name: "ambient root",
		files: { "source.ts": "export declare const foo: number;" },
		code: "UnsupportedTarget",
	},
	{
		name: "ambient consumer",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.d.ts": 'import { foo } from "./source"; export { foo };',
		},
		code: "UnsupportedTarget",
	},
	{
		name: "namespace root",
		files: { "source.ts": "export namespace foo { export const value = 1; }" },
		code: "UnsupportedTarget",
	},
	{
		name: "dynamic lexical scope",
		files: { "source.ts": "export const foo = 1; eval('foo');" },
		code: "UnsupportedTarget",
	},
	{
		name: "unknown wildcard public surface",
		files: {
			"source.ts": 'export const foo = 1; export * from "./other";',
			"other.ts": "export const value = 1;",
		},
		code: "IncompleteCoverage",
	},
	{
		name: "JSX component becoming an intrinsic tag",
		oldName: "Foo",
		newName: "bar",
		files: {
			"source.ts": "export function Foo() { return null; }",
			"consumer.tsx": 'import { Foo } from "./source"; const view = <Foo />;',
		},
		code: "NameConflict",
	},
	{
		name: "JavaScript binding with linked JSDoc",
		files: {
			"source.ts": "export class foo {}",
			"consumer.js":
				'import { foo } from "./source";\n/** @type {foo} */ const value = new foo();',
		},
		code: "UnsupportedTarget",
	},
];

for (const example of examples) {
	test(`[BDD:REN-011,REN-012] force cannot bypass ${example.name}`, async () => {
		const fixture = await makeProject({
			name: "propagation-refusal",
			files: example.files,
			outsideRepo: true,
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
		let writes = 0;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async () => {
					writes++;
					throw new Error("Refused propagation attempted a write");
				},
			},
		});
		const outcome = await executeRename(
			{
				file: fixture.path("source.ts"),
				oldName: example.oldName ?? "foo",
				newName: example.newName ?? "bar",
				propagate: true,
				force: true,
				verify: false,
			},
			project
		);
		expect(outcome.success).toBe(false);
		expect(outcome.result?.errors[0]?.code).toBe(example.code);
		expect(outcome.result?.errors[0]?.file.length).toBeGreaterThan(0);
		expect(outcome.result?.errors[0]?.message.length).toBeGreaterThan(0);
		expect(outcome.result?.edits).toEqual([]);
		expect(writes).toBe(0);
		for (const [file, content] of Object.entries(example.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
	});
}

test("[BDD:REN-011] excluded root and required outside-project chain are explicit refusals", async () => {
	const files = {
		"source.ts": "export const foo = 1;",
		"outside.ts": 'export { foo } from "./source";',
		"consumer.ts": 'import { foo } from "./outside"; foo;',
	};
	const fixture = await makeProject({
		name: "propagation-scope-gap",
		outsideRepo: true,
		files,
		tsconfig: {
			compilerOptions: { module: "ESNext", moduleResolution: "Bundler" },
			files: ["source.ts", "consumer.ts"],
		},
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const outside = await planRenamePropagation(
		fixture.path("outside.ts"),
		"foo",
		"bar",
		project
	);
	expect(outside.result.errors[0]?.code).toBe("InvalidScope");
	const chain = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		project
	);
	expect(chain.result.errors[0]).toMatchObject({
		file: fixture.path("consumer.ts"),
		code: "IncompleteCoverage",
	});
	expect(chain.result.errors[0]?.message).toContain("outside");
	expect(chain.writes).toEqual([]);
});

test("[BDD:REN-011] unreadable and unsupported selected files cannot disappear from coverage", async () => {
	const fixture = await makeProject({
		name: "propagation-skipped",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts": "export const value = 1;",
			"view.vue": "<template>example</template>",
		},
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	setRuntime({
		...bunRuntime,
		fs: {
			...bunRuntime.fs,
			readFile: async (file) => {
				if (file === fixture.path("consumer.ts")) {
					throw new Error("injected unreadable member");
				}
				return bunRuntime.fs.readFile(file);
			},
		},
	});
	const unreadable = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		project
	);
	expect(unreadable.result.errors[0]).toMatchObject({
		file: fixture.path("consumer.ts"),
		code: "IncompleteCoverage",
	});
	setRuntime(bunRuntime);
	await Bun.write(
		fixture.path("tsconfig.json"),
		JSON.stringify({
			compilerOptions: { allowArbitraryExtensions: true },
			files: ["source.ts", "consumer.ts", "view.vue"],
		})
	);
	const unsupported = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(unsupported.result.errors[0]).toMatchObject({
		file: fixture.path("view.vue"),
		code: "IncompleteCoverage",
	});
	expect(unreadable.writes).toEqual([]);
	expect(unsupported.writes).toEqual([]);
});

test("[BDD:REN-009] a namespace beyond a deliberate public alias is unaffected", async () => {
	const files = {
		"source.ts": "export const foo = 1;",
		"bridge.ts": 'export { foo as publicFoo } from "./source";',
		"consumer.ts":
			'import * as ns from "./bridge"; export const value = ns.publicFoo;',
		"paths.ts": 'import "./source"; require.resolve("./source");',
	};
	const fixture = await makeProject({
		name: "propagation-alias-boundary",
		outsideRepo: true,
		files,
		tsconfig: "bundler",
	});
	const plan = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.errors).toEqual([]);
	expect(plan.writes.map((write) => write.file).sort()).toEqual([
		fixture.path("bridge.ts"),
		fixture.path("source.ts"),
	]);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		files["consumer.ts"]
	);
	expect(await Bun.file(fixture.path("paths.ts")).text()).toBe(
		files["paths.ts"]
	);
});

for (const comment of [
	'/** @type {import("./source").foo} */',
	'/** @import { foo } from "./source" */',
]) {
	test(`[BDD:REN-011] semantic JSDoc module coverage refuses ${comment}`, async () => {
		const files = {
			"source.ts": "export interface foo { value: number }",
			"consumer.js": `${comment}\nexport const value = {};`,
		};
		const fixture = await makeProject({
			name: "propagation-jsdoc-module",
			outsideRepo: true,
			files,
			tsconfig: {
				compilerOptions: {
					allowJs: true,
					checkJs: true,
					module: "ESNext",
					moduleResolution: "Bundler",
				},
				include: ["**/*"],
			},
		});
		const outcome = await executeRename(
			{
				file: fixture.path("source.ts"),
				oldName: "foo",
				newName: "bar",
				propagate: true,
				force: true,
				verify: false,
			},
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(outcome.success).toBe(false);
		expect(outcome.result?.errors[0]).toMatchObject({
			file: fixture.path("consumer.js"),
			code: "IncompleteCoverage",
		});
		for (const [file, content] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
	});
}
