import { expect, spyOn, test } from "bun:test";
import ts from "typescript";
import { planLexicalRename, type RenameRefusalCode } from "./lexical-rename.ts";
import { applyTextChanges } from "./text-changes.ts";

const MARKER = "/*target*/";
const OPTIONS: ts.CompilerOptions = {
	target: ts.ScriptTarget.ESNext,
	module: ts.ModuleKind.ESNext,
	jsx: ts.JsxEmit.Preserve,
	allowJs: true,
	checkJs: true,
	strict: true,
};

test("[BDD:REN-004] overlapping compiler locations refuse the whole plan", async () => {
	const sourceFile = await import("./source-file.ts");
	const createScope = sourceFile.createFileScopeLanguageService;
	const scopeSpy = spyOn(
		sourceFile,
		"createFileScopeLanguageService"
	).mockImplementation((...args) => {
		const scope = createScope(...args);
		const findLocations = scope.service.findRenameLocations.bind(scope.service);
		scope.service.findRenameLocations = (file, position, strings, comments) => {
			const locations = findLocations(file, position, strings, comments, {
				providePrefixAndSuffixTextForRename: true,
			});
			return locations?.flatMap((location) => [location, location]);
		};
		return scope;
	});
	try {
		const { result } = plan(
			"export {}; const /*target*/count = 1; const value = count;"
		);
		expect(result.error?.code).toBe("OverlappingEdits");
		expect(result.changes).toEqual([]);
	} finally {
		scopeSpy.mockRestore();
	}
});

function plan(
	source: string,
	oldName = "count",
	newName = "amount",
	extension = "ts"
) {
	const position = source.indexOf(MARKER);
	const content = source.replace(MARKER, "");
	return {
		content,
		result: planLexicalRename(
			`/virtual/input.${extension}`,
			content,
			position,
			oldName,
			newName,
			OPTIONS
		),
	};
}

