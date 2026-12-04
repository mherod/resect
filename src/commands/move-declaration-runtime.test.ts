import { expect, test } from "bun:test";
import path from "node:path";
import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";
import { executeMoveDeclaration } from "./move-declaration.ts";

async function emitAndExecute(
	config: string,
	entry: string,
	script: string
): Promise<string> {
	const compiler = Bun.spawn(
		[
			process.execPath,
			path.resolve("node_modules/typescript/bin/tsc"),
			"-p",
			config,
		],
		{ stdout: "pipe", stderr: "pipe" }
	);
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(compiler.stdout).text(),
		new Response(compiler.stderr).text(),
		compiler.exited,
	]);
	if (exitCode !== 0) {
		throw new Error(`Fixture compilation failed: ${stdout}${stderr}`);
	}
	const run = Bun.spawn(["node", "--input-type=module", "-e", script, entry], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [output, errors, result] = await Promise.all([
		new Response(run.stdout).text(),
		new Response(run.stderr).text(),
		run.exited,
	]);
	if (result !== 0) {
		throw new Error(`Emitted fixture execution failed: ${errors}`);
	}
	return output;
}

const compilerOptions = {
	module: "NodeNext",
	moduleResolution: "NodeNext",
	target: "ES2022",
	strict: true,
	types: [],
	outDir: "dist",
};

test("[BDD:MDEC-017,MDEC-018,MDEC-021,MDEC-022] emitted groups preserve shared identity, private helpers and lazy module references", async () => {
	const source = [
		"const shared = { value: 7 };",
		'type Result = import("./types.js").Result;',
		'async function helper(): Promise<Result> { await import("./lazy.js"); return shared; }',
		"export async function selected(): Promise<Result> { return helper(); }",
		"export function remaining() { return shared; }",
	].join("\n");
	const fixture = await makeProject({
		name: "declaration-group-runtime",
		outsideRepo: true,
		files: {
			"package.json": '{"type":"module"}',
			"source.ts": source,
			"types.ts": "export interface Result { value: number }",
			"lazy.ts": 'console.log("lazy-init"); export {};',
			"consumer.ts":
				'import { selected, remaining } from "./source.js"; export async function run() { const value = await selected(); return [value.value, value === remaining()]; }',
		},
		tsconfig: { compilerOptions, include: ["**/*.ts"] },
	});
	const config = fixture.path("tsconfig.json");
	const entry = fixture.path("dist/consumer.js");
	const script =
		'const module = await import(process.argv[1]); console.log("before-call"); console.log(JSON.stringify(await module.run()));';
	const before = await emitAndExecute(config, entry, script);
	expect(before).toBe("before-call\nlazy-init\n[7,true]\n");
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: source.indexOf("selected"),
			additionalPositions: [
				source.indexOf("shared"),
				source.indexOf("Result"),
				source.indexOf("helper"),
			],
			verify: true,
		},
		loadProjectDirect(config)
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
	expect(await emitAndExecute(config, entry, script)).toBe(before);
	const target = await Bun.file(fixture.path("nested/target.ts")).text();
	expect(target).toContain('import("../types.js").Result');
	expect(target).toContain('import("../lazy.js")');
	expect(target).not.toContain("export async function helper");
});

test("[BDD:MDEC-017] emitted JSON import options retain their attributes and runtime value", async () => {
	const source =
		'export async function selected() { return (await import("./data.json", { with: { type: "json" } })).default.value; }';
	const fixture = await makeProject({
		name: "declaration-json-runtime",
		outsideRepo: true,
		files: {
			"package.json": '{"type":"module"}',
			"source.ts": source,
			"data.json": '{"value":7}',
			"consumer.ts":
				'import { selected } from "./source.js"; export const run = selected;',
		},
		tsconfig: {
			compilerOptions: { ...compilerOptions, resolveJsonModule: true },
			include: ["**/*.ts", "**/*.json"],
		},
	});
	const config = fixture.path("tsconfig.json");
	const entry = fixture.path("dist/consumer.js");
	const script = "console.log(await (await import(process.argv[1])).run());";
	const before = await emitAndExecute(config, entry, script);
	expect(before).toBe("7\n");
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: source.indexOf("selected"),
			verify: true,
		},
		loadProjectDirect(config)
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
	expect(await emitAndExecute(config, entry, script)).toBe(before);
	expect(
		await Bun.file(fixture.path("dist/nested/target.js")).text()
	).toContain('import("../data.json", { with: { type: "json" } })');
});

