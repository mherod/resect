import { expect, test } from "bun:test";
import { loadProjectDirect } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { makeProject } from "./__test-helpers.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";

async function prepare(
	files: Record<string, string>,
	target = "nested/target.ts",
	preserveSourceExport = false
) {
	const fixture = await makeProject({
		name: "declaration-move-plan",
		outsideRepo: true,
		tsconfig: "bundler",
		files,
	});
	const source = files["source.ts"] ?? "";
	const plan = await planMoveDeclaration(
		fixture.path("source.ts"),
		fixture.path(target),
		source.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json")),
		undefined,
		undefined,
		preserveSourceExport
	);
	const after = (name: string) =>
		applyStructuredEdits(
			files[name] ?? "",
			plan.result.edits.filter((edit) => edit.file === fixture.path(name))
		);
	return { fixture, plan, after };
}

test("ordered preview moves a declaration out of an earlier virtual destination", async () => {
	const source = "export type selected = string;";
	const { fixture, plan } = await prepare({ "source.ts": source });
	expect(plan.result.success).toBe(true);
	const overlay = new Map(
		plan.result.edits.map(({ file }) => [
			file,
			applyStructuredEdits(
				file === fixture.path("source.ts") ? source : "",
				plan.result.edits.filter((edit) => edit.file === file)
			),
		])
	);
	const firstTarget = fixture.path("nested/target.ts");
	const finalTarget = fixture.path("final.ts");
	const next = await planMoveDeclaration(
		firstTarget,
		finalTarget,
		overlay.get(firstTarget)?.indexOf("selected") ?? -1,
		loadProjectDirect(fixture.path("tsconfig.json")),
		undefined,
		overlay
	);
	expect(next.result.errors).toEqual([]);
	expect(next.result.edits.some(({ file }) => file === finalTarget)).toBe(true);
	expect(await Bun.file(firstTarget).exists()).toBe(false);
	expect(await Bun.file(finalTarget).exists()).toBe(false);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
});

test("opt-in compatibility aliases preserve a transitive wildcard barrel", async () => {
	const files = {
		"source.ts": "export function selected() { return 1; }",
		"barrel.ts": 'export * from "./source";',
		"public.ts": 'export * from "./barrel";',
		"consumer.ts":
			'import { selected } from "./public"; export function consume() { return selected(); }',
	};
	const { fixture, plan, after } = await prepare(files, "target.ts", true);
	expect(plan.result.errors).toEqual([]);
	expect(after("source.ts")).toContain('export { selected } from "./target";');
	expect(after("target.ts")).toContain("export function selected()");
	expect(after("barrel.ts")).toBe(files["barrel.ts"]);
	expect(after("public.ts")).toBe(files["public.ts"]);
	expect(after("consumer.ts")).toBe(files["consumer.ts"]);
	expect(plan.result.compatibilityExports).toEqual([
		{
			name: "selected",
			source: fixture.path("source.ts"),
			target: fixture.path("target.ts"),
			wildcardBarrels: [fixture.path("barrel.ts"), fixture.path("public.ts")],
		},
	]);
});

test("compatibility fails closed when a wildcard barrel has competing bindings", async () => {
	const { fixture, plan } = await prepare(
		{
			"source.ts": "export function selected() { return 1; }",
			"other.ts": "export function selected() { return 2; }",
			"barrel.ts": 'export * from "./source"; export * from "./other";',
		},
		"target.ts",
		true
	);
	expect(plan.result.errors).toEqual([
		expect.objectContaining({
			file: fixture.path("barrel.ts"),
			message: expect.stringContaining('export "selected"'),
		}),
	]);
	expect(plan.result.edits).toEqual([]);
});

test("compatibility refuses a wildcard whose other export source is unresolved", async () => {
	const { fixture, plan } = await prepare(
		{
			"source.ts": "export function selected() { return 1; }",
			"barrel.ts":
				'export * from "./source"; export * from "missing-external";',
		},
		"target.ts",
		true
	);
	expect(plan.result.errors).toEqual([
		expect.objectContaining({
			file: fixture.path("barrel.ts"),
			message: expect.stringContaining('export "selected"'),
		}),
	]);
	expect(plan.result.edits).toEqual([]);
});

