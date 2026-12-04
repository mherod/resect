import { expect, test } from "bun:test";
import { planConstantInlining } from "./constant-inlining.ts";
import {
	createExtractionAnalyzer,
	evaluateExtractedSource,
} from "./extraction-test-helpers.ts";

const analyze = createExtractionAnalyzer(
	(file, content, start, _end, _name, options, root) =>
		planConstantInlining(file, content, start, options, root),
	"unused"
);

for (const initializer of ["'Total'", "2 + 3", "-2", "true", "null", "3n"]) {
	test(`[BDD:LINL-001,LINL-002] inline the sole local read of ${initializer}`, async () => {
		const source = `export function run() { const value = ${initializer}; return value; }`;
		const { result, updated } = await analyze(source, "value");
		expect(result.error).toBeUndefined();
		expect(result.changes).toHaveLength(2);
		expect(updated).toContain(`return (${initializer});`);
		expect(updated).not.toContain("const value");
		expect(await evaluateExtractedSource(updated)).toEqual(
			await evaluateExtractedSource(source)
		);
	});
}

test("[BDD:LINL-003] parenthesize an initializer inside the consuming expression", async () => {
	const source =
		"export function run() { const value = 2 + 3; return value * 4; }";
	const { result, updated } = await analyze(source, "value * 4");
	expect(result.error).toBeUndefined();
	expect(updated).toContain("return (2 + 3) * 4;");
	expect(await evaluateExtractedSource(updated)).toBe(20);
});

test("[BDD:LINL-001,LINL-004] select the declaration and preserve a shadow in another scope", async () => {
	const source =
		"export function other() { const value = 9; return value; } export function run() { const value = 2 + 3; return value; }";
	const position = source.indexOf("value = 2");
	const { result, updated } = await analyze(source, "value", {
		start: position,
	});
	expect(result.error).toBeUndefined();
	expect(updated).toContain("other() { const value = 9; return value; }");
	expect(await evaluateExtractedSource(updated)).toBe(5);
});

test("[BDD:LINL-005] preserve surrounding and internal comments once with CRLF", async () => {
	const source =
		"// 😀\r\nexport function run() {\r\n // before\r\n const /* binding */ value = 2 /* value */ + 3; // after\r\n return value;\r\n}\r\n";
	const { result, updated } = await analyze(source, "value;");
	expect(result.error).toBeUndefined();
	for (const comment of [
		"// 😀",
		"// before",
		"/* binding */",
		"/* value */",
		"// after",
	]) {
		expect(updated.split(comment)).toHaveLength(2);
	}
	expect(updated).toContain("\r\n");
	expect(await evaluateExtractedSource(updated)).toBe(5);
});

test("[BDD:LINL-002] inline into a single local initializer with stable widened type", async () => {
	const source =
		"export function run() { const value = 2 + 3; let total = value * 2; return total; }";
	const { result, updated } = await analyze(source, "value * 2");
	expect(result.error).toBeUndefined();
	expect(updated).toContain("let total = (2 + 3) * 2;");
	expect(await evaluateExtractedSource(updated)).toBe(10);
});

for (const [label, source] of [
	[
		"multiple reads",
		"export function run() { const value = 2; return value + value; }",
	],
	[
		"write",
		"export function run() { const value = 2; value = 3; return value; }",
	],
	[
		"multiple declarations",
		"export function run() { const value = 2, other = 3; return value; }",
	],
	[
		"destructuring",
		"export function run() { const { value } = { value: 2 }; return value; }",
	],
	[
		"dependency read",
		"export function run() { const prior = 2; const value = prior + 1; return value; }",
	],
	[
		"call",
		"export function run() { const value = Math.random(); return value; }",
	],
	[
		"object identity",
		"export function run() { const value = {}; return value; }",
	],
	[
		"array identity",
		"export function run() { const value = []; return value; }",
	],
	["closure", "export function run() { const value = 2; return () => value; }"],
	[
		"conditional",
		"export function run() { const value = 2; return true ? value : 0; }",
	],
	[
		"short circuit",
		"export function run() { const value = 2; return true && value; }",
	],
	[
		"intervening statement",
		"export function run() { const value = 2; let other = 1; return value; }",
	],
	[
		"loop",
		"export function run() { for (;;) { const value = 2; return value; } }",
	],
	[
		"type reference",
		"export function run() { const value = 2; type Value = typeof value; return value; }",
	],
	["module value", "const value = 2; export function run() { return value; }"],
	[
		"effectful sibling",
		"export function run() { const value = 2; return value + Math.random(); }",
	],
	[
		"suppressed typing",
		"// @ts-nocheck\nexport function run() { const value = 2; return value; }",
	],
	[
		"non-finite",
		"export function run() { const value = 1 / 0; return value; }",
	],
	[
		"inference drift",
		"export function run() { const value: number = 2; const next = value; return next; }",
	],
] as const) {
	test(`[BDD:LINL-006,LINL-007,LINL-008,LINL-009] refuse ${label}`, async () => {
		const { result, updated } = await analyze(source, "value");
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

test("[BDD:LINL-001] reject an invalid position without widening the selection", async () => {
	const source = "export function run() { const value = 2; return value; }";
	const { result, updated } = await analyze(source, "value", { start: -1 });
	expect(result.error?.code).toBe("InvalidPosition");
	expect(updated).toBe(source);
});
