import { expect, test } from "bun:test";
import type ts from "typescript";
import { makeProject } from "../commands/__test-helpers.ts";
import { planDeclarationDeletion } from "./declaration-deletion.ts";
import { loadProject } from "./project.ts";
import { applyTextChanges } from "./text-changes.ts";

async function analyze(
	source: string,
	name = "unused",
	settings: { position?: number; options?: ts.CompilerOptions } = {}
) {
	const fixture = await makeProject({
		name: "declaration-deletion",
		files: { "source.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const result = planDeclarationDeletion(
		fixture.path("source.ts"),
		source,
		settings.position ?? source.indexOf(name),
		{ ...project.compilerOptions, ...settings.options },
		project.rootDir
	);
	return { fixture, result, updated: applyTextChanges(source, result.changes) };
}

for (const declaration of [
	"function unused(value: number): number { return value + 1; }",
	"type unused<T> = { readonly value?: T };",
	"interface unused<T> { readonly value?: T }",
]) {
	test(`[BDD:DDEL-001,DDEL-002] delete exactly one private declaration: ${declaration}`, async () => {
		const source = `// Keep heading\n${declaration}\nexport const retained = 1;\n`;
		const { result, updated } = await analyze(source);
		expect(result.error).toBeUndefined();
		expect(result.selection?.name).toBe("unused");
		expect(result.references).toEqual([]);
		expect(result.changes).toEqual([
			{
				start: source.indexOf(declaration),
				end: source.indexOf(declaration) + declaration.length,
				newText: "",
			},
		]);
		expect(updated).toBe("// Keep heading\n\nexport const retained = 1;\n");
	});
}

for (const declaration of [
	"function unused(n: number): number { return n ? unused(n - 1) : 0; }",
	"type unused = { next?: unused };",
	"interface unused { next?: unused }",
]) {
	test(`[BDD:DDEL-003] references entirely inside the removed declaration disappear: ${declaration}`, async () => {
		const { result, updated } = await analyze(`${declaration}\nexport {};`);
		expect(result.error).toBeUndefined();
		expect(result.references).toEqual([]);
		expect(updated).toBe("\nexport {};");
	});
}

for (const source of [
	"function unused(): number { return 1; } export const value = unused();",
	"function unused(): number { return other(); } function other(): number { return unused(); } export {};",
	"type unused = string; export type Kept = unused;",
	"interface unused { value: number } type Kept = unused; export {};",
	"function unused(): number { return 1; } export const object = { unused };",
	"function unused(): number { return 1; } /** {@link unused} */ export const kept = 1;",
	"type unused = string; /** @type {unused} */ export const kept = 'x';",
]) {
	test(`[BDD:DDEL-003] remaining value, type, mutual or documentation reference refuses: ${source}`, async () => {
		const { result, updated } = await analyze(source);
		expect(result.error?.code).toBe("UnsupportedTarget");
		expect(result.references.length).toBeGreaterThan(0);
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

for (const source of [
	"export function unused() { return 1; }",
	"function unused() { return 1; } export { unused as publicName };",
	"type unused = string; export type { unused as PublicType };",
	"function unused() { return 1; } export default unused;",
	"export default function unused() { return 1; }",
]) {
	test(`[BDD:DDEL-004] exported identities refuse: ${source}`, async () => {
		const { result, updated } = await analyze(source);
		expect(result.error).toBeDefined();
		expect(result.exported).toBe(true);
		expect(updated).toBe(source);
	});
}

for (const source of [
	"function unused() { return 1; }",
	"declare function unused(): number; export {};",
	"declare interface unused { value: number } export {};",
	"function unused(value: string): string; function unused(value: string) { return value; } export {};",
	"interface unused { value: number } interface unused { other: string } export {};",
	"namespace Owner { function unused() {} } export {};",
	"function owner() { function unused() {} } export {};",
	"class unused {} export {};",
	"const unused = 1; export {};",
	"function unused() {} eval('unused()'); export {};",
	"function unused() {} (eval as (code: string) => unknown)('unused()'); export {};",
	"// @ts-nocheck\nfunction unused() { return missing; } export {};",
]) {
	test(`[BDD:DDEL-005,DDEL-009] unsupported or unprovable declaration refuses: ${source}`, async () => {
		const { result, updated } = await analyze(source, "unused", {
			options: { noCheck: true },
		});
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

test("[BDD:DDEL-003] unrelated shadowed names and property spellings are preserved", async () => {
	const source =
		"function unused() {} export function retained(unused: number) { return { unused, object: { unused: 1 } }; }";
	const { result, updated } = await analyze(source);
	expect(result.error).toBeUndefined();
	expect(updated).toBe(source.replace("function unused() {}", ""));
});

test("[BDD:DDEL-006] only attached documentation is removed with CRLF and UTF-16 preserved", async () => {
	const prefix =
		"// 😀 heading\r\nexport const first = 1; // prior trailing\r\n// Keep unrelated\r\n";
	const removed = "/** Selected docs. */\r\nfunction unused() { return 1; }";
	const suffix =
		" // Keep trailing\r\n/** Neighbor docs. */\r\nexport const next = 2;\r\n";
	const { result, updated } = await analyze(prefix + removed + suffix);
	expect(result.error).toBeUndefined();
	expect(result.changes).toEqual([
		{ start: prefix.length, end: prefix.length + removed.length, newText: "" },
	]);
	expect(updated).toBe(prefix + suffix);
});

for (const prefix of [
	"/** File header. */\n\n",
	"/** @license Keep license. */\n",
	"export const retained = 1; /** Prior trailing. */\n",
]) {
	test(`[BDD:DDEL-006] preserve ambiguous or file-level documentation: ${JSON.stringify(prefix)}`, async () => {
		const source = `${prefix}function unused() {}\nexport {};`;
		const { result, updated } = await analyze(source);
		expect(result.error).toBeUndefined();
		expect(updated).toBe(`${prefix}\nexport {};`);
	});
}

for (const position of [
	-1,
	1.5,
	Number.NaN,
	Number.POSITIVE_INFINITY,
	500,
	0,
]) {
	test(`[BDD:DDEL-007] invalid name position refuses: ${position}`, async () => {
		const source = "function unused() {} export {};";
		const { result, updated } = await analyze(source, "unused", { position });
		expect(result.error?.code).toBe("InvalidPosition");
		expect(updated).toBe(source);
	});
}