test("[BDD:MDEC-017] emitted dynamic imports stay lazy and preserve ordered side effects after verified movement", async () => {
	const source =
		'export async function selected() { console.log("before-first"); const first = await import("./first.js"); console.log("between"); const second = await import("./second.js"); return first.value + second.value; }';
	const fixture = await makeProject({
		name: "declaration-lazy-runtime",
		outsideRepo: true,
		files: {
			"package.json": '{"type":"module"}',
			"source.ts": source,
			"first.ts": 'console.log("first-init"); export const value = 3;',
			"second.ts": 'console.log("second-init"); export const value = 4;',
			"consumer.ts":
				'import { selected } from "./source.js"; console.log("consumer-init"); export const run = selected;',
		},
		tsconfig: { compilerOptions, include: ["**/*.ts"] },
	});
	const config = fixture.path("tsconfig.json");
	const entry = fixture.path("dist/consumer.js");
	const script =
		'const value = await import(process.argv[1]); console.log("before-call"); console.log(await value.run());';
	const before = await emitAndExecute(config, entry, script);
	expect(before.trim().split("\n")).toEqual([
		"consumer-init",
		"before-call",
		"before-first",
		"first-init",
		"between",
		"second-init",
		"7",
	]);
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: source.indexOf("selected"),
			verify: true,
		},
		loadProjectDirect(config)
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
	expect(await emitAndExecute(config, entry, script)).toBe(before);
	expect(
		await Bun.file(fixture.path("dist/nested/target.js")).text()
	).toContain('import("../first.js")');
});

test("[BDD:MDEC-018] emitted inline import types add no runtime module loads", async () => {
	const source =
		'export type selected<T> = import("./dep.js").Box<T> & { module: typeof import("./dep.js") };';
	const fixture = await makeProject({
		name: "declaration-import-type-runtime",
		outsideRepo: true,
		files: {
			"package.json": '{"type":"module"}',
			"source.ts": source,
			"dep.ts":
				'console.log("must-not-run"); export interface Box<T> { value: T } export const marker = 1;',
			"consumer.ts":
				'import type { selected } from "./source.js"; export let value: selected<number> | undefined; console.log("consumer-init");',
		},
		tsconfig: {
			compilerOptions: { ...compilerOptions, verbatimModuleSyntax: true },
			include: ["**/*.ts"],
		},
	});
	const config = fixture.path("tsconfig.json");
	const entry = fixture.path("dist/consumer.js");
	const script = "await import(process.argv[1]);";
	const before = await emitAndExecute(config, entry, script);
	expect(before).toBe("consumer-init\n");
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: source.indexOf("selected"),
			verify: true,
		},
		loadProjectDirect(config)
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
	expect(await emitAndExecute(config, entry, script)).toBe(before);
	expect(
		await Bun.file(fixture.path("dist/nested/target.js")).text()
	).not.toContain("import(");
});

test("[BDD:MDEC-001,MDEC-003,MDEC-005] function work occurs only on calls and emitted module initialization order stays identical", async () => {
	const source =
		'import { helper } from "./dep.js";\nexport function selected<T>(value: T): T { console.log("selected-call"); helper(); return value; }\nexport function remaining() { return selected(7); }';
	const fixture = await makeProject({
		name: "declaration-runtime-order",
		outsideRepo: true,
		files: {
			"package.json": '{"type":"module"}',
			"source.ts": source,
			"dep.ts": 'export function helper() { console.log("helper-call"); }',
			"consumer.ts":
				'import { selected, remaining } from "./source.js"; console.log("consumer-init"); export function run() { return selected(3) + remaining(); }',
		},
		tsconfig: { compilerOptions, include: ["**/*.ts"] },
	});
	const config = fixture.path("tsconfig.json");
	const entry = fixture.path("dist/consumer.js");
	const script =
		'const value = await import(process.argv[1]); console.log("before-call"); console.log(value.run());';
	const before = await emitAndExecute(config, entry, script);
	expect(before.trim().split("\n")).toEqual([
		"consumer-init",
		"before-call",
		"selected-call",
		"helper-call",
		"selected-call",
		"helper-call",
		"10",
	]);
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: source.indexOf("selected"),
			verify: true,
		},
		loadProjectDirect(config)
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
	expect(await emitAndExecute(config, entry, script)).toBe(before);
});

