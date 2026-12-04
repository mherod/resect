import { expect, test } from "bun:test";
import { planConstantExtraction } from "./constant-extraction.ts";
import {
	createExtractionAnalyzer,
	evaluateExtractedSource,
} from "./extraction-test-helpers.ts";

const analyze = createExtractionAnalyzer(planConstantExtraction, "extracted");

test("[BDD:LCON-001,LCON-004] extract one arithmetic return without changing its duplicate", async () => {
	const source =
		"export function area(width: number, height: number) { const prior = width * height; return width * height; }";
	const { result, updated } = await analyze(source, "width * height");
	expect(result.error).toBeUndefined();
	expect(result.changes).toHaveLength(2);
	expect(updated).toContain("const prior = width * height;");
	expect(updated).toContain("const extracted = width * height;");
	expect(updated).toContain("return extracted;");
});

for (const expression of ["{ value, nested: [value] }", "[value, value + 1]"]) {
	test(`[BDD:LCON-002,LCON-003] preserve a local initializer ${expression}`, async () => {
		const source = `export function run() { const value = 3; const result = ${expression}; return result; }`;
		const { result, updated } = await analyze(source, expression);
		expect(result.error).toBeUndefined();
		expect(updated).toContain(`const extracted = ${expression};`);
		expect(updated).toContain("const result = extracted;");
		expect(await evaluateExtractedSource(updated)).toEqual(
			await evaluateExtractedSource(source)
		);
	});
}

test("[BDD:LCON-002] retain receiver calls and evaluation order inside the whole expression", async () => {
	const expression = "object.next() + object.next()";
	const source = `export function run() { const object = { value: 1, next() { return this.value++; } }; return ${expression}; }`;
	const { result, updated } = await analyze(source, expression);
	expect(result.error).toBeUndefined();
	expect(await evaluateExtractedSource(source)).toBe(3);
	expect(await evaluateExtractedSource(updated)).toBe(3);
});

test("[BDD:LCON-002] retain nested scopes and loop-body execution frequency", async () => {
	const expression = "index * 2";
	const source = `export function run() { const values: number[] = []; for (let index = 0; index < 3; index++) { const value = ${expression}; values.push(value); } return values; }`;
	const { result, updated } = await analyze(source, expression);
	expect(result.error).toBeUndefined();
	expect(updated.indexOf("const extracted")).toBeGreaterThan(
		updated.indexOf("index++) {")
	);
	expect(await evaluateExtractedSource(updated)).toEqual([0, 2, 4]);
});

for (const [source, selected] of [
	[
		"export function run() { const value: { kind: 'fixed' } = { kind: 'fixed' }; return value; }",
		"{ kind: 'fixed' }",
	],
	[
		"export function make(): { map: (value: number) => number } { return { map: value => value + 1 }; }",
		"{ map: value => value + 1 }",
	],
	[
		"export function identity<T>(value: T): { value: T } { return { value }; }",
		"{ value }",
	],
] as const) {
	test(`[BDD:LCON-003] retain explicit contextual typing for ${selected}`, async () => {
		const { result, updated } = await analyze(source, selected);
		expect(result.error).toBeUndefined();
		expect(result.changes).toHaveLength(2);
		expect(updated).toContain(`= ${selected};`);
	});
}

test("[BDD:LCON-004] preserve comments, CRLF and UTF-16 range units", async () => {
	const selected = "width /* 😀 unit */ * 2";
	const source = `// 😀 prefix\r\nexport function f(width: number) {\r\n\treturn ${selected};\r\n}\r\n`;
	const { result, updated } = await analyze(source, selected);
	expect(result.error).toBeUndefined();
	expect(updated).toContain(
		`const extracted = ${selected};\r\n\treturn extracted;`
	);
	expect(updated.startsWith("// 😀 prefix\r\n")).toBe(true);
});

test("[BDD:LCON-003] a local initializer does not inherit its containing function's return annotation", async () => {
	const source =
		"export function run(): string { const value = 2 * 3; return String(value); }";
	const { result, updated } = await analyze(source, "2 * 3");
	expect(result.error).toBeUndefined();
	expect(updated).toContain("const extracted = 2 * 3;");
	expect(await evaluateExtractedSource(updated)).toBe("6");
});

test("[BDD:LCON-002,LCON-003] a complete conditional expression preserves its selected branch and imported binding", async () => {
	const source =
		"import { fee } from './fees'; export function f(flag: boolean) { return flag ? fee + 1 : fee + 2; }";
	const { result, updated } = await analyze(
		source,
		"flag ? fee + 1 : fee + 2",
		{
			files: { "fees.ts": "export const fee = 3;" },
		}
	);
	expect(result.error).toBeUndefined();
	expect(updated).toContain("const extracted = flag ? fee + 1 : fee + 2;");
	expect(updated).toContain("import { fee } from './fees';");
});

test("[BDD:LCON-002,LCON-003] method receiver and local this stay in the same block", async () => {
	const source =
		"export function run() { const object = { value: 3, get() { return this.value * 2; } }; return object.get(); }";
	const { result, updated } = await analyze(source, "this.value * 2");
	expect(result.error).toBeUndefined();
	expect(await evaluateExtractedSource(updated)).toBe(6);
});

test("[BDD:LCON-003] preserve nested object callback binding identity and inferred function shape", async () => {
	const source =
		"export function run() { const outer = 3; const value = { get: (inner: number) => inner + outer }; return value.get(4); }";
	const { result, updated } = await analyze(
		source,
		"{ get: (inner: number) => inner + outer }"
	);
	expect(result.error).toBeUndefined();
	expect(await evaluateExtractedSource(updated)).toBe(7);
});