const successes = [
	{
		name: "const assertions retain syntax while their value binding changes",
		source:
			"export {}; const /*target*/count = { value: 1 } as const; const output = count.value;",
		expected:
			"export {}; const amount = { value: 1 } as const; const output = amount.value;",
	},
	{
		name: "documented TypeScript parameter keeps JSDoc byte-identical",
		source:
			"/** @param count Retain count documentation. */ export function total(/*target*/count: number) { return count; }",
		expected:
			"/** @param count Retain count documentation. */ export function total(amount: number) { return amount; }",
	},
	{
		name: "var inside a class static block in a script",
		source: "class Example { static { var /*target*/count = 1; count; } }",
		expected: "class Example { static { var amount = 1; amount; } }",
	},
	{
		name: "catch binding in a script",
		source: "try { throw 1; } catch (/*target*/count) { count; }",
		expected: "try { throw 1; } catch (amount) { amount; }",
	},
	{
		name: "block binding in a script",
		source: "{ let /*target*/count = 1; count; }",
		expected: "{ let amount = 1; amount; }",
	},
	{
		name: "for-of binding in a script",
		source: "for (const /*target*/count of [1]) { count; }",
		expected: "for (const amount of [1]) { amount; }",
	},
	{
		name: "named class expression",
		source:
			"export const Example = class /*target*/count { clone(): count { return new count(); } };",
		expected:
			"export const Example = class amount { clone(): amount { return new amount(); } };",
	},
	{
		name: "computed keys remain lexical references",
		source:
			"export {}; const /*target*/count = 'value'; const obj = { [count]: 1 }; const { [count]: value } = obj;",
		expected:
			"export {}; const amount = 'value'; const obj = { [amount]: 1 }; const { [amount]: value } = obj;",
	},
	{
		name: "indirect eval cannot observe local names",
		source:
			"export function total(/*target*/count: number) { (0, eval)('anything'); eval?.('anything'); return count; }",
		expected:
			"export function total(amount: number) { (0, eval)('anything'); eval?.('anything'); return amount; }",
	},
	{
		name: "parameter references and shadowing",
		source:
			"export function total(/*target*/count: number) { return count; } function other(count: number) { return count; }",
		expected:
			"export function total(amount: number) { return amount; } function other(count: number) { return count; }",
	},
	{
		name: "object shorthand preserves its key",
		source:
			"export {}; const /*target*/count = 1; const value = { count }; value.count;",
		expected:
			"export {}; const amount = 1; const value = { count: amount }; value.count;",
	},
	{
		name: "destructured parameter and default preserve their key",
		source:
			"export function total({ /*target*/count = 1 }: { count?: number }) { return { count }; }",
		expected:
			"export function total({ count: amount = 1 }: { count?: number }) { return { count: amount }; }",
	},
	{
		name: "destructuring assignment preserves its key",
		source: "export {}; let /*target*/count = 0; ({ count } = { count: 2 });",
		expected: "export {}; let amount = 0; ({ count: amount } = { count: 2 });",
	},
	{
		name: "array binding",
		source: "export {}; const [/*target*/count] = [1]; const value = count;",
		expected: "export {}; const [amount] = [1]; const value = amount;",
	},
	{
		name: "recursive function",
		source:
			"export {}; function /*target*/count(n: number): number { return n ? count(n - 1) : 0; } count(2);",
		expected:
			"export {}; function amount(n: number): number { return n ? amount(n - 1) : 0; } amount(2);",
	},
	{
		name: "named function expression",
		source:
			"export const total = function /*target*/count(n: number): number { return n ? count(n - 1) : 0; };",
		expected:
			"export const total = function amount(n: number): number { return n ? amount(n - 1) : 0; };",
	},
	{
		name: "class references in value and type positions",
		source:
			"export {}; class /*target*/count {} const value: count = new count();",
		expected: "export {}; class amount {} const value: amount = new amount();",
	},
	{
		name: "type alias can share an unrelated value name",
		source:
			"export {}; type /*target*/count = number; const amount = 1; const value: count = amount;",
		expected:
			"export {}; type amount = number; const amount = 1; const value: amount = amount;",
	},
	{
		name: "interface",
		source:
			"export {}; interface /*target*/count { value: number } const value: count = { value: 1 };",
		expected:
			"export {}; interface amount { value: number } const value: amount = { value: 1 };",
	},
	{
		name: "generic parameter",
		source:
			"export function total</*target*/count>(value: count): count { return value; }",
		expected:
			"export function total<amount>(value: amount): amount { return value; }",
	},
	{
		name: "nested binding in a script",
		source: "function total(/*target*/count: number) { return count; }",
		expected: "function total(amount: number) { return amount; }",
	},
	{
		name: "comments strings labels and property names",
		source:
			"export {}; const /*target*/count = 1; count: for (;;) { const value = { count: count, text: 'count' }; /* count */ break count; }",
		expected:
			"export {}; const amount = 1; count: for (;;) { const value = { count: amount, text: 'count' }; /* count */ break count; }",
	},
	{
		name: "indirect parameter call is an ordinary call",
		source:
			"function total(execute: (x: number) => number, /*target*/count: number) { return execute(count); }",
		expected:
			"function total(execute: (x: number) => number, amount: number) { return execute(amount); }",
	},
];

for (const fixture of successes) {
	test(`[BDD:REN-002][BDD:REN-003] lexical rename: ${fixture.name}`, () => {
		const { content, result } = plan(fixture.source);
		expect(result.error).toBeUndefined();
		expect(applyTextChanges(content, result.changes)).toBe(fixture.expected);
	});
}

