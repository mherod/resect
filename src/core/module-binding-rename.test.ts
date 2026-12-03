import { expect, test } from "bun:test";
import ts from "typescript";
import { planModuleBindingRename } from "./lexical-rename.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

const OPTIONS: ts.CompilerOptions = {
	target: ts.ScriptTarget.ESNext,
	module: ts.ModuleKind.ESNext,
	strict: true,
};

function plan(marked: string, oldName = "foo", newName = "bar") {
	let content = "";
	let cursor = 0;
	let position: number | undefined;
	const changes: TextChange[] = [];
	for (const match of marked.matchAll(/\/\*(binding|name)\*\//g)) {
		content += marked.slice(cursor, match.index);
		if (match[1] === "binding") {
			position = content.length;
		} else {
			changes.push({
				start: content.length,
				end: content.length + oldName.length,
				newText: newName,
			});
		}
		cursor = match.index + match[0].length;
	}
	content += marked.slice(cursor);
	const result = planModuleBindingRename(
		"/virtual/input.ts",
		content,
		oldName,
		newName,
		OPTIONS,
		{ position, changes }
	);
	return { result, after: applyTextChanges(content, result.changes) };
}

const successes = [
	{
		name: "unaliased import and local export propagate while keys and shadowing stay stable",
		source:
			'import { /*binding*/foo } from "./source"; export { foo }; const box = { foo }; foo(); function shadow(foo: number) { return foo; }',
		expected:
			'import { bar } from "./source"; export { bar }; const box = { foo: bar }; bar(); function shadow(foo: number) { return foo; }',
	},
	{
		name: "exported function and recursion",
		source:
			"export function /*binding*/foo(value: number): number { return value ? foo(value - 1) : 0; }",
		expected:
			"export function bar(value: number): number { return value ? bar(value - 1) : 0; }",
	},
	{
		name: "local export alias stays deliberate",
		source:
			"const /*binding*/foo = 1; export { foo, foo as publicFoo, foo as fooAlias };",
		expected:
			"const bar = 1; export { bar, bar as publicFoo, bar as fooAlias };",
	},
	{
		name: "explicit imported alias retains its local binding",
		source:
			'import { /*name*/foo as local } from "./source"; export { local }; local();',
		expected:
			'import { bar as local } from "./source"; export { local }; local();',
	},
	{
		name: "same-spelling explicit imported alias retains its local binding",
		source: 'import { /*name*/foo as foo } from "./source"; foo();',
		expected: 'import { bar as foo } from "./source"; foo();',
	},
	{
		name: "public root alias leaves its private declaration and references intact",
		source:
			"const local = 1; export { local as /*name*/foo }; const value = local;",
		expected: "const local = 1; export { local as bar }; const value = local;",
	},
	{
		name: "direct re-export edits are foreign names",
		source:
			'export { /*name*/foo } from "./source"; export { /*name*/foo as publicFoo } from "./source";',
		expected:
			'export { bar } from "./source"; export { bar as publicFoo } from "./source";',
	},
	{
		name: "type-only import and export retain modifiers",
		source:
			'import type { /*binding*/foo } from "./source"; export type { foo }; const value: foo = {};',
		expected:
			'import type { bar } from "./source"; export type { bar }; const value: bar = {};',
	},
	{
		name: "class uses retain value and type meanings",
		source: "export class /*binding*/foo {} const value: foo = new foo();",
		expected: "export class bar {} const value: bar = new bar();",
	},
	{
		name: "enum bindings retain member names",
		source: "export enum /*binding*/foo { foo } const value: foo = foo.foo;",
		expected: "export enum bar { foo } const value: bar = bar.foo;",
	},
];

for (const example of successes) {
	test(`[BDD:REN-008,REN-009,REN-010] module binding: ${example.name}`, () => {
		const { result, after } = plan(example.source);
		expect(result.error).toBeUndefined();
		expect(after).toBe(example.expected);
	});
}

const refusals = [
	{
		name: "nested capture",
		source:
			'import { /*binding*/foo } from "./source"; function use(bar: number) { return foo() + bar; }',
		code: "NameConflict",
	},
	{
		name: "duplicate top-level binding",
		source: 'import { /*binding*/foo } from "./source"; const bar = 1; foo();',
		code: "NameConflict",
	},
	{
		name: "capture of an unresolved reference",
		source: "export const /*binding*/foo = 1; const value = bar;",
		code: "NameConflict",
	},
	{
		name: "duplicate public alias",
		source:
			"const local = 1; const other = 2; export { local as /*name*/foo, other as bar };",
		code: "NameConflict",
	},
	{
		name: "arbitrary foreign token edit",
		source: "export const /*name*/foo = 1;",
		code: "UnsupportedTarget",
	},
	{
		name: "dynamic scope",
		source: "export const /*binding*/foo = 1; eval('foo');",
		code: "UnsupportedTarget",
	},
	{
		name: "overloaded declaration",
		source:
			"export function /*binding*/foo(value: number): number; export function foo(value: number) { return value; }",
		code: "AmbiguousTarget",
	},
	{
		name: "ambient declaration",
		source: "export declare const /*binding*/foo: number;",
		code: "UnsupportedTarget",
	},
] as const;

for (const example of refusals) {
	test(`[BDD:REN-012] module binding refuses ${example.name}`, () => {
		const { result } = plan(example.source);
		expect(result.error?.code).toBe(example.code);
		expect(result.changes).toEqual([]);
	});
}

test("[BDD:REN-015] supported unchanged module name has no edits", () => {
	const { result } = plan("export const /*binding*/foo = 1;", "foo", "foo");
	expect(result).toEqual({ changes: [] });
});
