import { expect, test } from "bun:test";
import { makeProject } from "../commands/__test-helpers.ts";
import { buildModuleMutationInventory } from "./module-mutation-inventory.ts";
import { validateRuntimeClosure } from "./module-runtime-closure.ts";
import { loadProjectDirect } from "./project.ts";

async function inspect(
	files: Record<string, string>,
	verbatimModuleSyntax = false
) {
	const fixture = await makeProject({
		name: "movement-runtime-closure",
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				verbatimModuleSyntax,
				paths: { "@dep": ["./dep.ts"] },
			},
			include: ["**/*.ts"],
		},
		files,
	});
	const inventory = await buildModuleMutationInventory(
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	return { fixture, inventory };
}

test("[BDD:MDEC-008] accepts an inert transitive closure and terminates on an existing cycle", async () => {
	const { fixture, inventory } = await inspect({
		"source.ts":
			'import { helper } from "@dep"; export function selected() { return helper(); }',
		"dep.ts":
			'import { selected } from "./source"; export function helper() { return selected; }',
		"unrelated.ts": "start(); export {};",
	});
	expect(inventory.errors).toEqual([]);
	expect(
		validateRuntimeClosure(inventory, [fixture.path("source.ts")])
	).toBeUndefined();
});

for (const dependency of [
	"initialize(); export function helper() {}",
	'export { helper } from "external-package";',
	'import "./style.css"; export function helper() {}',
]) {
	test(`[BDD:MDEC-008] rejects transitive initialization uncertainty: ${dependency}`, async () => {
		const { fixture, inventory } = await inspect({
			"source.ts":
				'import { helper } from "@dep"; export function selected() { return helper(); }',
			"dep.ts": dependency,
			"style.css": "body {}",
		});
		expect(inventory.errors).toEqual([]);
		expect(
			validateRuntimeClosure(inventory, [fixture.path("source.ts")])
		).toMatchObject({
			file: fixture.path("dep.ts"),
			code: "UnsupportedTarget",
			message: expect.stringContaining(
				`${fixture.path("source.ts")} via "@dep" → ${fixture.path("dep.ts")}`
			),
		});
	});
}

for (const verbatim of [false, true]) {
	test(`[BDD:MDEC-002,MDEC-008] skips only erased dependency edges with verbatim=${verbatim}`, async () => {
		const { fixture, inventory } = await inspect(
			{
				"source.ts":
					'import { type Shape } from "./dep"; export function selected(value: Shape) { return value; }',
				"dep.ts": "initialize(); export interface Shape {}",
			},
			verbatim
		);
		expect(inventory.errors).toEqual([]);
		const result = validateRuntimeClosure(inventory, [
			fixture.path("source.ts"),
		]);
		if (verbatim) {
			expect(result?.file).toBe(fixture.path("dep.ts"));
		} else {
			expect(result).toBeUndefined();
		}
	});
}

test("[BDD:MDEC-008] checks both source and existing destination roots", async () => {
	const { fixture, inventory } = await inspect({
		"source.ts": "export function selected() {}",
		"target.ts": "start(); export {};",
	});
	expect(inventory.errors).toEqual([]);
	expect(
		validateRuntimeClosure(inventory, [
			fixture.path("source.ts"),
			fixture.path("target.ts"),
		])?.file
	).toBe(fixture.path("target.ts"));
});

test("[BDD:MDEC-008] missing local closure members fail closed", async () => {
	const { fixture, inventory } = await inspect({
		"source.ts": 'export { helper } from "./dep";',
		"dep.ts": "export function helper() {}",
	});
	expect(inventory.errors).toEqual([]);
	inventory.sources.delete(fixture.path("dep.ts"));
	expect(
		validateRuntimeClosure(inventory, [fixture.path("source.ts")])
	).toMatchObject({ code: "IncompleteCoverage", file: fixture.path("dep.ts") });
});

test("[BDD:MDEC-008] require.resolve inside an inert function does not evaluate its target", async () => {
	const { fixture, inventory } = await inspect({
		"source.ts":
			'export function other() { return require.resolve("external-package"); }',
	});
	expect(inventory.errors).toEqual([]);
	expect(
		validateRuntimeClosure(inventory, [fixture.path("source.ts")])
	).toBeUndefined();
});
