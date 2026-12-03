import { expect, test } from "bun:test";
import { validateModuleMutationInputs } from "../core/module-mutation-inventory.ts";
import { loadProjectDirect } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { makeProject } from "./__test-helpers.ts";
import { planRenamePropagation } from "./rename-propagation.ts";

async function planFixture(
	files: Record<string, string>,
	oldName = "foo",
	newName = "bar"
) {
	const fixture = await makeProject({
		name: "propagation-plan",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const plan = await planRenamePropagation(
		fixture.path("source.ts"),
		oldName,
		newName,
		project
	);
	return { fixture, project, plan };
}

test("[BDD:REN-008,REN-009,REN-013] complete plan follows named and local exports and preserves aliases, shadows and keys", async () => {
	const files = {
		"source.ts": "export function foo(value: number) { return value + 1; }",
		"bridge.ts": 'export { foo } from "./source";',
		"through.ts":
			'import { foo } from "./bridge"; export { foo }; export const box = { foo };',
		"consumer.ts":
			'import { foo } from "./through"; import { foo as local } from "./source"; export const result = foo(2) + local(3); function shadow(foo: number) { return foo; }',
		"alias.ts": 'export { foo as publicFoo, foo as foo } from "./source";',
		"alias-consumer.ts":
			'import { publicFoo, foo } from "./alias"; publicFoo(1); foo(2);',
	};
	const { fixture, plan } = await planFixture(files);
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(plan.writes).toHaveLength(5);
	const expected: Record<string, string> = {
		"source.ts": "export function bar(value: number) { return value + 1; }",
		"bridge.ts": 'export { bar } from "./source";',
		"through.ts":
			'import { bar } from "./bridge"; export { bar }; export const box = { foo: bar };',
		"consumer.ts":
			'import { bar } from "./through"; import { bar as local } from "./source"; export const result = bar(2) + local(3); function shadow(foo: number) { return foo; }',
		"alias.ts": 'export { bar as publicFoo, bar as foo } from "./source";',
	};
	for (const [name, original] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(original);
		expect(
			applyStructuredEdits(
				original,
				plan.result.edits.filter((edit) => edit.file === fixture.path(name))
			)
		).toBe(expected[name] ?? original);
	}
});

test("[BDD:REN-010] public root alias preserves its private declaration and other public names", async () => {
	const { fixture, plan } = await planFixture({
		"source.ts":
			"const local = 1; export { local as foo, local as other }; const box = { local };",
		"consumer.ts":
			'import { foo, other } from "./source"; export const value = foo + other;',
	});
	expect(plan.result.errors).toEqual([]);
	const original = await Bun.file(fixture.path("source.ts")).text();
	expect(
		applyStructuredEdits(
			original,
			plan.result.edits.filter(
				(edit) => edit.file === fixture.path("source.ts")
			)
		)
	).toBe(
		"const local = 1; export { local as bar, local as other }; const box = { local };"
	);
});

test("[BDD:REN-008] a named re-export cycle terminates with one edit per file", async () => {
	const { plan } = await planFixture({
		"source.ts": "export const foo = 1;",
		"a.ts": 'export { foo } from "./source"; export { other } from "./b";',
		"b.ts": 'export { foo } from "./a"; export const other = 1;',
		"consumer.ts": 'import { foo } from "./b"; foo;',
	});
	expect(plan.result.errors).toEqual([]);
	expect(plan.writes).toHaveLength(4);
	expect(new Set(plan.writes.map((write) => write.file)).size).toBe(4);
});

const coverageRefusals = [
	'import * as ns from "./source"; ns.foo;',
	'export * from "./source";',
	'export * as ns from "./source";',
	'type Value = typeof import("./source").foo;',
	'import("./source");',
	'require("./source");',
	'vi.mock("./source");',
	'import foo = require("./source");',
];

for (const consumer of coverageRefusals) {
	test(`[BDD:REN-011] complete plan refuses affected ${consumer}`, async () => {
		const { fixture, plan } = await planFixture({
			"source.ts": "export const foo = 1;",
			"consumer.ts": consumer,
		});
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]).toMatchObject({
			file: fixture.path("consumer.ts"),
			code: "IncompleteCoverage",
		});
		expect(plan.writes).toEqual([]);
		expect(plan.result.edits).toEqual([]);
	});
}

test("[BDD:REN-012] a late consumer capture refuses all earlier planned writes", async () => {
	const { plan } = await planFixture({
		"source.ts": "export const foo = 1;",
		"z-consumer.ts":
			'import { foo } from "./source"; function use(bar: number) { return foo + bar; }',
	});
	expect(plan.result.errors[0]?.code).toBe("NameConflict");
	expect(plan.result.edits).toEqual([]);
	expect(plan.writes).toEqual([]);
});

test("[BDD:REN-016] an unchanged-by-plan source is still a required coverage input", async () => {
	const { fixture, plan } = await planFixture({
		"source.ts": "export const foo = 1;",
		"unrelated.ts": "export const value = 1;",
	});
	expect(plan.result.success).toBe(true);
	await Bun.write(
		fixture.path("unrelated.ts"),
		'import { foo } from "./source"; export const value = foo;'
	);
	if (!(plan.inputs && plan.scope)) {
		throw new Error("Expected complete coverage inputs");
	}
	expect(
		await validateModuleMutationInputs(plan.inputs, plan.scope)
	).toMatchObject({ file: fixture.path("unrelated.ts"), code: "StaleSource" });
});

test("[BDD:REN-016] a new project member invalidates coverage", async () => {
	const { fixture, plan } = await planFixture({
		"source.ts": "export const foo = 1;",
	});
	await Bun.write(
		fixture.path("new-consumer.ts"),
		'import { foo } from "./source"; foo;'
	);
	if (!(plan.inputs && plan.scope)) {
		throw new Error("Expected complete coverage inputs");
	}
	expect(
		await validateModuleMutationInputs(plan.inputs, plan.scope)
	).toMatchObject({ file: fixture.path("tsconfig.json"), code: "StaleSource" });
});

test("[BDD:REN-008] a package self-reference to a selected source is a local consumer", async () => {
	const { fixture, plan } = await planFixture({
		"package.json": JSON.stringify({
			name: "self-reference",
			type: "module",
			exports: { ".": "./source.ts" },
		}),
		"source.ts": "export const foo = 1;",
		"consumer.ts": 'import { foo } from "self-reference"; foo;',
	});
	expect(plan.result.errors).toEqual([]);
	expect(plan.writes.map((write) => write.file).sort()).toEqual([
		fixture.path("consumer.ts"),
		fixture.path("source.ts"),
	]);
});
