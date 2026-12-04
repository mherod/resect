import { expect, test } from "bun:test";
import { makeProject } from "../commands/__test-helpers.ts";
import { planIntroduceParameter } from "../commands/introduce-parameter-plan.ts";
import { selectParameterIntroduction } from "./parameter-introduction.ts";
import { loadProject } from "./project.ts";
import { applyTextChanges } from "./text-changes.ts";

async function introduction(
	source: string,
	selection: string,
	files: Record<string, string> = {},
	name = "parameter"
) {
	const fixture = await makeProject({
		name: "parameter-introduction",
		outsideRepo: true,
		tsconfig: "bundler",
		files: { "source.ts": source, ...files },
	});
	const start = source.indexOf(selection);
	const project = loadProject(fixture.path("tsconfig.json"));
	const plan = await planIntroduceParameter(
		fixture.path("source.ts"),
		name,
		start,
		start + selection.length,
		project
	);
	const texts = new Map<string, string>();
	for (const [file, content] of Object.entries({
		"source.ts": source,
		...files,
	})) {
		const edit = plan.result.edits.find(
			(entry) => entry.file === fixture.path(file)
		);
		texts.set(file, edit ? applyTextChanges(content, [edit]) : content);
	}
	return { fixture, project, plan, texts, start };
}

test("[BDD:IPAR-001,IPAR-003,IPAR-004] one literal becomes a typed parameter through named aliases", async () => {
	const source =
		"// 😀 selection uses UTF-16.\nexport function target(price: number) { return price * 0.9 + 0.9; }\n";
	const { plan, texts, fixture } = await introduction(
		source,
		"0.9",
		{
			"barrel.ts": "export { target as discount } from './source';\n",
			"consumer.ts":
				"import { discount as run } from './barrel'; export const total = run(10);\n",
		},
		"rate"
	);
	expect(plan.result.success).toBe(true);
	expect(plan.result.introducedParameter).toMatchObject({
		name: "rate",
		type: "number",
		value: "0.9",
	});
	expect(plan.result.callCount).toBe(1);
	expect(texts.get("source.ts")).toContain(
		"target(price: number, rate: number)"
	);
	expect(texts.get("source.ts")).toContain("price * rate + 0.9");
	expect(texts.get("consumer.ts")).toContain("run(10, 0.9)");
	expect(texts.get("barrel.ts")).toBe(
		"export { target as discount } from './source';\n"
	);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
});

for (const [selected, value, type] of [
	["2 * (3 + 4)", "14", "number"],
	["'a' + 'b'", '"ab"', "string"],
	["`plain`", '"plain"', "string"],
	["!false", "true", "boolean"],
	["true && false", "false", "boolean"],
	["false || 3", "3", "number"],
	["null", "null", "null"],
	["-0", "-0", "number"],
	["-12n", "-12n", "bigint"],
	["1_000", "1000", "number"],
	["0xff", "255", "number"],
	[".5", "0.5", "number"],
	["1e3", "1000", "number"],
	["'/* not a comment */'", '"/* not a comment */"', "string"],
] as const) {
	test(`[BDD:IPAR-002] evaluate the closed constant ${selected}`, async () => {
		const { plan, texts } = await introduction(
			`export function target() { return ${selected}; } target();`,
			selected
		);
		expect(plan.result.success).toBe(true);
		expect(plan.result.introducedParameter).toMatchObject({ value, type });
		expect(texts.get("source.ts")).toContain(`parameter: ${type}`);
		expect(texts.get("source.ts")).toContain(`target( ${value})`);
		expect(texts.get("source.ts")).toContain("return parameter;");
	});
}

for (const [selected, comment, newline] of [
	[
		"2 /* retain this explanation */ * 3",
		"/* retain this explanation */",
		"\n",
	],
	[
		"(2 // retain this explanation\r\n * 3)",
		"// retain this explanation",
		"\r\n",
	],
] as const) {
	test("[BDD:IPAR-002,IPAR-004] retain expression comments without changing return semantics", async () => {
		const source = `export function target() {${newline}  return ${selected};${newline}}${newline}export const result = target();${newline}`;
		const { plan, texts, fixture } = await introduction(source, selected);
		expect(plan.result.success).toBe(true);
		const changed = texts.get("source.ts");
		expect(changed).toContain(comment);
		expect(changed).toContain(`return (${comment}${newline}`);
		expect(changed?.split(comment)).toHaveLength(2);
		if (!changed) {
			throw new Error("Expected the transformed source.");
		}
		await Bun.write(fixture.path("source.ts"), changed);
		const executed = await import(fixture.path("source.ts"));
		expect(executed.result).toBe(6);
	});
}

test("[BDD:IPAR-003] selected recursive argument retains its original AST identity", async () => {
	const source =
		"export function target(n: number): number { return n ? target(0) : 1; } target(2);";
	const { plan, texts } = await introduction(source, "0", {}, "base");
	expect(plan.result.success).toBe(true);
	expect(plan.result.callCount).toBe(2);
	expect(texts.get("source.ts")).toContain("target(base, 0)");
	expect(texts.get("source.ts")).toContain("target(2, 0)");
});