const refusals: {
	name: string;
	source: string;
	code: RenameRefusalCode;
	newName?: string;
}[] = [
	{
		name: "target reference captured by a parameter",
		source:
			"export {}; const /*target*/count = 1; function f(amount: number) { return count + amount; }",
		code: "NameConflict",
	},
	{
		name: "unrelated reference captured by the new binding",
		source:
			"export {}; const amount = 2; function f() { const /*target*/count = 1; return count + amount; }",
		code: "NameConflict",
	},
	{
		name: "unresolved reference becomes captured",
		source: "export {}; const /*target*/count = 1; amount;",
		code: "NameConflict",
	},
	{
		name: "duplicate declaration",
		source: "export {}; const /*target*/count = 1; const amount = 2;",
		code: "NameConflict",
	},
	{
		name: "new interface/class merge",
		source: "export {}; interface /*target*/count {} class amount {}",
		code: "NameConflict",
	},
	{
		name: "exported declaration",
		source: "export const /*target*/count = 1;",
		code: "UnsupportedTarget",
	},
	{
		name: "local export list",
		source: "const /*target*/count = 1; export { count as total };",
		code: "UnsupportedTarget",
	},
	{
		name: "default export assignment",
		source: "const /*target*/count = 1; export default count;",
		code: "UnsupportedTarget",
	},
	{
		name: "import binding",
		source: "import { /*target*/count } from './other'; count();",
		code: "UnsupportedTarget",
	},
	{
		name: "member name",
		source: "export {}; class A { /*target*/count = 1; }",
		code: "UnsupportedTarget",
	},
	{
		name: "parameter property",
		source:
			"export {}; class A { constructor(public /*target*/count: number) {} }",
		code: "UnsupportedTarget",
	},
	{
		name: "ambient declaration",
		source: "export {}; declare const /*target*/count: number;",
		code: "UnsupportedTarget",
	},
	{
		name: "namespace binding",
		source: "export {}; namespace A { const /*target*/count = 1; }",
		code: "UnsupportedTarget",
	},
	{
		name: "enum",
		source: "export {}; enum /*target*/count { A }",
		code: "UnsupportedTarget",
	},
	{
		name: "overloads",
		source:
			"export {}; function /*target*/count(x: string): string; function count(x: string) { return x; }",
		code: "AmbiguousTarget",
	},
	{
		name: "merged interfaces",
		source: "export {}; interface /*target*/count {} interface count {}",
		code: "AmbiguousTarget",
	},
	{
		name: "global script variable",
		source: "const /*target*/count = 1;",
		code: "UnsupportedTarget",
	},
	{
		name: "global var inside a script block",
		source: "{ var /*target*/count = 1; }",
		code: "UnsupportedTarget",
	},
	{
		name: "direct eval",
		source:
			"export {}; function f(/*target*/count: number) { return (eval)('count'); }",
		code: "UnsupportedTarget",
	},
	{
		name: "with",
		source: "function f(/*target*/count: number) { with ({}) { count; } }",
		code: "UnsupportedTarget",
	},
	{
		name: "unresolved identifier",
		source: "export {}; /*target*/count;",
		code: "UnresolvedTarget",
	},
	{
		name: "invalid identifier",
		source: "export {}; const /*target*/count = 1;",
		newName: "two names",
		code: "InvalidName",
	},
	{
		name: "reserved identifier",
		source: "export {}; const /*target*/count = 1;",
		newName: "class",
		code: "InvalidName",
	},
];

for (const fixture of refusals) {
	test(`[BDD:REN-004] refuses ${fixture.name}`, () => {
		const { result } = plan(
			fixture.source,
			"count",
			fixture.newName ?? "amount"
		);
		expect(result.error?.code).toBe(fixture.code);
		expect(result.changes).toEqual([]);
	});
}

test("[BDD:REN-006] unchanged valid name produces no edits", () => {
	const { result } = plan(
		"export {}; const /*target*/count = 1; count;",
		"count",
		"count"
	);
	expect(result).toEqual({ changes: [] });
});

test("UTF-16 offsets can select the middle of an identifier after a surrogate pair", () => {
	const source = "export {}; const emoji = '😀'; const count = 1; count;";
	const result = planLexicalRename(
		"/virtual/input.ts",
		source,
		source.lastIndexOf("count") + 2,
		"count",
		"amount",
		OPTIONS
	);
	expect(result.error).toBeUndefined();
	expect(applyTextChanges(source, result.changes)).toBe(
		source.replaceAll("count", "amount")
	);
});

test("invalid offsets and mismatched old names refuse", () => {
	const source = "export {}; const count = 1;";
	for (const position of [
		-1,
		1.5,
		Number.NaN,
		source.length,
		source.indexOf("count") + "count".length,
	]) {
		expect(
			planLexicalRename(
				"/virtual/input.ts",
				source,
				position,
				"count",
				"amount",
				OPTIONS
			).error?.code
		).toBe("InvalidPosition");
	}
	expect(
		planLexicalRename(
			"/virtual/input.ts",
			source,
			source.indexOf("count"),
			"other",
			"amount",
			OPTIONS
		).error?.code
	).toBe("NameMismatch");
});

for (const extension of ["js", "jsx", "tsx", "mts", "cts", "mjs", "cjs"]) {
	test(`renames configured ${extension} lexical bindings`, () => {
		const source =
			"export function total(/*target*/count) { return { count }; }";
		const { content, result } = plan(source, "count", "amount", extension);
		expect(result.error).toBeUndefined();
		expect(applyTextChanges(content, result.changes)).toBe(
			"export function total(amount) { return { count: amount }; }"
		);
	});
}