test("[BDD:MDEC-002,MDEC-003,MDEC-004] inline type-only movement preserves existing runtime edges under verbatim emit", async () => {
	const source =
		'import { type Base } from "./dep.js"; console.log("source-init"); export interface selected<T> extends Base { value: T } export type Other = selected<number>; export const unrelated = 1;';
	const fixture = await makeProject({
		name: "declaration-type-runtime",
		outsideRepo: true,
		files: {
			"package.json": '{"type":"module"}',
			"dep.ts":
				'console.log("dep-init"); export interface Base { count: number }',
			"source.ts": source,
			"target.ts": 'console.log("target-init"); export const keep = 2;',
			"consumer.ts":
				'import { type selected } from "./source.js"; export const result: selected<string> | undefined = undefined; console.log("consumer-init");',
		},
		tsconfig: {
			compilerOptions: { ...compilerOptions, verbatimModuleSyntax: true },
			include: ["**/*.ts"],
		},
	});
	const config = fixture.path("tsconfig.json");
	const entry = fixture.path("dist/consumer.js");
	const script = "await import(process.argv[1]);";
	const before = await emitAndExecute(config, entry, script);
	expect(before.trim().split("\n")).toEqual([
		"dep-init",
		"source-init",
		"consumer-init",
	]);
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("target.ts"),
			position: source.indexOf("selected"),
			verify: true,
		},
		loadProjectDirect(config)
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
	expect(await emitAndExecute(config, entry, script)).toBe(before);
	expect(await Bun.file(fixture.path("dist/source.js")).text()).toContain(
		'import {} from "./dep.js"'
	);
	expect(await Bun.file(fixture.path("dist/consumer.js")).text()).toContain(
		'import {} from "./source.js"'
	);
	expect(await Bun.file(fixture.path("dist/consumer.js")).text()).not.toContain(
		'from "./target.js"'
	);
});

for (const explicitFiles of [false, true]) {
	test(`[BDD:MDEC-001,MDEC-003,MDEC-010,MDEC-016] new source membership preserves alias/type dependencies and verification policy (explicit=${explicitFiles})`, async () => {
		const source =
			'import { helper } from "@dep"; import type { Shape } from "external-types"; export function selected<T extends Shape>(value: T): T { helper(); return value; }';
		const fixture = await makeProject({
			name: "declaration-explicit-input",
			outsideRepo: true,
			files: {
				"source.ts": source,
				"dep.ts": "export function helper() {}",
				"node_modules/external-types/package.json":
					'{"name":"external-types","types":"index.d.ts"}',
				"node_modules/external-types/index.d.ts":
					"export interface Shape { value: number }",
			},
			tsconfig: {
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					strict: true,
					types: [],
					paths: { "@dep": ["./dep.ts"] },
					noEmit: true,
				},
				...(explicitFiles
					? { files: ["source.ts", "dep.ts", "nested/target.ts"] }
					: { include: ["**/*.ts"] }),
			},
		});
		const options = {
			file: fixture.path("source.ts"),
			target: fixture.path("nested/target.ts"),
			position: source.indexOf("selected"),
			verify: true,
		};
		const project = loadProjectDirect(fixture.path("tsconfig.json"));
		const outcome = await executeMoveDeclaration(options, project);
		expect(outcome.result?.errors).toEqual([]);
		expect(outcome.delta?.newErrors).toEqual([]);
		if (explicitFiles) {
			expect(outcome.success).toBe(false);
			expect(outcome.delta?.verificationIncomplete).toBe(true);
			expect(outcome.delta?.errorsBefore[0]).toContain("TS6053");
			expect(outcome.rolledBack).toBe(true);
			expect(await Bun.file(options.target).exists()).toBe(false);
			expect(await Bun.file(options.file).text()).toBe(source);
			expect(
				(await executeMoveDeclaration({ ...options, verify: false }, project))
					.success
			).toBe(true);
		} else {
			expect(outcome.success, JSON.stringify(outcome.delta)).toBe(true);
			expect(outcome.delta?.verificationIncomplete).toBe(false);
		}
		const target = await Bun.file(fixture.path("nested/target.ts")).text();
		expect(target).toContain('import { helper } from "@dep"');
		expect(target).toContain('import type { Shape } from "external-types"');
		expect(target).toContain("<T extends Shape>");
	});
}
