import { afterEach, expect, test } from "bun:test";
import { lstat, symlink } from "node:fs/promises";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import { loadProjectDirect } from "../core/project.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { executeMoveDeclaration } from "./move-declaration.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

interface SafetyExample {
	name: string;
	files: Record<string, string>;
	code: ModuleMutationRefusal["code"];
}

const source = "export function selected<T>(value: T): T { return value; }";
const examples: SafetyExample[] = [
	...[
		'import * as values from "./source"; values.selected;',
		'export * from "./source";',
		'export * as values from "./source";',
		'import("./source");',
		'require("./source");',
		'vi.mock("./source");',
		'type Value = import("./source").selected;',
		'export {}; declare module "./source" { interface selected { extra: string } }',
		'const target = "./source"; import(target);',
		'import { missing, selected } from "./source"; export { missing, selected };',
		'import { selected } from "./missing";',
	].map((consumer) => ({
		name: consumer,
		files: { "source.ts": source, "consumer.ts": consumer },
		code: "IncompleteCoverage" as const,
	})),
	...[
		'/** @type {import("./source").selected} */\nexport const value = {};',
		'/** @import { selected } from "./source" */\nexport const value = {};',
	].map((consumer) => ({
		name: consumer,
		files: { "source.ts": source, "consumer.js": consumer },
		code: "IncompleteCoverage" as const,
	})),
	{
		name: "unresolved required dependency binding",
		files: {
			"source.ts":
				'import { missing } from "./dep"; export function selected() { return missing(); }',
			"dep.ts": "export function existing() {}",
		},
		code: "IncompleteCoverage",
	},
	{
		name: "malformed project member",
		files: { "source.ts": source, "broken.ts": "export const = ;" },
		code: "InvalidSource",
	},
	{
		name: "source local capture",
		files: {
			"source.ts":
				"const captured = 2; export function selected() { return captured; }",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "overloaded root",
		files: {
			"source.ts":
				"export function selected(): void; export function selected() {}",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "merged interface",
		files: {
			"source.ts":
				"export interface selected {} export interface selected { value: number }",
		},
		code: "AmbiguousTarget",
	},
	{
		name: "active source initialization",
		files: { "source.ts": `${source}\nexport const now = Date.now();` },
		code: "UnsupportedTarget",
	},
	{
		name: "active destination initialization",
		files: {
			"source.ts": source,
			"target.ts": "export const now = Date.now();",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "active transitive initialization",
		files: {
			"source.ts": `import "./dep"; ${source}`,
			"dep.ts": 'import "./active"; export {};',
			"active.ts": "export const now = Date.now();",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "external runtime dependency",
		files: { "source.ts": `import "node:fs"; ${source}` },
		code: "UnsupportedTarget",
	},
	{
		name: "runtime-bearing type consumer",
		files: {
			"source.ts": "export interface selected { value: number }",
			"consumer.ts":
				'import { selected } from "./source"; export type Value = selected;',
		},
		code: "UnsupportedTarget",
	},
	{
		name: "destination binding conflict",
		files: {
			"source.ts": source,
			"target.ts": "export function selected() {}",
		},
		code: "NameConflict",
	},
	{
		name: "destination alias conflict",
		files: {
			"source.ts": source,
			"target.ts":
				'import { selected as local } from "./source"; export function use() { return local(1); }',
		},
		code: "UnsupportedTarget",
	},
];

for (const example of examples) {
	test(`[BDD:MDEC-006,MDEC-007,MDEC-008,MDEC-009] force writes nothing for ${example.name}`, async () => {
		const fixture = await makeProject({
			name: "declaration-safety",
			files: example.files,
			outsideRepo: true,
			tsconfig: {
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					target: "ESNext",
					allowJs: true,
					checkJs: true,
					noEmit: true,
					types: [],
				},
				include: ["**/*"],
			},
		});
		let writes = 0;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async () => {
					writes++;
					throw new Error("Refused movement attempted a write");
				},
			},
		});
		const outcome = await executeMoveDeclaration(
			{
				file: fixture.path("source.ts"),
				target: fixture.path("target.ts"),
				position: (example.files["source.ts"] ?? "").indexOf("selected"),
				force: true,
				journal: true,
				verify: true,
			},
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(outcome.success).toBe(false);
		expect(outcome.result?.errors[0]?.code).toBe(example.code);
		expect(outcome.result?.errors[0]?.message.length).toBeGreaterThan(0);
		expect(outcome.result?.edits).toEqual([]);
		expect(writes).toBe(0);
		for (const [file, content] of Object.entries(example.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}

test("[BDD:MDEC-009] required local modules outside configured inputs refuse the entire move", async () => {
	const fixture = await makeProject({
		name: "declaration-outside-inputs",
		outsideRepo: true,
		files: {
			"source.ts": source,
			"outside.ts": 'export { selected } from "./source";',
			"consumer.ts":
				'import { selected } from "./outside"; export const value = selected(1);',
		},
		tsconfig: {
			compilerOptions: { module: "ESNext", moduleResolution: "Bundler" },
			files: ["source.ts", "consumer.ts", "target.ts"],
		},
	});
	const plan = await planMoveDeclaration(
		fixture.path("source.ts"),
		fixture.path("target.ts"),
		source.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.errors[0]?.code).toBe("IncompleteCoverage");
	expect(plan.writes).toEqual([]);
	expect(await Bun.file(fixture.path("target.ts")).exists()).toBe(false);
});

test("[BDD:MDEC-007] alias-resolved transitive cycles refuse every planned edit", async () => {
	const contents = {
		"source.ts":
			"export function selected() {} export function remaining() { return selected(); }",
		"target.ts":
			'import { other } from "@bridge"; export function existing() { return other; }',
		"bridge.ts": 'export { remaining as other } from "@source";',
	};
	const fixture = await makeProject({
		name: "declaration-alias-cycle",
		files: contents,
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				paths: { "@bridge": ["./bridge.ts"], "@source": ["./source.ts"] },
			},
			include: ["**/*.ts"],
		},
	});
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("target.ts"),
			position: contents["source.ts"].indexOf("selected"),
			force: true,
			verify: false,
		},
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.errors[0]?.message).toMatch(/cycle/i);
	expect(outcome.result?.edits).toEqual([]);
	for (const [file, content] of Object.entries(contents)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
});

test("[BDD:MDEC-009] a symbolic-link consumer cannot redirect planned writes through an unproven path", async () => {
	const fixture = await makeProject({
		name: "declaration-consumer-symlink",
		outsideRepo: true,
		files: {
			"source.ts": source,
			"stored.txt":
				'import { selected } from "./source"; export const value = selected(1);',
		},
		tsconfig: "bundler",
	});
	await symlink(fixture.path("stored.txt"), fixture.path("consumer.ts"));
	const plan = await planMoveDeclaration(
		fixture.path("source.ts"),
		fixture.path("target.ts"),
		source.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toContain("Symbolic-link");
	expect(plan.writes).toEqual([]);
	expect((await lstat(fixture.path("consumer.ts"))).isSymbolicLink()).toBe(
		true
	);
});

test("[BDD:MDEC-013] replacing a consumer path with an identical-content symlink invalidates all writes", async () => {
	const consumer =
		'import { selected } from "./source"; export const value = selected(1);';
	const fixture = await makeProject({
		name: "declaration-stale-consumer-path",
		outsideRepo: true,
		files: {
			"source.ts": source,
			"consumer.ts": consumer,
			"stored.txt": consumer,
		},
		tsconfig: "bundler",
	});
	const plan = await planMoveDeclaration(
		fixture.path("source.ts"),
		fixture.path("target.ts"),
		source.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.success).toBe(true);
	await bunRuntime.fs.deleteFile(fixture.path("consumer.ts"));
	await symlink(fixture.path("stored.txt"), fixture.path("consumer.ts"));
	await applyModuleMutationPlan(plan);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.code).toBe("StaleSource");
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(fixture.path("stored.txt")).text()).toBe(consumer);
	expect(await Bun.file(fixture.path("target.ts")).exists()).toBe(false);
});