test("JSX captures preserve attributes, tag names and shorthand property keys", () => {
	const { content, result } = plan(
		"export function View(/*target*/count: number) { return <section count={count} {...{ count }} />; }",
		"count",
		"amount",
		"tsx"
	);
	expect(result.error).toBeUndefined();
	expect(applyTextChanges(content, result.changes)).toBe(
		"export function View(amount: number) { return <section count={amount} {...{ count: amount }} />; }"
	);
});

test("a component rename cannot turn resolved JSX references into intrinsic elements", () => {
	const { result } = plan(
		"export {}; function /*target*/Count() { return <div />; } const view = <Count />;",
		"Count",
		"amount",
		"tsx"
	);
	expect(result.error?.code).toBe("NameConflict");
});

test("position inside a shorthand reference selects its value binding", () => {
	const { content, result } = plan(
		"export {}; const count = 1; const value = { /*target*/count }; value.count;"
	);
	expect(result.error).toBeUndefined();
	expect(applyTextChanges(content, result.changes)).toBe(
		"export {}; const amount = 1; const value = { count: amount }; value.count;"
	);
});

test("exported default declaration and explicit property keys are refused", () => {
	expect(
		plan("export default function /*target*/count() {}").result.error?.code
	).toBe("UnsupportedTarget");
	expect(
		plan(
			"export {}; const count = 1; const value = { /*target*/count: count };"
		).result.error?.code
	).toBe("UnsupportedTarget");
});

test("[BDD:REN-004] refuses script block functions with Annex B runtime bindings", () => {
	const { result } = plan(
		"function wrapper() { if (true) { function /*target*/count() { return 1; } } return count(); }"
	);
	expect(result.error?.code).toBe("UnsupportedTarget");
	expect(result.changes).toEqual([]);
});

for (const declaration of [
	"var count = 2;",
	"if (true) { var { value: count } = { value: 2 }; }",
	"for (var count of [2]) {}",
]) {
	test(`[BDD:REN-004] refuses catch var aliasing: ${declaration}`, () => {
		const { result } = plan(
			`export function run() { var count = 0; try { throw 1; } catch (/*target*/count) { ${declaration} } return count; }`
		);
		expect(result.error?.code).toBe("UnsupportedTarget");
		expect(result.changes).toEqual([]);
	});
}

test("[BDD:REN-004] refuses an outer script binding affected by a block function", () => {
	const { result } = plan(
		"function run() { var /*target*/count = 0; if (true) { function count() {} } return typeof count; }"
	);
	expect(result.error?.code).toBe("UnsupportedTarget");
	expect(result.changes).toEqual([]);
});

for (const source of [
	"function total(eval: (text: string) => unknown, /*target*/count: number) { return eval('count'); }",
	"function total(/*target*/count: number) { const eval = globalThis.eval; return eval('count'); }",
]) {
	test("[BDD:REN-004] refuses locally bound eval that may be the native evaluator", () => {
		const { result } = plan(source);
		expect(result.error?.code).toBe("UnsupportedTarget");
		expect(result.changes).toEqual([]);
	});
}

test("[BDD:REN-004] cannot introduce direct eval by renaming its callable binding", () => {
	const { result } = plan(
		"function total(/*target*/execute: (text: string) => unknown, count: number) { return execute('count'); }",
		"execute",
		"eval"
	);
	expect(result.error?.code).toBe("NameConflict");
	expect(result.changes).toEqual([]);
});

test("[BDD:REN-004] refuses JavaScript parameters whose JSDoc types need renaming", () => {
	const { result } = plan(
		"/** @param {number} count */ export function total(/*target*/count) { return count; }",
		"count",
		"amount",
		"js"
	);
	expect(result.error?.code).toBe("UnsupportedTarget");
	expect(result.changes).toEqual([]);
});

for (const nested of [
	"const read = () => { var count = 2; return count; };",
	"class Example { static { var count = 2; void count; } }",
]) {
	test("catch bindings ignore var declarations in independent runtime scopes", () => {
		const { content, result } = plan(
			`export function run() { try { throw 1; } catch (/*target*/count) { ${nested} return count; } }`
		);
		expect(result.error).toBeUndefined();
		expect(applyTextChanges(content, result.changes)).toBe(
			content
				.replace("catch (count)", "catch (amount)")
				.replace("return count; } }", "return amount; } }")
		);
	});
}
