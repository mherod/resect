import { expect, test } from "bun:test";
import type ts from "typescript";
import { analyzeTypedSource } from "./extraction-test-helpers.ts";
import { planInterfaceExtraction } from "./interface-extraction.ts";

async function analyze(
	source: string,
	members: string[],
	settings: {
		name?: string;
		position?: number;
		files?: Record<string, string>;
		options?: ts.CompilerOptions;
	} = {}
) {
	return analyzeTypedSource(
		source,
		(file, options, root) =>
			planInterfaceExtraction(
				file,
				source,
				{
					name: settings.name ?? "RepositoryContract",
					position: settings.position ?? source.indexOf("Repository"),
					members,
				},
				options,
				root
			),
		settings
	);
}

test("[BDD:CINT-001,CINT-003,CINT-005] select members in source order without changing runtime text", async () => {
	const source = `export class Repository {
	// Retain this field comment.
	readonly id: string = "item";
	private hidden = 3;
	load(value: number): number { return value + this.hidden; }
	unselected(): string { return "keep"; }
}
export function run() { return new Repository().load(4); }
`;
	const { result, updated, fixture } = await analyze(source, ["load", "id"]);
	expect(result.error).toBeUndefined();
	expect(result.changes).toHaveLength(2);
	expect(result.selection?.members).toEqual(["id", "load"]);
	expect(updated).toContain("export interface RepositoryContract");
	expect(updated).toContain("readonly id: string;");
	expect(updated).toContain("load(value: number): number;");
	expect(updated).toContain("class Repository implements RepositoryContract");
	expect(
		updated.slice(updated.indexOf("{", updated.indexOf("class Repository")))
	).toBe(source.slice(source.indexOf("{")));
	await Bun.write(fixture.path("updated.ts"), updated);
	expect((await import(fixture.path("updated.ts"))).run()).toBe(7);
});

test("[BDD:CINT-002,CINT-003,CINT-004] preserve optional, readonly, imports and existing implements", async () => {
	const source = `import type { Item } from "./item";
interface Existing { id: string }
export class Repository implements Existing {
	readonly id: string = "item";
	optional?: Item;
	load?(id: string, ...extra: number[]): Promise<Item> { return Promise.resolve({ id: id + extra.length }); }
}
`;
	const { result, updated } = await analyze(
		source,
		["id", "optional", "load"],
		{
			files: { "item.ts": "export interface Item { id: string }" },
		}
	);
	expect(result.error).toBeUndefined();
	expect(updated).toContain("implements Existing, RepositoryContract");
	expect(updated).toContain("optional?: Item;");
	expect(updated).toContain(
		"load?(id: string, ...extra: number[]): Promise<Item>;"
	);
	expect(updated.startsWith('import type { Item } from "./item";')).toBe(true);
});

test("[BDD:CINT-004,CINT-010] infer nameable fields, returns and defaulted parameters", async () => {
	const source = `export class Repository {
	count = 3;
	readonly tag = "fixed";
	load(prefix = "item") { return { id: prefix, count: this.count }; }
}
export const consumer: { count: number; load(prefix?: string): { id: string; count: number } } = new Repository();`;
	const { result, updated } = await analyze(source, ["count", "tag", "load"]);
	expect(result.error).toBeUndefined();
	expect(updated).toContain("count: number;");
	expect(updated).toContain('readonly tag: "fixed";');
	expect(updated).toContain("load(prefix?: string):");
	expect(updated).not.toContain(": any");
});

test("[BDD:CINT-005] preserve CRLF, UTF-16 selection and class documentation", async () => {
	const source =
		"// 😀 prefix\r\n/** Original class documentation. */\r\nexport class Repository { value: number = 1; }\r\n";
	const { result, updated } = await analyze(source, ["value"]);
	expect(result.error).toBeUndefined();
	expect(updated).toContain(
		"/** Original class documentation. */\r\nexport class Repository implements RepositoryContract"
	);
	expect(updated.split("Original class documentation.")).toHaveLength(2);
	expect(updated.replaceAll("\r\n", "")).not.toContain("\n");
});

