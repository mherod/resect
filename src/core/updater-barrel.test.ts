import { expect, test } from "bun:test";
import ts from "typescript";
import { scanExports } from "./scanner.ts";
import { createSourceFileFromText } from "./source-file.ts";
import { addExportToDestinationBarrel } from "./updater.ts";

const barrelPath = "/repo/src/index.ts";
const targetPath = "/repo/src/moved.ts";

test.each([
	["named re-export", 'export {\n  first,\n  second,\n} from "./existing";\n'],
	[
		"type re-export",
		'export type {\n  First,\n  Second,\n} from "./existing";\n',
	],
	["local exports", "const first = 1;\nexport {\n  first,\n};\n"],
	["function", "export function first() {\n  return 1;\n}\n"],
	["class", "export class First {\n  value = 1;\n}\n"],
	["interface", "export interface First {\n  value: number;\n}\n"],
	["namespace", "export namespace First {\n  export const value = 1;\n}\n"],
	["object", "export const first = {\n  value: 1,\n};\n"],
	["default expression", "export default {\n  value: 1,\n};\n"],
	[
		"trailing line comment",
		'export {\n  first,\n} from "./existing"; // keep\n',
	],
	[
		"trailing multiline comment",
		'export { first } from "./existing"; /* keep\nthis comment */\n',
	],
	["semicolon-free", 'export {\n  first\n} from "./existing"\n'],
])("inserts after the complete %s (#275)", (_name, prefix) => {
	const suffix =
		"\n// Keep this with the local declaration.\nconst local = true;\n";
	const before = prefix + suffix;
	const { newContent, update } = addExportToDestinationBarrel(
		before,
		targetPath,
		barrelPath
	);
	const quote = prefix.includes('"') ? '"' : "'";
	expect(newContent).toBe(
		`${prefix}export * from ${quote}./moved${quote};\n${suffix}`
	);
	expect(newContent.split("\n")[update.line - 1]).toBe(
		`export * from ${quote}./moved${quote};`
	);
	expect(
		ts.transpileModule(newContent, { reportDiagnostics: true }).diagnostics
	).toEqual([]);
	expect(scanExports(createSourceFileFromText(barrelPath, newContent))).toEqual(
		scanExports(createSourceFileFromText(barrelPath, before))
	);
});

test.each([
	["empty barrel", "", "", ""],
	["missing final newline", 'export { first } from "./existing";', "\n", ""],
	[
		"trailing comment at EOF",
		'export { first } from "./existing"; // keep',
		"\n",
		"",
	],
	["no exports", "const local = true; // keep", "\n", ""],
	[
		"same-line declaration",
		'export { first } from "./existing";',
		"\n",
		" const local = true;\n",
	],
	["export-like template text", "const text = `\nexport {\n`;\n", "", ""],
])("separates the new statement with %s (#275)", (_name, prefix, separator, suffix) => {
	const before = prefix + suffix;
	const { newContent, update } = addExportToDestinationBarrel(
		before,
		targetPath,
		barrelPath
	);
	const quote = prefix.includes('"') ? '"' : "'";
	expect(newContent).toBe(
		`${prefix}${separator}export * from ${quote}./moved${quote};\n${suffix}`
	);
	expect(newContent.split("\n")[update.line - 1]).toBe(
		`export * from ${quote}./moved${quote};`
	);
	expect(
		ts.transpileModule(newContent, { reportDiagnostics: true }).diagnostics
	).toEqual([]);
});

test("preserves CRLF around a multiline re-export (#275)", () => {
	const prefix = 'export {\r\n  first,\r\n} from "./existing";\r\n';
	const suffix = "\r\nconst local = true;\r\n";
	const { newContent } = addExportToDestinationBarrel(
		prefix + suffix,
		targetPath,
		barrelPath
	);
	expect(newContent).toBe(`${prefix}export * from "./moved";\r\n${suffix}`);
});

test("keeps an existing multiline export unchanged (#275)", () => {
	const before = 'export {\n  first,\n} from "./moved";\nconst local = true;\n';
	expect(
		addExportToDestinationBarrel(before, targetPath, barrelPath).newContent
	).toBe(before);
});
