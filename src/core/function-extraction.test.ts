import { expect, test } from "bun:test";
import ts from "typescript";
import { makeProject } from "../commands/__test-helpers.ts";
import { planFunctionExtraction } from "./function-extraction.ts";
import { loadProject } from "./project.ts";
import { applyTextChanges } from "./text-changes.ts";

function selection(marked: string) {
	const start = marked.indexOf("/*start*/");
	const withoutStart = marked.replace("/*start*/", "");
	const end = withoutStart.indexOf("/*end*/");
	return { content: withoutStart.replace("/*end*/", ""), start, end };
}

async function plan(marked: string, name = "extracted") {
	const selected = selection(marked);
	const fixture = await makeProject({
		name: "function-extraction-analysis",
		files: { "source.ts": selected.content },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const result = planFunctionExtraction(
		fixture.path("source.ts"),
		selected.content,
		selected.start,
		selected.end,
		name,
		project.compilerOptions,
		project.rootDir
	);
	return { ...selected, fixture, result };
}

async function evaluate(content: string): Promise<unknown> {
	const javascript = ts.transpile(content, {
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
	});
	const module: { run: () => unknown } = await import(
		`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`
	);
	return module.run();
}

test("[BDD:EFUN-001,EFUN-003,EFUN-004] a no-output helper preserves typed inputs and side-effect order", async () => {
	const { content, result } = await plan(`
export function run() {
  const events: number[] = [];
  const value = 4;
  /*start*/events.push(value);
  events.push(value * 2);/*end*/
  return events;
}
`);
	expect(result.error).toBeUndefined();
	expect(result.selection?.parameters).toEqual([
		{ name: "events", type: "number[]" },
		{ name: "value", type: "4" },
	]);
	expect(result.selection?.output).toBeUndefined();
	const updated = applyTextChanges(content, result.changes);
	expect(updated).toContain("extracted(events, value)");
	expect(await evaluate(updated)).toEqual(await evaluate(content));
});

for (const declarationKind of ["const", "let"] as const) {
	test(`[BDD:EFUN-002,EFUN-003] return one ${declarationKind} binding without changing its kind`, async () => {
		const { content, result } = await plan(`
export function calculate(price: number, quantity: number, fee: number) {
  /*start*/const subtotal = price * quantity;
  ${declarationKind} total = subtotal + fee;/*end*/
  return total;
}
export function run() { return calculate(4, 3, 2); }
`);
		expect(result.error).toBeUndefined();
		expect(result.selection?.output?.name).toBe("total");
		const updated = applyTextChanges(content, result.changes);
		expect(updated).toContain(`${declarationKind} total = extracted(`);
		expect(updated).toContain("return total;");
		expect(await evaluate(updated)).toBe(14);
		expect(await evaluate(updated)).toEqual(await evaluate(content));
	});
}

test("[BDD:EFUN-003,EFUN-004] representable generic types and a shadowed nested binding retain identity", async () => {
	const { content, result } = await plan(`
export function choose<T extends { value: number }>(value: T) {
  const total = 100;
  {
    /*start*/const total = value.value + 2;/*end*/
    return { total, value };
  }
}
export function run() { return choose({ value: 5, label: "kept" }); }
`);
	expect(result.error).toBeUndefined();
	const updated = applyTextChanges(content, result.changes);
	expect(updated).toContain("function extracted<T extends");
	expect(updated).toContain("value: T");
	expect(await evaluate(updated)).toEqual(await evaluate(content));
});

test("[BDD:EFUN-004] module bindings remain live across calls inside the selection", async () => {
	const { content, result } = await plan(`
let count = 0;
function advance() { count++; }
export function run() {
  count = 0;
  /*start*/advance();
  const next = count;/*end*/
  return next;
}
`);
	expect(result.error).toBeUndefined();
	expect(result.selection?.parameters).toEqual([]);
	const updated = applyTextChanges(content, result.changes);
	expect(await evaluate(updated)).toBe(1);
	expect(await evaluate(content)).toBe(1);
});

test("[BDD:EFUN-003,EFUN-004] literal inputs and a const output keep their narrow types", async () => {
	const { content, result } = await plan(`
function literal(value: 4): 4 { return value; }
export function run() {
  const value = 4;
  /*start*/const output = literal(value);/*end*/
  const proof: 4 = output;
  return proof;
}
`);
	expect(result.error).toBeUndefined();
	expect(result.selection?.parameters).toEqual([{ name: "value", type: "4" }]);
	expect(result.selection?.output?.type).toBe("4");
	expect(await evaluate(applyTextChanges(content, result.changes))).toBe(4);
});

test("[BDD:EFUN-004,EFUN-007] comments, non-ASCII offsets and unrelated source remain intact", async () => {
	const { content, result } = await plan(`
// 😀 is two UTF-16 code units.
export function run() {
  const value = 3;
  /*start*/const next = value + 2; // preserve this explanation
  const total = next * 2;/*end*/
  return total;
}
// Unrelated tail stays byte-for-byte.
`);
	expect(result.error).toBeUndefined();
	const updated = applyTextChanges(content, result.changes);
	expect(updated).toContain("// preserve this explanation");
	expect(updated).toContain("// 😀 is two UTF-16 code units.");
	expect(updated).toContain("// Unrelated tail stays byte-for-byte.");
	expect(await evaluate(updated)).toEqual(await evaluate(content));
});

const refusedSelections = [
	[
		"multiple outputs",
		"/*start*/const left = 1; const right = 2;/*end*/ return left + right;",
	],
	[
		"outer assignment",
		"let value = 1; /*start*/value = 2;/*end*/ return value;",
	],
	["outer increment", "let value = 1; /*start*/value++;/*end*/ return value;"],
	[
		"destructuring outer assignment",
		"let value = 1; /*start*/({ value } = { value: 2 });/*end*/ return value;",
	],
	[
		"reassigned input",
		"let value = 1; /*start*/const next = value + 1;/*end*/ value++; return next;",
	],
	[
		"earlier capture of a selected binding",
		"const read = () => value; /*start*/const value = 2;/*end*/ return read();",
	],
	[
		"local closure input",
		"const value = 2; const read = () => value; /*start*/const next = read();/*end*/ return next;",
	],
	["nested closure", "/*start*/const read = () => 2;/*end*/ return read();"],
	["var declaration", "/*start*/var value = 2;/*end*/ return value;"],
	["return", "/*start*/return 2;/*end*/"],
	["conditional", "/*start*/if (true) { return 2; }/*end*/ return 1;"],
	["directive", '/*start*/"use strict";/*end*/ return 1;'],
	["this", "/*start*/const value = this;/*end*/ return value;"],
	[
		"arguments",
		"/*start*/const value = arguments.length;/*end*/ return value;",
	],
	["direct eval", '/*start*/const value = eval("2");/*end*/ return value;'],
	[
		"unresolved input",
		"/*start*/const value = missingValue + 1;/*end*/ return value;",
	],
	["partial statement", "const value = /*start*/2 + 3/*end*/; return value;"],
	["empty selection", "/*start*//*end*/return 2;"],
] as const;

for (const [reason, body] of refusedSelections) {
	test(`[BDD:EFUN-005,EFUN-006] refuse ${reason} without a partial edit`, async () => {
		const { content, fixture, result } = await plan(
			`export function run() { ${body} }\n`
		);
		expect(result.error).toBeDefined();
		expect(result.error?.message.length).toBeGreaterThan(0);
		expect(result.changes).toEqual([]);
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(content);
	});
}

for (const [name, content] of [
	[
		"not-valid",
		"export function run() { /*start*/const value = 1;/*end*/ return value; }",
	],
	[
		"value",
		"export function run() { /*start*/const value = 1;/*end*/ return value; }",
	],
	[
		"run",
		"export function run() { /*start*/const value = 1;/*end*/ return value; }",
	],
	[
		"extracted",
		"export function run(extracted: number) { /*start*/const value = 1;/*end*/ return value; }",
	],
] as const) {
	test(`[BDD:EFUN-005] refuse helper name ${name} when it is invalid or captures an existing binding`, async () => {
		const { result } = await plan(content, name);
		expect(result.error?.code).toMatch(/InvalidName|NameConflict/u);
		expect(result.changes).toEqual([]);
	});
}

for (const marked of [
	"export async function run() { /*start*/const value = await Promise.resolve(2);/*end*/ return value; }",
	"export function* run() { /*start*/const value = yield 2;/*end*/ return value; }",
	"export class Value extends Object { run() { /*start*/const value = super.toString();/*end*/ return value; } }",
	"export const value = 2; /*start*/const next = value + 1;/*end*/",
] as const) {
	test(`[BDD:EFUN-005,EFUN-006] refuse unsupported execution context: ${marked.slice(0, 36)}`, async () => {
		const { result } = await plan(marked);
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
	});
}