test("[BDD:MDEC-001,MDEC-003,MDEC-004,MDEC-005,MDEC-011] previews one generic declaration, dependencies, source references and explicit consumers", async () => {
	const files = {
		"source.ts":
			'import { helper as work } from "./dep";\n/** Keep this documentation. */\nexport function selected<T>(value: T): T { work(); return value ? selected(value) : value; }\nexport function remaining() { return selected(1); }\n',
		"dep.ts": "export function helper() {}\n",
		"consumer.ts":
			'import { selected as local, remaining } from "./source"; export function use() { return [local(1), remaining()]; }',
		"bridge.ts":
			'export { selected as publicName, remaining } from "./source";',
		"downstream.ts":
			'import { publicName } from "./bridge"; export const use = () => publicName(2);',
	};
	const { fixture, plan, after } = await prepare(files);
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(plan.result.createdDestination).toBe(true);
	expect(after("nested/target.ts")).toContain(
		'import { helper as work } from "../dep";'
	);
	expect(after("nested/target.ts")).toContain(
		"/** Keep this documentation. */\nexport function selected<T>"
	);
	expect(after("source.ts")).toContain(
		'import { selected } from "./nested/target";'
	);
	expect(after("source.ts")).not.toContain("helper");
	expect(after("source.ts")).not.toContain("Keep this documentation");
	expect(after("consumer.ts")).toContain("selected as local");
	expect(after("consumer.ts")).toContain('from "./nested/target"');
	expect(after("consumer.ts")).toContain('remaining } from "./source"');
	expect(after("bridge.ts")).toContain("selected as publicName");
	expect(after("downstream.ts")).toBe(files["downstream.ts"]);
	expect(await Bun.file(fixture.path("nested/target.ts")).exists()).toBe(false);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(
		files["source.ts"]
	);
});

test("[BDD:MDEC-002,MDEC-003] moving a type preserves unrelated initialization and merges compatible imports", async () => {
	const { plan, after } = await prepare(
		{
			"source.ts":
				'import type { Shape } from "./dep"; export type selected<T> = Shape & { value: T }; initialize();',
			"target.ts":
				'import type { Existing } from "./dep"; export const target = initialize(); export type Old = Existing;',
			"dep.ts": "export interface Shape {} export interface Existing {}",
			"consumer.ts":
				'import type { selected as Local } from "./source"; export type Value = Local<string>;',
		},
		"target.ts"
	);
	expect(plan.result.errors).toEqual([]);
	expect(after("source.ts")).toContain("initialize();");
	expect(after("target.ts")).toContain("export const target = initialize();");
	expect(after("target.ts").match(/from "\.\/dep"/gu)).toHaveLength(1);
	expect(after("target.ts")).toContain("Shape");
	expect(after("target.ts")).toContain("Existing");
	expect(after("consumer.ts")).toContain('from "./target"');
});

test("[BDD:MDEC-003,MDEC-005] reuses identical destination imports and composes a destination consumer", async () => {
	const { plan, after } = await prepare(
		{
			"source.ts":
				'import { helper } from "./dep"; export function selected() { return helper(); }',
			"dep.ts": "export function helper() { return 1; }",
			"target.ts":
				'import { helper } from "./dep"; import { selected } from "./source"; export function existing() { return selected() + helper(); }',
		},
		"target.ts"
	);
	expect(plan.result.errors).toEqual([]);
	expect(after("target.ts").match(/from "\.\/dep"/gu)).toHaveLength(1);
	expect(after("target.ts")).not.toContain('from "./source"');
	expect(after("target.ts")).toContain("export function selected()");
	expect(after("source.ts")).toContain("export {};");
});

for (const target of [
	"export function existing() { return selected; }",
	"export const selected = 1;",
	"export const Math = {};",
]) {
	test(`[BDD:MDEC-007] rejects destination binding capture: ${target}`, async () => {
		const { plan } = await prepare(
			{
				"source.ts": "export function selected() { return Math.max(1, 2); }",
				"target.ts": target,
			},
			"target.ts"
		);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.code).toBe("NameConflict");
		expect(plan.writes).toEqual([]);
		expect(plan.result.edits).toEqual([]);
	});
}

test("[BDD:MDEC-007] rejects a new transitive cycle before returning any edits", async () => {
	const { plan } = await prepare(
		{
			"source.ts":
				"export function selected() {} export function remaining() { return selected(); }",
			"target.ts":
				'import { other } from "./bridge"; export function existing() { return other; }',
			"bridge.ts": 'export { remaining as other } from "./source";',
		},
		"target.ts"
	);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toMatch(/cycle/i);
	expect(plan.writes).toEqual([]);
});

test("[BDD:MDEC-007] affected namespace consumers refuse the complete move", async () => {
	const { plan } = await prepare({
		"source.ts": "export function selected() {}",
		"consumer.ts":
			'import * as api from "./source"; export const use = () => api.selected();',
	});
	expect(plan.result.errors[0]?.code).toBe("IncompleteCoverage");
	expect(plan.result.edits).toEqual([]);
	expect(plan.writes).toEqual([]);
});

test("[BDD:MDEC-007,MDEC-009] refuses an ambiguous selected public name", async () => {
	const { plan } = await prepare({
		"source.ts":
			'export function selected() {} export { other as selected } from "./dep";',
		"dep.ts": "export function other() {}",
	});
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.code).toBe("AmbiguousTarget");
	expect(plan.result.edits).toEqual([]);
});

test("[BDD:MDEC-007] leaves an unrelated existing cycle outside the changed graph", async () => {
	const { plan } = await prepare({
		"source.ts": "export function selected() {}",
		"a.ts": 'export { value } from "./b";',
		"b.ts": 'export { value } from "./a";',
	});
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
});