test("[BDD:CINT-002,CINT-004] represent parameter defaults and destructuring without moving runtime initialization", async () => {
	const source =
		'export class Repository { load({ id = "item" }: { id?: string }, first = 1, last: string): string { return id + first + last; } }';
	const { result, updated } = await analyze(source, ["load"]);
	expect(result.error).toBeUndefined();
	expect(updated).toContain(
		"load({ id }: { id?: string }, first: (number) | undefined, last: string): string;"
	);
	expect(updated).toContain(source.slice(source.indexOf("{")));
});

test("[BDD:CINT-001] local classes produce local contracts and quoted names retain spelling", async () => {
	const source =
		'export {}; class Repository { "item-id": string = "a"; 0(): number { return 1; } }';
	const { result, updated } = await analyze(source, ["item-id", "0"]);
	expect(result.error).toBeUndefined();
	expect(updated).toContain("interface RepositoryContract");
	expect(updated).not.toContain("export interface");
	expect(updated).toContain('"item-id": string;');
	expect(updated).toContain("0(): number;");
});

for (const [label, source, members] of [
	["private", "export class Repository { private value = 1; }", ["value"]],
	["hash private", "export class Repository { #value = 1; }", ["#value"]],
	["protected", "export class Repository { protected value = 1; }", ["value"]],
	["static", "export class Repository { static value = 1; }", ["value"]],
	[
		"accessor",
		"export class Repository { get value() { return 1; } }",
		["value"],
	],
	[
		"constructor",
		"export class Repository { constructor() {} }",
		["constructor"],
	],
	[
		"parameter property",
		"export class Repository { constructor(public value: number) {} }",
		["value"],
	],
	[
		"overload",
		"export class Repository { load(value: string): string; load(value: string) { return value; } }",
		["load"],
	],
	[
		"computed",
		'const key = "value"; export class Repository { [key] = 1; }',
		["value"],
	],
	["generic class", "export class Repository<T> { value?: T; }", ["value"]],
	[
		"generic method",
		"export class Repository { load<T>(value: T): T { return value; } }",
		["load"],
	],
	[
		"inheritance",
		"class Parent {} export class Repository extends Parent { value = 1; }",
		["value"],
	],
	["abstract", "export abstract class Repository { value = 1; }", ["value"]],
	["ambient", "export declare class Repository { value: number; }", ["value"]],
	[
		"merged",
		"export interface Repository { other: string } export class Repository { value = 1; }",
		["value"],
	],
	[
		"this return",
		"export class Repository { load(): this { return this; } }",
		["load"],
	],
	[
		"this parameter",
		"export class Repository { load(this: Repository) { return 1; } }",
		["load"],
	],
	[
		"inferred private class",
		"export class Repository { value = new class { private hidden = 1; }; }",
		["value"],
	],
	["unresolved type", "export class Repository { value: Missing; }", ["value"]],
	[
		"suppression",
		"// @ts-nocheck\nexport class Repository { value = missing; }",
		["value"],
	],
	[
		"nested",
		"export function outer() { class Repository { value = 1; } return Repository; }",
		["value"],
	],
	["unknown", "export class Repository { value = 1; }", ["missing"]],
	["duplicate", "export class Repository { value = 1; }", ["value", "value"]],
	["empty", "export class Repository { value = 1; }", []],
] as const) {
	test(`[BDD:CINT-006,CINT-007,CINT-008,CINT-009] refuse ${label} without edits`, async () => {
		const { result, updated } = await analyze(source, [...members]);
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

for (const name of ["bad name", "class", "Repository", "Array"]) {
	test(`[BDD:CINT-006] refuse unavailable interface name ${name}`, async () => {
		const source = "export class Repository { value = 1; }";
		const { result, updated } = await analyze(source, ["value"], { name });
		expect(result.error).toBeDefined();
		expect(updated).toBe(source);
	});
}

test("[BDD:CINT-006] position must select the class declaration name", async () => {
	const source = "export class Repository { value = 1; }";
	for (const position of [-1, 1.5, source.length, source.indexOf("value")]) {
		const { result } = await analyze(source, ["value"], { position });
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
	}
});