test("[BDD:IPAR-003,IPAR-004] select the nearest nested named function and retain existing argument effects", async () => {
	const source =
		"export function outer() { function target(value: number) { return value + 7; } function effect() { return 2; } return target(effect()); }";
	const { plan, texts } = await introduction(source, "7");
	expect(plan.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain("function outer()");
	expect(texts.get("source.ts")).toContain("target(effect(), 7)");
	expect(texts.get("source.ts")).toContain("value + parameter");
});

test("[BDD:IPAR-003] an uncalled private function can gain a parameter", async () => {
	const { plan } = await introduction(
		"export {}; function target() { return 2; }",
		"2"
	);
	expect(plan.result.success).toBe(true);
	expect(plan.result.callCount).toBe(0);
	expect(plan.result.edits).toHaveLength(1);
});

for (const [label, source, selection, name] of [
	[
		"capturing a nested local",
		"export function target() { { const rate = 3; return 2 + rate; } } target();",
		"2",
		"rate",
	],
	[
		"capturing a module read",
		"const rate = 3; export function target() { return 2 + rate; } target();",
		"2",
		"rate",
	],
	[
		"existing parameter",
		"export function target(rate: number) { return 2 + rate; } target(1);",
		"2",
		"rate",
	],
	[
		"effectful call",
		"function next(n: number) { return n; } export function target() { return next(2); } target();",
		"next(2)",
		"parameter",
	],
	[
		"local dependence",
		"export function target(n: number) { return n + 2; } target(1);",
		"n + 2",
		"parameter",
	],
	[
		"property read",
		"const state = { value: 2 }; export function target() { return state.value; } target();",
		"state.value",
		"parameter",
	],
	[
		"allocation",
		"export function target() { return [2]; } target();",
		"[2]",
		"parameter",
	],
	[
		"nonfinite result",
		"export function target() { return 1 / 0; } target();",
		"1 / 0",
		"parameter",
	],
	[
		"throwing bigint plus",
		"export function target() { return +1n; } target();",
		"+1n",
		"parameter",
	],
	[
		"unsupported bigint arithmetic",
		"export function target() { return 2n ** 100n; } target();",
		"2n ** 100n",
		"parameter",
	],
	[
		"escape",
		"export function target() { return 2; } export const escape = target;",
		"2",
		"parameter",
	],
	[
		"arrow body",
		"export function target() { return () => 2; } target();",
		"2",
		"parameter",
	],
	[
		"default initializer",
		"export function target(n = 2) { return n; } target();",
		"2",
		"parameter",
	],
	[
		"property key",
		"export function target() { return { 'label': 2 }; } target();",
		"'label'",
		"parameter",
	],
	[
		"directive",
		"export function target() { 'use strict'; return 2; } target();",
		"'use strict'",
		"parameter",
	],
	[
		"literal type role",
		"export function target() { const n: 2 = 2; return n; } target();",
		"2",
		"parameter",
	],
	[
		"enum initializer",
		"export function target() { enum Choice { Value = 2 } return Choice.Value; } target();",
		"2",
		"parameter",
	],
	[
		"class field initializer",
		"export function target() { class Choice { value = 2; } return new Choice().value; } target();",
		"2",
		"parameter",
	],
	[
		"tagged template syntax",
		"function tag(parts: TemplateStringsArray) { return parts[0]; } export function target() { return tag`closed`; } target();",
		"`closed`",
		"parameter",
	],
	[
		"contextual type conflict",
		"export function target(): 2 { return (2); } target();",
		"(2)",
		"parameter",
	],
	[
		"invalid name",
		"export function target() { return 2; } target();",
		"2",
		"not a name",
	],
] as const) {
	test(`[BDD:IPAR-005,IPAR-006,IPAR-007] refuse ${label} without writes`, async () => {
		const { plan, fixture } = await introduction(source, selection, {}, name);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors.length).toBeGreaterThan(0);
		expect(plan.result.edits).toEqual([]);
		expect(plan.writes).toEqual([]);
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	});
}

test("[BDD:IPAR-006] reject partial, empty and invalid ranges", async () => {
	const source = "export function target() { return 123; } target();";
	const { fixture, project, start } = await introduction(source, "123");
	for (const [from, to] of [
		[start, start],
		[start, start + 1],
		[-1, start],
		[start, source.length + 1],
		[Number.NaN, start],
	] as const) {
		const plan = await planIntroduceParameter(
			fixture.path("source.ts"),
			"value",
			from,
			to,
			project
		);
		expect(plan.result.success).toBe(false);
		expect(plan.writes).toEqual([]);
	}
});

test("[BDD:IPAR-007] compiler-rejected constant contexts cannot authorize a transformation", async () => {
	const { plan } = await introduction(
		"export function target() { return null ?? 3; } target();",
		"null ?? 3"
	);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toContain(
		"must typecheck before a signature change"
	);
	expect(plan.writes).toEqual([]);
});

test("[BDD:IPAR-002,IPAR-006] constant interpretation enforces depth, node and selection budgets", () => {
	let manyNodes = "1";
	for (let level = 0; level < 8; level++) {
		manyNodes = `(${manyNodes} + ${manyNodes})`;
	}
	for (const selected of [
		`${"(".repeat(65)}1${")".repeat(65)}`,
		manyNodes,
		`'${"a".repeat(65_535)}'`,
	]) {
		const source = `export function target() { return ${selected}; }`;
		const start = source.indexOf(selected);
		expect(() =>
			selectParameterIntroduction(
				"source.ts",
				source,
				"value",
				start,
				start + selected.length
			)
		).toThrow(/complexity limit|65,536/u);
	}
});
