import { expect, test } from "bun:test";
import { realpath } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import { loadProjectDirect } from "../core/project.ts";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { moveDeclarationTool } from "../mcp-tools/mutating.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import {
	executeMoveDeclaration,
	type MoveDeclarationResult,
} from "./move-declaration.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";

type MovementJson = Omit<MoveDeclarationResult, "edits"> & {
	edits: SerializedEdit[];
};

async function preview(files: Record<string, string>) {
	const fixture = await makeProject({
		name: "declaration-module-references",
		outsideRepo: true,
		tsconfig: "bundler",
		files,
	});
	const source = files["source.ts"] ?? "";
	const plan = await planMoveDeclaration(
		fixture.path("source.ts"),
		fixture.path("nested/target.ts"),
		source.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	const after = (name: string) =>
		applyStructuredEdits(
			files[name] ?? "",
			plan.result.edits.filter((edit) => edit.file === fixture.path(name))
		);
	return { fixture, plan, after };
}

test("[BDD:MDEC-017] rebases every literal lazy dependency without treating its initialization as eager", async () => {
	const source =
		"export async function selected() { return [await import('./first'), await import(\"./second\")]; }";
	const files = {
		"source.ts": source,
		"first.ts": 'console.log("first-init"); export const value = Date.now();',
		"second.ts": 'console.log("second-init"); export const value = 2;',
	};
	const { fixture, plan, after } = await preview(files);
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(after("nested/target.ts")).toBe(
		"export async function selected() { return [await import('../first'), await import(\"../second\")]; }\n"
	);
	expect(after("source.ts")).toBe("\nexport {};\n");
	for (const [name, text] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(text);
	}
	expect(await Bun.file(fixture.path("nested/target.ts")).exists()).toBe(false);
});

test("[BDD:MDEC-018] preserves inline import type qualifiers, arguments and typeof without runtime imports", async () => {
	const { plan, after } = await preview({
		"source.ts":
			'export type selected<T> = import("./types").Box<T> & { module: typeof import("./types") };',
		"types.ts":
			'console.log("never loaded for a type"); export interface Box<T> { value: T } export const runtime = 1;',
	});
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(after("nested/target.ts")).toBe(
		'export type selected<T> = import("../types").Box<T> & { module: typeof import("../types") };\n'
	);
});

test("[BDD:MDEC-003,MDEC-017,MDEC-018] composes static, dynamic and type references on one line", async () => {
	const { plan, after } = await preview({
		"source.ts":
			'import { helper } from "./shared"; export async function selected(value: import("./types").Shape) { helper(); return [value, await import("./lazy"), await import("./lazy")]; }',
		"shared.ts": "export function helper() {}",
		"types.ts": "export interface Shape { value: number }",
		"lazy.ts": 'console.log("lazy-init"); export const value = 1;',
	});
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	const target = after("nested/target.ts");
	expect(target).toContain('import { helper } from "../shared"');
	expect(target).toContain('value: import("../types").Shape');
	expect(target.match(/import\("\.\.\/lazy"\)/gu)).toHaveLength(2);
});

for (const changedMode of ["import", "require"] as const) {
	test(`[BDD:MDEC-018,MDEC-013] detects a changed conditional package ${changedMode} target`, async () => {
		const source =
			'export type selected = [import("dual", { with: { "resolution-mode": "import" } }).Value, import("dual", { with: { "resolution-mode": "require" } }).Value];';
		const manifest = {
			name: "dual",
			exports: { ".": { import: "./esm.d.mts", require: "./cjs.d.cts" } },
		};
		const { fixture, plan, after } = await preview({
			"source.ts": source,
			"node_modules/dual/package.json": JSON.stringify(manifest),
			"node_modules/dual/esm.d.mts": 'export type Value = "esm";',
			"node_modules/dual/cjs.d.cts": 'export type Value = "cjs";',
			"node_modules/dual/changed.d.mts": 'export type Value = "changed";',
		});
		expect(plan.result.errors).toEqual([]);
		expect(after("nested/target.ts")).toBe(`${source}\n`);
		const resolutions = plan.scope?.resolutions.filter(
			(entry) => entry.specifier === "dual"
		);
		expect(resolutions?.map((entry) => entry.resolutionMode)).toEqual([
			ts.ModuleKind.ESNext,
			ts.ModuleKind.CommonJS,
		]);
		expect(resolutions?.map((entry) => entry.identity)).toEqual([
			await realpath(fixture.path("node_modules/dual/esm.d.mts")),
			await realpath(fixture.path("node_modules/dual/cjs.d.cts")),
		]);
		await Bun.write(
			fixture.path("node_modules/dual/package.json"),
			JSON.stringify({
				...manifest,
				exports: {
					".": { ...manifest.exports["."], [changedMode]: "./changed.d.mts" },
				},
			})
		);
		await applyModuleMutationPlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.code).toBe("StaleSource");
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
		expect(await Bun.file(fixture.path("nested/target.ts")).exists()).toBe(
			false
		);
	});
}