for (const [source, selected] of [
	[
		"export function f() { const token: unique symbol = Symbol(); return token; }",
		"Symbol()",
	],
	[
		"export const f: () => { map: (x: number) => number } = function() { return { map: x => x + 1 }; };",
		"{ map: x => x + 1 }",
	],
	["export function f() { return missing + 1; }", "missing + 1"],
	[
		"// @ts-nocheck\nexport function f() { return missing + 1; }",
		"missing + 1",
	],
	[
		"export function f() { // @ts-ignore\n return missing + 1; }",
		"missing + 1",
	],
] as const) {
	test(`[BDD:LCON-003,LCON-005] refuse unprovable contextual or inferred types in ${source}`, async () => {
		const { result, updated } = await analyze(source, selected, {
			options: { noCheck: true },
		});
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

test("[BDD:LCON-006] a partial expression refuses rather than widening the selection", async () => {
	const source = "export function f(value: number) { return value * 2; }";
	const start = source.lastIndexOf("value * 2");
	const { result, updated } = await analyze(source, "value * 2", {
		start: start + 1,
	});
	expect(result.error?.code).toBe("InvalidPosition");
	expect(updated).toBe(source);
});

test("[BDD:LCON-003] a const assertion retains its readonly literal shape", async () => {
	const source =
		"export function run() { const value = { kind: 'fixed' } as const; return value; }";
	const { result, updated } = await analyze(
		source,
		"{ kind: 'fixed' } as const"
	);
	expect(result.error).toBeUndefined();
	expect(updated).toContain("const extracted = { kind: 'fixed' } as const;");
	expect(await evaluateExtractedSource(updated)).toEqual({ kind: "fixed" });
});

for (const prefix of [
	"\n  /** Original binding. */\n  ",
	" /** Original binding. */ ",
	" const prior = 0; // Prior binding.\n  /** Original binding. */\n  ",
]) {
	test(`[BDD:LCON-004] original leading documentation stays attached with prefix ${JSON.stringify(prefix)}`, async () => {
		const source = `export function f(value: number) {${prefix}const result = value * 2; return result; }`;
		const { result, updated } = await analyze(source, "value * 2");
		expect(result.error).toBeUndefined();
		expect(updated.indexOf("const extracted")).toBeLessThan(
			updated.indexOf("/** Original binding. */")
		);
		expect(updated).toMatch(
			/\/\*\* Original binding\. \*\/\s+const result = extracted;/u
		);
		if (prefix.includes("// Prior binding.")) {
			expect(updated).toContain("const prior = 0; // Prior binding.\n");
		}
	});
}

for (const explicit of [false, true]) {
	test(`[BDD:LCON-003,LCON-005] declaration emission requires complete original typing (explicit=${explicit})`, async () => {
		const source = `export function f(value: number)${explicit ? ": number" : ""} { return value * 2; }`;
		const { result, updated } = await analyze(source, "value * 2", {
			options: { declaration: true, isolatedDeclarations: true },
		});
		if (explicit) {
			expect(result.error).toBeUndefined();
			expect(updated).toContain("const extracted: number = value * 2;");
		} else {
			expect(result.error).toBeDefined();
			expect(updated).toBe(source);
		}
	});
}

for (const [source, selected] of [
	["export function f(x: number) { return x++; }", "x++"],
	["export function f(x: number) { return (x = 2); }", "(x = 2)"],
	[
		"export function f(flag: boolean) { return flag && Math.random(); }",
		"Math.random()",
	],
	["export function f(flag: boolean) { return flag ? 1 + 2 : 4; }", "1 + 2"],
	["export function f() { for (let i = 0; i < 3; i++) {} return 0; }", "i < 3"],
	["export function f() { return Math.random() + 2 * 3; }", "2 * 3"],
	["export const f = () => 2 * 3;", "2 * 3"],
	["export function f() { const a = 1, b = 2 * 3; return b; }", "2 * 3"],
	["export function f() { const { a } = { a: 1 }; return a; }", "{ a: 1 }"],
	[
		"export function f(flag: boolean) { if (flag) return 2 * 3; return 0; }",
		"2 * 3",
	],
	[
		"export function f() { const value = () => 1; return value.name; }",
		"() => 1",
	],
	[
		"export function f() { const value = class {}; return value.name; }",
		"class {}",
	],
	[
		"export async function f() { return await Promise.resolve(1); }",
		"await Promise.resolve(1)",
	],
	["export function f() { eval(''); return 2 * 3; }", "2 * 3"],
] as const) {
	test(`[BDD:LCON-005] refuse unsupported relocation: ${selected} in ${source}`, async () => {
		const { result, updated } = await analyze(source, selected);
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

for (const name of ["value", "not-valid", "return"]) {
	test(`[BDD:LCON-006] refuse invalid or captured name ${name}`, async () => {
		const source = "const value = 2; export function f() { return value * 3; }";
		const { result, updated } = await analyze(source, "value * 3", { name });
		expect(result.error).toBeDefined();
		expect(updated).toBe(source);
	});
}

for (const settings of [
	{ start: -1 },
	{ start: 0, end: 0 },
	{ start: 1.5 },
	{ end: 99_999 },
]) {
	test(`[BDD:LCON-006] refuse invalid numeric selection ${JSON.stringify(settings)}`, async () => {
		const source = "export function f() { return 2 * 3; }";
		const { result } = await analyze(source, "2 * 3", settings);
		expect(result.error?.code).toBe("InvalidPosition");
		expect(result.changes).toEqual([]);
	});
}
