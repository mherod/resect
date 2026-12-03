import { expect, test } from "bun:test";
import ts from "typescript";
import type { ExportInfo } from "../index.ts";
import { scanExports } from "./scanner.ts";

function scan(source: string): ExportInfo[] {
	return scanExports(
		ts.createSourceFile(
			"/missing/provenance.ts",
			source,
			ts.ScriptTarget.Latest
		)
	);
}

test.each([
	"./missing",
	"@scope/package/subpath",
	"",
])("[BDD:EXPT-001] named re-exports retain literal source %j without resolution", (from) => {
	expect(
		scan(
			`export { Original as Alias, default as Widget, value as default } from ${JSON.stringify(from)};`
		)
	).toEqual([
		{ name: "Alias", type: "named", isType: false, line: 1, from },
		{ name: "Widget", type: "named", isType: false, line: 1, from },
		{ name: "default", type: "named", isType: false, line: 1, from },
	]);
});

test("[BDD:EXPT-001] namespace and type-only provenance preserves flags and binding lines", () => {
	expect(
		scan(
			[
				'export * as ns from "./missing";',
				'export type * as Types from "@scope/types";',
				"export {",
				"  type Input as ValueType,",
				"  output as Value,",
				'} from "./mixed";',
				'export type { Result as Output } from "./types";',
			].join("\n")
		)
	).toEqual([
		{ name: "ns", type: "named", isType: false, line: 1, from: "./missing" },
		{
			name: "Types",
			type: "named",
			isType: true,
			line: 2,
			from: "@scope/types",
		},
		{
			name: "ValueType",
			type: "named",
			isType: true,
			line: 4,
			from: "./mixed",
		},
		{ name: "Value", type: "named", isType: false, line: 5, from: "./mixed" },
		{ name: "Output", type: "named", isType: true, line: 7, from: "./types" },
	]);
});

test.each([
	["export const value = 1;", "value", "named", false],
	["export function value() {}", "value", "named", false],
	["export class Value {}", "Value", "named", false],
	["export interface Value {}", "Value", "named", true],
	["export type Value = string;", "Value", "named", true],
	["export enum Value { One }", "Value", "named", false],
	["export { value as Alias };", "Alias", "named", false],
	["export default value;", "default", "default", false],
	["export = value;", "default", "default", false],
] as const)("[BDD:EXPT-002] local form omits provenance: %s", (source, name, type, isType) => {
	const entries = scan(source);
	const legacy: ExportInfo = { name, type, isType, line: 1 };
	expect(entries).toEqual([legacy]);
	expect(Object.hasOwn(entries[0] ?? {}, "from")).toBe(false);
});

test("[BDD:EXPT-002] mixed input preserves membership, order and imported-local omission", () => {
	const entries = scan(
		[
			'import { imported } from "./origin";',
			"export { imported as localAlias };",
			'export { remote as remoteAlias } from "./remote";',
			'export * from "./star";',
			"export const local = 1;",
		].join("\n")
	);
	expect(entries).toEqual([
		{ name: "localAlias", type: "named", isType: false, line: 2 },
		{
			name: "remoteAlias",
			type: "named",
			isType: false,
			line: 3,
			from: "./remote",
		},
		{ name: "local", type: "named", isType: false, line: 5 },
	]);
	expect(Object.hasOwn(entries[0] ?? {}, "from")).toBe(false);
	expect(Object.hasOwn(entries[2] ?? {}, "from")).toBe(false);
	expect(scan('export * from "./missing";')).toEqual([]);
	expect(scan("")).toEqual([]);
});

test("non-string export specifiers retain existing membership without invented provenance", () => {
	expect(scan("export { value } from identifier;")).toEqual([
		{ name: "value", type: "named", isType: false, line: 1 },
	]);
});
