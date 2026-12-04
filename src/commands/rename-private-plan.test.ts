import { expect, test } from "bun:test";
import { loadProject } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { makeProject } from "./__test-helpers.ts";
import { planRenameBinding } from "./rename-binding.ts";

const taggedReceiver = "new Box()";

async function plan(source: string, oldName: string, newName: string) {
	const fixture = await makeProject({
		name: "private-rename-plan",
		files: { "source.ts": source, "unrelated.ts": "export const cache = 7;\n" },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const file = fixture.path("source.ts");
	const project = loadProject(fixture.path("tsconfig.json"));
	return {
		fixture,
		file,
		project,
		result: await planRenameBinding(
			file,
			oldName,
			newName,
			source.indexOf(oldName),
			project
		),
	};
}

for (const [label, source, oldName, newName] of [
	[
		"hash field",
		"export class Box { #cache = 1; read() { return this.#cache; } }",
		"#cache",
		"#value",
	],
	[
		"private field",
		"export class Box { private cache = 1; read() { return this.cache; } }",
		"cache",
		"value",
	],
	[
		"hash method",
		"export class Box { #cache() { return 1; } read() { return this.#cache(); } }",
		"#cache",
		"#value",
	],
	[
		"private method",
		"export class Box { private cache() { return 1; } read() { return this.cache(); } }",
		"cache",
		"value",
	],
	[
		"hash static closure",
		"export class Box { static #cache = 1; static read() { return () => Box.#cache; } }",
		"#cache",
		"#value",
	],
	[
		"private static closure",
		"export class Box { private static cache = 1; static read() { return () => this.cache; } }",
		"cache",
		"value",
	],
	[
		"class expression",
		"export const Box = class { #cache = 1; read() { return this.#cache; } };",
		"#cache",
		"#value",
	],
] as const) {
	test(`[BDD:PMEM-001,PMEM-002,PMEM-003] selects ${label} and plans every exact access`, async () => {
		const { fixture, file, result } = await plan(source, oldName, newName);
		expect(result.result.errors).toEqual([]);
		expect(result.result.success).toBe(true);
		expect(applyStructuredEdits(source, result.result.edits)).toBe(
			source.replaceAll(oldName, newName)
		);
		expect(result.result.updatedReferences).toHaveLength(2);
		expect(result.inputs?.map((input) => input.file)).toContain(
			fixture.path("unrelated.ts")
		);
		expect(result.scope?.compilerContext).toBeDefined();
		expect(await Bun.file(file).text()).toBe(source);
	});
}

test("[BDD:PMEM-004] nested classes and same-text objects retain distinct identities", async () => {
	const source = `export class Box {
  #cache = 1;
  read() { const cache = { cache: 3 }; return [this.#cache, cache.cache, class Other { #cache = 2; read() { return this.#cache; } }]; }
}
// #cache stays documentation.
export const text = "#cache";
`;
	const { result } = await plan(source, "#cache", "#value");
	expect(result.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source
			.replace("#cache = 1", "#value = 1")
			.replace("[this.#cache", "[this.#value")
	);
});

for (const [label, source, oldName, newName] of [
	[
		"existing member",
		"export class Box { private cache = 1; private value = 2; read() { return this.cache + this.value; } }",
		"cache",
		"value",
	],
	[
		"runtime prototype key",
		"export class Box { private cache = 1; read() { return this.cache; } }",
		"cache",
		"__proto__",
	],
	[
		"inherited Object member",
		"export class Box { private cache = 1; read() { return this.cache; } }",
		"cache",
		"toString",
	],
	[
		"nested private capture",
		"export class Box { #cache = 1; read() { return class Inner { #value = 2; read(outer: Box) { return outer.#cache; } }; } }",
		"#cache",
		"#value",
	],
	["public field", "export class Box { cache = 1; }", "cache", "value"],
	[
		"protected field",
		"export class Box { protected cache = 1; }",
		"cache",
		"value",
	],
	[
		"parameter property",
		"export class Box { constructor(private cache: number) {} }",
		"cache",
		"value",
	],
	[
		"accessor",
		"export class Box { private get cache() { return 1; } }",
		"cache",
		"value",
	],
	[
		"ambient member",
		"export declare class Box { private cache: number; }",
		"cache",
		"value",
	],
	[
		"decorated class",
		"declare function decorate<T>(value: T): T; @decorate export class Box { private cache = 1; }",
		"cache",
		"value",
	],
	[
		"computed access",
		'export class Box { private cache = 1; read() { return this["cache"]; } }',
		"cache",
		"value",
	],
	[
		"dynamic access",
		'export class Box { private cache = 1; read(key: "cache") { return this[key]; } }',
		"cache",
		"value",
	],
	[
		"reflection",
		'export class Box { private cache = 1; read() { return Reflect.get(this, "cache"); } }',
		"cache",
		"value",
	],
	[
		"widened instance reflection",
		"export class Box { private cache = 1; read() { return this.cache; } } const value: object = new Box(); export const keys = Object.keys(value);",
		"cache",
		"amount",
	],
	[
		"widened static reflection",
		"export class Box { private static cache = 1; static read() { return this.cache; } } const value: Function = Box; export const keys = Object.keys(value);",
		"cache",
		"amount",
	],
	[
		"nested object reflection",
		"export class Box { private cache = 1; read() { return this.cache; } } export const json = JSON.stringify({ box: new Box() });",
		"cache",
		"amount",
	],
	[
		"array container reflection",
		"export class Box { private cache = 1; read() { return this.cache; } } export const json = JSON.stringify([new Box()]);",
		"cache",
		"amount",
	],
	[
		"recursive container reflection",
		"export class Box { private cache = 1; read() { return this.cache; } } interface Link { next?: Link; box?: Box; } const value: Link = { box: new Box() }; export const json = JSON.stringify(value);",
		"cache",
		"amount",
	],
	[
		"constructor escape",
		"export class Box { private cache = 1; read() { return this.cache; } } declare class Receiver { constructor(value: object); } export const value = new Receiver(new Box());",
		"cache",
		"amount",
	],
	[
		"callback factory escape",
		"export class Box { private cache = 1; read() { return this.cache; } } declare function inspect(make: () => object): string; export const text = inspect(() => new Box());",
		"cache",
		"amount",
	],
	[
		"method factory escape",
		"export class Box { private cache = 1; read() { return this.cache; } } declare function inspect(provider: { make(): object }): string; export const text = inspect({ make() { return new Box(); } });",
		"cache",
		"amount",
	],
	[
		"tagged template escape",
		`export class Box { private cache = 1; read() { return this.cache; } } declare function tag(strings: TemplateStringsArray, value: object): string; export const text = tag\`\${${taggedReceiver}}\`;`,
		"cache",
		"amount",
	],
	[
		"merged class",
		"export class Box { private cache = 1; } export namespace Box { export const extra = 2; }",
		"cache",
		"value",
	],
	[
		"overload",
		"export class Box { private cache(value: number): number; private cache(value: number) { return value; } }",
		"cache",
		"value",
	],
	[
		"inherited shape",
		"class Base {} export class Box extends Base { private cache = 1; }",
		"cache",
		"value",
	],
	[
		"hash prefix removal",
		"export class Box { #cache = 1; }",
		"#cache",
		"value",
	],
	[
		"hash prefix introduction",
		"export class Box { private cache = 1; }",
		"cache",
		"#value",
	],
] as const) {
	test(`[BDD:PMEM-005,PMEM-006,PMEM-007,PMEM-008] refuses ${label} with no effects`, async () => {
		const { result, file } = await plan(source, oldName, newName);
		expect(result.result.success).toBe(false);
		expect(result.result.errors.length).toBeGreaterThan(0);
		expect(result.result.edits).toEqual([]);
		expect(result.writes).toEqual([]);
		expect(await Bun.file(file).text()).toBe(source);
	});
}

test("[BDD:PMEM-004] an unrelated string-key access is preserved for a hash-private member", async () => {
	const source =
		'export class Box { #cache = 1; read() { const object = { cache: 2 }; return this.#cache + object["cache"]; } }';
	const { result } = await plan(source, "#cache", "#value");
	expect(result.result.success).toBe(true);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source.replaceAll("#cache", "#value")
	);
});

test("[BDD:PMEM-001,PMEM-004] typed unrelated properties and strings retain their identities", async () => {
	const source =
		'export class Box { private cache = 1; read() { const object = { cache: 2 }; return this.cache + object["cache"]; } }\nexport class Other { private cache = 3; read() { return this.cache; } }\n';
	const { result } = await plan(source, "cache", "amount");
	expect(result.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source
			.replace("private cache = 1", "private amount = 1")
			.replace("return this.cache +", "return this.amount +")
	);
});

test("[BDD:PMEM-004] unrelated primitive containers remain eligible", async () => {
	const source =
		"export class Box { private cache = 1; read() { return this.cache; } } export const json = JSON.stringify({ nested: { cache: 3 }, items: [1, 2], value() { return 3; } });";
	const { result } = await plan(source, "cache", "amount");
	expect(result.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source
			.replace("private cache", "private amount")
			.replace("this.cache", "this.amount")
	);
});

test("[BDD:PMEM-001,PMEM-003] hash-private brand checks and static methods rename together", async () => {
	const source =
		"export class Box { static #cache() { return 1; } static read(value: object) { return #cache in value ? Box.#cache() : 0; } }";
	const { result } = await plan(source, "#cache", "#amount");
	expect(result.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source.replaceAll("#cache", "#amount")
	);
});

test("[BDD:PMEM-001] a reference position selects its private declaration", async () => {
	const source =
		"export class Box { private cache = 1; read() { return this.cache; } }";
	const { file, project } = await plan(source, "cache", "amount");
	const result = await planRenameBinding(
		file,
		"cache",
		"amount",
		source.lastIndexOf("cache") + 2,
		project
	);
	expect(result.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source.replaceAll("cache", "amount")
	);
});

test("[BDD:PMEM-008] an unimported project root with ambiguous access blocks the entire rename", async () => {
	const source =
		"export class Box { private cache = 1; read() { return this.cache; } }";
	const { fixture, file, project } = await plan(source, "cache", "amount");
	await Bun.write(
		fixture.path("unrelated.ts"),
		'export function read(value: unknown) { return Reflect.get(value as object, "cache"); }\n'
	);
	const result = await planRenameBinding(
		file,
		"cache",
		"amount",
		source.indexOf("cache"),
		project
	);
	expect(result.result.success).toBe(false);
	expect(result.result.errors[0]?.code).toBe("IncompleteCoverage");
	expect(result.writes).toEqual([]);
	expect(await Bun.file(file).text()).toBe(source);
});

test("[BDD:PMEM-001,PMEM-018] configured JavaScript hash-private fields use the same proof", async () => {
	const source =
		"export class Box { #cache = 1; read() { return this.#cache; } }";
	const fixture = await makeProject({
		name: "private-rename-js",
		files: { "source.mjs": source },
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				allowJs: true,
				checkJs: true,
				target: "ESNext",
				module: "ESNext",
				moduleResolution: "Bundler",
				noEmit: true,
				types: [],
			},
			include: ["*.mjs"],
		},
	});
	const file = fixture.path("source.mjs");
	const result = await planRenameBinding(
		file,
		"#cache",
		"#amount",
		source.indexOf("#cache"),
		loadProject(fixture.path("tsconfig.json"))
	);
	expect(result.result.errors).toEqual([]);
	expect(applyStructuredEdits(source, result.result.edits)).toBe(
		source.replaceAll("#cache", "#amount")
	);
});

test("[BDD:PMEM-008] suppressed diagnostics cannot authorize private rename", async () => {
	const source =
		"// @ts-nocheck\nexport class Box { private cache = 1; read() { return this.cache; } }";
	const { result } = await plan(source, "cache", "amount");
	expect(result.result.success).toBe(false);
	expect(result.result.errors[0]?.code).toBe("IncompleteCoverage");
	expect(result.writes).toEqual([]);
});