for (const [name, body] of [
	["computed specifier", 'return import("./" + name);'],
	["computed options", 'return import("./dep", options);'],
	[
		"unknown attributes",
		'return import("./dep", { with: { custom: "value" } });',
	],
	["wrong JSON target", 'return import("./dep", { with: { type: "json" } });'],
	["unresolved package", 'return import("missing-package");'],
	["original module context", "return import.meta.url;"],
	["require context", 'return require("./dep");'],
	["directory context", "return __dirname;"],
	["direct evaluation", 'return eval("name");'],
] as const) {
	test(`[BDD:MDEC-019] identifies the exact unsupported construct without writes: ${name}`, async () => {
		const source = `export function selected(name: string, options: unknown) {\n  ${body}\n}`;
		const { fixture, plan } = await preview({
			"source.ts": source,
			"dep.ts": "export const value = 1;",
		});
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.message).toMatch(/Line 2, column \d+/u);
		expect(plan.result.errors[0]?.message).toMatch(
			/import|require|__dirname|eval/u
		);
		expect(plan.writes).toEqual([]);
		const applied = await executeMoveDeclaration(
			{
				file: fixture.path("source.ts"),
				target: fixture.path("nested/target.ts"),
				position: source.indexOf("selected"),
				force: true,
				verify: false,
				journal: true,
			},
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(applied.success).toBe(false);
		expect(applied.result?.errors).toEqual(plan.result.errors);
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
		expect(await Bun.file(fixture.path("nested/target.ts")).exists()).toBe(
			false
		);
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}

test("[BDD:MDEC-003,MDEC-018] inline require-mode types cannot replace a static dependency identity proof", async () => {
	const { plan, after } = await preview({
		"source.ts":
			'export type selected = import("dual", { with: { "resolution-mode": "require" } }).Value & Imported; import type { Value as Imported } from "dual";',
		"node_modules/dual/package.json":
			'{"exports":{".":{"import":"./esm.d.mts","require":"./cjs.d.cts"}}}',
		"node_modules/dual/esm.d.mts": "export interface Value { esm: true }",
		"node_modules/dual/cjs.d.cts": "export interface Value { cjs: true }",
	});
	expect(plan.result.errors).toEqual([]);
	expect(after("nested/target.ts")).toContain(
		'import type { Value as Imported } from "dual"'
	);
	expect(after("nested/target.ts")).toContain('"resolution-mode": "require"');
});

test("[BDD:MDEC-008,MDEC-017] a shared static dependency still requires inert initialization", async () => {
	const { plan } = await preview({
		"source.ts":
			'import "./dep"; export function selected() { return import("./dep"); }',
		"dep.ts": 'console.log("eager side effect"); export const value = 1;',
	});
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toContain("initialization");
	expect(plan.writes).toEqual([]);
});

for (const shadowed of [false, true]) {
	test(`[BDD:MDEC-017,MDEC-019] proves external package identity at the destination (shadowed=${shadowed})`, async () => {
		const files: Record<string, string> = {
			"source.ts": 'export function selected() { return import("external"); }',
			"node_modules/external/package.json": '{"types":"index.d.ts"}',
			"node_modules/external/index.d.ts": "export const value: number;",
		};
		if (shadowed) {
			files["nested/node_modules/external/package.json"] =
				'{"types":"index.d.ts"}';
			files["nested/node_modules/external/index.d.ts"] =
				"export const different: string;";
		}
		const { plan, after } = await preview(files);
		expect(plan.result.success).toBe(!shadowed);
		if (shadowed) {
			expect(plan.result.errors[0]?.message).toContain(
				"different external module"
			);
			expect(plan.writes).toEqual([]);
		} else {
			expect(after("nested/target.ts")).toBe(`${files["source.ts"]}\n`);
		}
	});
}

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:MDEC-011,MDEC-014,MDEC-017,MDEC-018] ${surface} applies the identical mixed-reference preview and journals a reversible operation`, async () => {
		const files = {
			"source.ts":
				'export async function selected(value: import("./dep").Shape) { return [value, await import("./dep")]; }',
			"dep.ts":
				'console.log("lazy"); export interface Shape { value: number } export const value = 1;',
			"consumer.ts":
				'import { selected } from "./source"; export const run = selected;',
		};
		const fixture = await makeProject({
			name: "declaration-literal-surfaces",
			outsideRepo: true,
			git: true,
			tsconfig: "bundler",
			files,
		});
		const project = loadProjectDirect(fixture.path("tsconfig.json"));
		const options = {
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: files["source.ts"].indexOf("selected"),
			verify: false,
			journal: true,
		};
		const args = [
			"move-declaration",
			options.file,
			options.target,
			"--position",
			String(options.position),
			"--no-verify",
			"--journal",
			"--json",
		];
		const library = await executeMoveDeclaration(
			{ ...options, dryRun: true },
			project
		);
		expect(library.success).toBe(true);
		const cli = await fixture.runJson<MovementJson>([...args, "--dry-run"]);
		const mcp = parseMcpTextPayload<MovementJson>(
			await moveDeclarationTool(options)
		);
		expect(mcp).toEqual(cli);
		expect(mcp.edits).toEqual(
			serializeStructuredEdits(library.result?.edits ?? [], (file) =>
				path.relative(project.rootDir, file)
			)
		);
		let applied: { success: boolean };
		if (surface === "cli") {
			applied = await fixture.runJson<MoveDeclarationResult>(args);
		} else if (surface === "mcp") {
			applied = parseMcpTextPayload<MoveDeclarationResult>(
				await moveDeclarationTool({ ...options, dryRun: false })
			);
		} else {
			applied = await executeMoveDeclaration(options, project);
		}
		expect(applied.success).toBe(true);
		for (const [name, before] of Object.entries({
			...files,
			"nested/target.ts": "",
		})) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(
				applyStructuredEdits(
					before,
					library.result?.edits.filter(
						(edit) => edit.file === fixture.path(name)
					) ?? []
				)
			);
		}
		const journal = await readOperationJournal(fixture.dir);
		expect(journal.entries).toHaveLength(1);
		await undoJournalOperation(fixture.dir, { id: journal.entries[0]?.id });
		for (const [name, before] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(before);
		}
		expect(await Bun.file(options.target).exists()).toBe(false);
	});
}

test("[BDD:MDEC-016,MDEC-017] failed closing verification restores lazy-reference movement without history", async () => {
	const source = 'export function selected() { return import("./dep"); }';
	const fixture = await makeProject({
		name: "declaration-literal-rollback",
		outsideRepo: true,
		git: true,
		tsconfig: "bundler",
		files: { "source.ts": source, "dep.ts": "export const value = 1;" },
	});
	const target = fixture.path("nested/target.ts");
	const result = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target,
			position: source.indexOf("selected"),
			verify: true,
			journal: true,
		},
		loadProjectDirect(fixture.path("tsconfig.json")),
		{
			dependencies: {
				runWithTypecheckGuard: async (_project, apply) => ({
					result: await apply(),
					delta: {
						success: false,
						errorsBefore: [],
						errorsAfter: ["closing error"],
						newErrors: ["closing error"],
						fixedErrors: [],
						verificationIncomplete: false,
					},
				}),
			},
		}
	);
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(true);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(target).exists()).toBe(false);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});
