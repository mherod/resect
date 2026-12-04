import { expect, test } from "bun:test";
import ts from "typescript";
import { analyzeDeclarationMove } from "./declaration-move-analysis.ts";
import { moduleInitializationError } from "./module-initialization.ts";
import { createSourceFileFromText } from "./source-file.ts";

const options = {
	module: ts.ModuleKind.ESNext,
	target: ts.ScriptTarget.ESNext,
};
const analyze = (content: string, name = "selected") =>
	analyzeDeclarationMove(
		"/project/source.ts",
		content,
		content.indexOf(name),
		options
	);

test("[BDD:MDEC-001,MDEC-003] selects exact documentation, recursion, generics and imported dependencies", () => {
	const content =
		'// license stays\n\nimport { helper as work, unused } from "./dep";\nimport type { Shape } from "./types";\n/** Selected documentation. */\nexport function selected<T extends Shape>(value: T): T { work(value); return value ? selected(value) : value; }\nexport function remaining() { return selected({}); }\n';
	const result = analyze(content);
	expect(result.error).toBeUndefined();
	expect(result.selection).toMatchObject({
		name: "selected",
		kind: "function",
		exported: true,
		sourceReferences: true,
	});
	expect(result.selection?.imports.map((entry) => entry.locals)).toEqual([
		["work"],
		["Shape"],
	]);
	expect(result.selection?.text).toBe(
		"/** Selected documentation. */\nexport function selected<T extends Shape>(value: T): T { work(value); return value ? selected(value) : value; }"
	);
});

for (const declaration of [
	"function selected<T>(value: T) { return value; }",
	"type selected<T> = { value: T };",
	"interface selected<T> { value: T }",
]) {
	test(`[BDD:MDEC-001,MDEC-002] accepts private declaration ${declaration}`, () => {
		const result = analyze(`export {};\n${declaration}`);
		expect(result.error).toBeUndefined();
		expect(result.selection?.sourceReferences).toBe(false);
		expect(result.selection?.exported).toBe(false);
	});
}

test("[BDD:MDEC-003] distinguishes shorthand values, property names, local shadows and globals", () => {
	const result = analyze(
		'import { helper } from "./dep"; export function selected(value: {helper: number}) { const local = {helper}; return [local.helper, value.helper, Math.max(1, 2)]; }'
	);
	expect(result.error).toBeUndefined();
	expect(result.selection?.imports[0]?.locals).toEqual(["helper"]);
	expect(result.selection?.globals).toEqual(["Math"]);
});

test("[BDD:MDEC-003] distinguishes dependencies retained by the remaining source", () => {
	const result = analyze(
		'import { alone, shared } from "./dep"; export function selected() { return alone() + shared(); } export function remaining() { return shared(); }'
	);
	expect(result.error).toBeUndefined();
	expect(result.selection?.imports).toEqual([
		{ start: 0, locals: ["alone", "shared"], retained: ["shared"] },
	]);
});

test("[BDD:MDEC-003] a shorthand value reference reads the declaration without assigning it", () => {
	const result = analyze(
		"export function selected() { return 1; } export const registry = { selected };"
	);
	expect(result.error).toBeUndefined();
	expect(result.selection?.sourceReferences).toBe(true);
});

for (const content of [
	"const captured = 1; export function selected() { return captured; }",
	"interface Local {} export function selected(value: Local) { return value; }",
	"export function selected() {} selected = () => {};",
	"export function selected() {} ({ selected } = { selected: () => {} });",
	"export function selected(): void; export function selected() {}",
	"export interface selected {} export interface selected { value: number }",
	"export default function selected() {}",
	"export declare function selected(): void;",
	"export class selected {}",
	"function selected() {} export { selected as publicName };",
	"function selected() {} export { selected };",
	"function selected() {}",
	"export function outer() { function selected() {} }",
	"export function selected() { return import.meta.url; }",
	"export function selected() { return __dirname; }",
	"export function selected() { return require('./dep'); }",
	"export function selected(name: string) { return import(name); }",
	"export function selected() { return eval('value'); }",
	"export type selected = import('./dep', { with: { 'resolution-mode': 'unknown' } }).Value;",
	"import { Value } from './dep'; export type selected = Value;",
	"export interface selected {} export const value = selected;",
]) {
	test(`[BDD:MDEC-006,MDEC-007,MDEC-008] refuses unproven declaration ${content}`, () => {
		const result = analyze(content);
		expect(result.selection).toBeUndefined();
		expect(result.error?.message.length).toBeGreaterThan(0);
	});
}

test("[BDD:MDEC-006] rejects non-name and invalid UTF-16 offsets", () => {
	const content = "/* 🌱 */ export function selected() { return 1; }";
	for (const position of [
		-1,
		0,
		content.indexOf("return"),
		content.length,
		1.5,
		Number.NaN,
	]) {
		expect(
			analyzeDeclarationMove("/project/source.ts", content, position, options)
				.error?.code
		).toBe("InvalidPosition");
	}
	expect(analyze(content).selection?.name).toBe("selected");
});

test("[BDD:MDEC-002] type references and explicitly type-only imports remain type-only", () => {
	const result = analyze(
		'import type { Base } from "./dep"; export interface selected<T> extends Base { value: T; next?: selected<T> } export type Other = selected<string>;'
	);
	expect(result.error).toBeUndefined();
	expect(result.selection?.sourceReferences).toBe(true);
	expect(result.selection?.imports[0]?.locals).toEqual(["Base"]);
});

for (const content of [
	"export function selected() { return Date.now(); }",
	'export type Value = string; export interface Shape {} export const value = { list: [1, "two", null], fn: () => 1 };',
	'import { helper } from "./dep"; export { helper };',
]) {
	test(`[BDD:MDEC-005] accepts inert module syntax ${content}`, () => {
		expect(
			moduleInitializationError(
				createSourceFileFromText("/project/source.ts", content)
			)
		).toBeUndefined();
	});
}

for (const content of [
	"export const value = run();",
	"export let value = 1;",
	"export class Thing {}",
	"export enum State { Ready }",
	"export namespace Scope {}",
	"run();",
	"export const value = { [name]: 1 };",
	"export const value = { ...other };",
	"export const value = { get field() { return 1; } };",
	"export const value = await run();",
	"export default run();",
]) {
	test(`[BDD:MDEC-008] refuses active or unknown module initialization ${content}`, () => {
		expect(
			moduleInitializationError(
				createSourceFileFromText("/project/source.ts", content)
			)
		).toBeDefined();
	});
}
