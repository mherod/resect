import { expect, test } from "bun:test";
import { makeProject } from "../commands/__test-helpers.ts";
import { buildModuleMutationInventory } from "./module-mutation-inventory.ts";
import { loadProjectDirect } from "./project.ts";

test("[BDD:MDEC-009] explicitly listed absent destinations retain the original configuration snapshot", async () => {
	const fixture = await makeProject({
		name: "movement-listed-destination",
		outsideRepo: true,
		tsconfig: {
			compilerOptions: { module: "ESNext", moduleResolution: "Bundler" },
			files: ["source.ts", "target.ts"],
		},
		files: { "source.ts": "export function selected() {}" },
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const normal = await buildModuleMutationInventory(project);
	expect(normal.errors).toHaveLength(1);
	const inventory = await buildModuleMutationInventory(
		project,
		"declaration movement",
		new Set([fixture.path("target.ts")])
	);
	expect(inventory.errors).toEqual([]);
	expect(inventory.sources.size).toBe(1);
	expect(inventory.configSnapshot).toBe(normal.configSnapshot);
	await Bun.write(fixture.path("target.ts"), "export const appeared = 1;");
	const stale = await buildModuleMutationInventory(
		loadProjectDirect(fixture.path("tsconfig.json")),
		"declaration movement",
		new Set([fixture.path("target.ts")])
	);
	expect(stale.errors[0]?.code).toBe("StaleSource");
});

for (const verbatimModuleSyntax of [false, true]) {
	test(`[BDD:MDEC-002,MDEC-008] inventory preserves emitted type-only edges with verbatim=${verbatimModuleSyntax}`, async () => {
		const fixture = await makeProject({
			name: "movement-runtime-edges",
			outsideRepo: true,
			tsconfig: {
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					verbatimModuleSyntax,
				},
				include: ["**/*.ts"],
			},
			files: {
				"source.ts":
					'import type { A } from "./dep"; import { type A as B } from "./dep"; export type { A } from "./dep"; export { type A as C } from "./dep"; export const value = run();',
				"dep.ts": "export interface A {}",
			},
		});
		const inventory = await buildModuleMutationInventory(
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(inventory.errors).toEqual([]);
		const source = inventory.sources.get(fixture.path("source.ts"));
		expect(source?.usages.map((usage) => usage.typeOnly)).toEqual([
			true,
			!verbatimModuleSyntax,
			true,
			!verbatimModuleSyntax,
		]);
		expect(source?.resolutions.map((usage) => usage.typeOnly)).toEqual([
			true,
			!verbatimModuleSyntax,
			true,
			!verbatimModuleSyntax,
		]);
		expect(source?.initializationError).toMatch(/initialization/i);
	});
}

test("[BDD:REN-008] complete inventory retains direct edges, alias spelling, local exports and type queries", async () => {
	const fixture = await makeProject({
		name: "propagation-inventory",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": "export const foo = 1;",
			"consumer.ts":
				'import { foo, foo as deliberate } from "./source"; export { foo, deliberate as publicFoo }; type Value = typeof import("./source").foo;',
			"bridge.ts": 'export { foo, foo as foo } from "./source";',
			"calls.ts":
				'import("./source"); require("./source"); require.resolve("./source"); vi.mock("./source");',
			"namespace.ts":
				'import * as ns from "./source"; export * from "./source"; export * as surface from "./source";',
		},
	});
	const inventory = await buildModuleMutationInventory(
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(inventory.errors).toEqual([]);
	expect(inventory.sources.size).toBe(5);
	const consumer = inventory.sources.get(fixture.path("consumer.ts"));
	expect(consumer?.usages.map((usage) => usage.type)).toEqual([
		"import-named",
		"import-type",
	]);
	expect(
		consumer?.usages[0]?.bindings.map(({ imported, local, explicitAlias }) => ({
			imported,
			local,
			explicitAlias,
		}))
	).toEqual([
		{ imported: "foo", local: "foo", explicitAlias: false },
		{ imported: "foo", local: "deliberate", explicitAlias: true },
	]);
	expect(
		consumer?.exports.map(({ name, local, explicitAlias }) => ({
			name,
			local,
			explicitAlias,
		}))
	).toEqual([
		{ name: "foo", local: "foo", explicitAlias: false },
		{ name: "publicFoo", local: "deliberate", explicitAlias: true },
	]);
	expect(
		inventory.sources.get(fixture.path("bridge.ts"))?.usages[0]?.bindings[1]
			?.explicitAlias
	).toBe(true);
	expect(inventory.consumers.get(fixture.path("source.ts"))?.length).toBe(10);
	expect(inventory.resolutions.length).toBeGreaterThan(0);
});

const computedSpecifierName = "path";
for (const expression of [
	"import(path)",
	"require(path)",
	"vi.mock(path)",
	`import(\`./\${${computedSpecifierName}}\`)`,
]) {
	test(`[BDD:REN-011] computed module coverage refuses ${expression}`, async () => {
		const fixture = await makeProject({
			name: "propagation-computed",
			outsideRepo: true,
			tsconfig: "bundler",
			files: {
				"source.ts": `const path = "source"; ${expression}; export const foo = 1;`,
			},
		});
		const inventory = await buildModuleMutationInventory(
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(inventory.errors[0]).toMatchObject({
			file: fixture.path("source.ts"),
			code: "IncompleteCoverage",
		});
		expect(inventory.errors[0]?.message).toContain("computed");
	});
}

test("[BDD:REN-011] unresolved configured aliases are coverage failures rather than external packages", async () => {
	const fixture = await makeProject({
		name: "propagation-alias-gap",
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				paths: { "@*/api": ["./src/*/api.ts"] },
			},
			include: ["**/*.ts"],
		},
		files: {
			"source.ts": 'import { foo } from "@missing/api"; export { foo };',
		},
	});
	const inventory = await buildModuleMutationInventory(
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(inventory.errors[0]?.code).toBe("IncompleteCoverage");
	expect(inventory.errors[0]?.message).toContain("@missing/api");
});

test("[BDD:REN-011] malformed project members prevent a complete inventory", async () => {
	const fixture = await makeProject({
		name: "propagation-syntax-gap",
		outsideRepo: true,
		tsconfig: "bundler",
		files: { "broken.ts": "export const = ;" },
	});
	const inventory = await buildModuleMutationInventory(
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(inventory.errors[0]).toMatchObject({
		file: fixture.path("broken.ts"),
		code: "InvalidSource",
	});
});

test("[BDD:REN-008] default package imports and computed require.resolve paths do not pretend to be local module consumers", async () => {
	const fixture = await makeProject({
		name: "propagation-external",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts":
				'import external from "a-package"; const path = "file"; require.resolve(path); export const foo = external;',
		},
	});
	const inventory = await buildModuleMutationInventory(
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(inventory.errors).toEqual([]);
	expect(inventory.sources.get(fixture.path("source.ts"))?.usages).toEqual([]);
});
