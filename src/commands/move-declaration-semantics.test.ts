import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { loadProjectDirect } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { makeProject } from "./__test-helpers.ts";
import { executeMoveDeclaration } from "./move-declaration.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";

async function planned(files: Record<string, string>, target = "target.ts") {
	const fixture = await makeProject({
		name: "declaration-semantics",
		files,
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const source = files["source.ts"] ?? "";
	const options = {
		file: fixture.path("source.ts"),
		target: fixture.path(target),
		position: source.indexOf("selected"),
		verify: false,
	};
	const plan = await planMoveDeclaration(
		options.file,
		options.target,
		options.position,
		project
	);
	const after = (file: string) =>
		applyStructuredEdits(
			files[file] ?? "",
			plan.result.edits.filter((edit) => edit.file === fixture.path(file))
		);
	return { fixture, project, options, plan, after };
}

for (const declaration of [
	"function selected<T>(value: T): T { return value; }",
	"async function selected<T>(value: T): Promise<T> { return value; }",
	"function* selected<T>(value: T): Generator<T> { yield value; }",
	"type selected<T> = { value: T; next?: selected<T> };",
	"interface selected<T> { value: T; next?: selected<T> }",
]) {
	test(`[BDD:MDEC-001,MDEC-002] private declaration preserves exact CRLF documentation and generic text: ${declaration}`, async () => {
		const documentation = "/** 🌱 Selected documentation. */\r\n";
		const source = `// license stays\r\n\r\nexport {};\r\n${documentation}${declaration}\r\n`;
		const { plan, after } = await planned({
			"source.ts": source,
			"target.ts": "",
		});
		expect(plan.result.errors).toEqual([]);
		expect(plan.result.createdDestination).toBe(false);
		expect(after("target.ts")).toBe(
			`${documentation}export ${declaration}\r\n`
		);
		expect(after("source.ts")).toContain("// license stays\r\n\r\nexport {};");
		expect(after("source.ts")).not.toContain("Selected documentation");
	});
}

test("[BDD:MDEC-003] required imports from separate source statements merge once with comments and shared bindings retained", async () => {
	const { plan, after } = await planned({
		"source.ts":
			'import { /* first */ first as one, shared } from "./dep";\nimport { /* second */ second as two } from "./dep";\nimport { unrelated } from "./other";\nexport function selected() { return one() + two() + shared(); }\nexport function remaining() { return shared() + unrelated(); }\n',
		"dep.ts":
			"export function first() { return 1; } export function second() { return 2; } export function shared() { return 3; }",
		"other.ts": "export function unrelated() { return 4; }",
	});
	expect(plan.result.errors).toEqual([]);
	const destination = after("target.ts");
	const parsed = ts.createSourceFile(
		"target.ts",
		destination,
		ts.ScriptTarget.Latest,
		true
	);
	expect(parsed.statements.filter(ts.isImportDeclaration)).toHaveLength(1);
	expect(destination).toContain("/* first */");
	expect(destination).toContain("/* second */");
	expect(destination).toContain("first as one");
	expect(destination).toContain("second as two");
	expect(destination).not.toContain("unrelated");
	expect(after("source.ts")).toContain('import { shared } from "./dep";');
	expect(after("source.ts")).toContain('import { unrelated } from "./other";');
});

test("[BDD:MDEC-003] partial import reuse merges only missing bindings and preserves each binding comment", async () => {
	const { plan, after } = await planned({
		"source.ts":
			'import { /* retained documentation */ one, /* transferred */ two } from "./dep"; export function selected() { return one() + two(); }',
		"target.ts":
			'import { one, /* existing */ three } from "./dep"; export function existing() { return one() + three(); }\n',
		"dep.ts":
			"export function one() { return 1; } export function two() { return 2; } export function three() { return 3; }",
	});
	expect(plan.result.errors).toEqual([]);
	const destination = after("target.ts");
	const parsed = ts.createSourceFile(
		"target.ts",
		destination,
		ts.ScriptTarget.Latest,
		true
	);
	expect(parsed.statements.filter(ts.isImportDeclaration)).toHaveLength(1);
	for (const comment of [
		"/* retained documentation */",
		"/* transferred */",
		"/* existing */",
	]) {
		expect(destination.split(comment)).toHaveLength(2);
	}
	const { fixture, project, options } = await planned({
		"source.ts":
			'import { one, two } from "./dep"; export function selected() { return one() + two(); }',
		"target.ts":
			'import { one, three } from "./dep"; export function existing() { return one() + three(); }',
		"dep.ts":
			"export function one() { return 1; } export function two() { return 2; } export function three() { return 3; }",
	});
	expect(
		(await executeMoveDeclaration({ ...options, verify: true }, project))
			.success
	).toBe(true);
	expect((await import(fixture.path("target.ts"))).selected()).toBe(3);
	expect((await import(fixture.path("target.ts"))).existing()).toBe(4);
});

test("[BDD:MDEC-004] destination re-export aliases become local exports without changing downstream APIs", async () => {
	const { plan, after, fixture, options, project } = await planned({
		"source.ts":
			"export function selected<T>(value: T): T { return value; } export const other = 2;",
		"target.ts":
			'export { selected as publicName, selected, other } from "./source";\n',
		"consumer.ts":
			'import { publicName } from "./target"; export const result = publicName(8);',
	});
	expect(plan.result.errors).toEqual([]);
	expect(after("target.ts")).toContain("selected as publicName");
	expect(after("target.ts")).toContain('other } from "./source"');
	expect(after("target.ts")).not.toContain('selected, other } from "./source"');
	expect(
		(await executeMoveDeclaration({ ...options, verify: true }, project))
			.success
	).toBe(true);
	expect((await import(fixture.path("consumer.ts"))).result).toBe(8);
});

test("[BDD:MDEC-003] default and namespace dependencies retain binding identities after rebasing", async () => {
	const { fixture, project, options, plan, after } = await planned(
		{
			"source.ts":
				'import primary, { helper as named } from "./dep";\nimport * as namespace from "./dep";\nexport function selected() { return primary() + named() + namespace.helper(); }',
			"dep.ts":
				"export default function primary() { return 1; } export function helper() { return 2; }",
		},
		"nested/target.ts"
	);
	expect(plan.result.errors).toEqual([]);
	expect(after("nested/target.ts")).toContain(
		'import primary, { helper as named } from "../dep";'
	);
	expect(after("nested/target.ts")).toContain(
		'import * as namespace from "../dep";'
	);
	expect(
		(await executeMoveDeclaration({ ...options, verify: true }, project))
			.success
	).toBe(true);
	expect((await import(options.target)).selected()).toBe(5);
	expect(await Bun.file(fixture.path("dep.ts")).text()).toBe(
		"export default function primary() { return 1; } export function helper() { return 2; }"
	);
});

test("[BDD:MDEC-002,MDEC-003] explicit type import attributes survive dependency transfer", async () => {
	const { project, options, plan, after } = await planned(
		{
			"source.ts":
				'import type { /* contract */ Contract as Input } from "./dep" with { "resolution-mode": "import" };\nexport interface selected<T extends Input> { value: T }',
			"dep.ts": "export interface Contract { name: string }",
		},
		"nested/target.ts"
	);
	expect(plan.result.errors).toEqual([]);
	expect(after("nested/target.ts")).toContain(
		'import type { /* contract */ Contract as Input } from "../dep" with { "resolution-mode": "import" };'
	);
	expect(
		(await executeMoveDeclaration({ ...options, verify: true }, project))
			.success
	).toBe(true);
});

for (const extension of ["ts", "mts", "tsx"] as const) {
	test(`[BDD:MDEC-001,MDEC-004,MDEC-005] emitted Node ESM imports resolve after moving into .${extension}`, async () => {
		const source =
			"export function selected<T>(value: T): T { return value; }\nexport function remaining() { return selected(7); }\n";
		const fixture = await makeProject({
			name: "declaration-node-esm",
			outsideRepo: true,
			files: {
				"package.json": '{"type":"module"}',
				"source.ts": source,
				"consumer.ts":
					'import { selected } from "./source.js"; import { remaining } from "./source.js"; export const result = [selected(3), remaining()];',
			},
			tsconfig: {
				compilerOptions: {
					module: "NodeNext",
					moduleResolution: "NodeNext",
					target: "ES2022",
					jsx: "preserve",
					strict: true,
					types: [],
					outDir: "dist",
				},
				include: ["**/*.ts", "**/*.mts", "**/*.tsx"],
			},
		});
		const target = fixture.path(`nested/target.${extension}`);
		const outcome = await executeMoveDeclaration(
			{
				file: fixture.path("source.ts"),
				target,
				position: source.indexOf("selected"),
				verify: true,
			},
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(outcome.result?.errors).toEqual([]);
		expect(outcome.success).toBe(true);
		const emittedExtension = { ts: "js", mts: "mjs", tsx: "jsx" }[extension];
		expect(await Bun.file(fixture.path("source.ts")).text()).toContain(
			`./nested/target.${emittedExtension}`
		);
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toContain(
			`./nested/target.${emittedExtension}`
		);
		const compiler = Bun.spawn(
			[
				process.execPath,
				path.resolve("node_modules/typescript/bin/tsc"),
				"-p",
				fixture.path("tsconfig.json"),
			],
			{ stdout: "pipe", stderr: "pipe" }
		);
		const output = await new Response(compiler.stdout).text();
		const errors = await new Response(compiler.stderr).text();
		expect(await compiler.exited, output + errors).toBe(0);
		// Node does not load .jsx; Bun resolves the unchanged emitted JSX format.
		const runtime = extension === "tsx" ? process.execPath : "node";
		const run = Bun.spawn(
			[
				runtime,
				"--input-type=module",
				"-e",
				"const value = await import(process.argv[1]); console.log(JSON.stringify(value.result));",
				fixture.path("dist/consumer.js"),
			],
			{ stdout: "pipe", stderr: "pipe" }
		);
		const actual = await new Response(run.stdout).text();
		const runtimeErrors = await new Response(run.stderr).text();
		expect(await run.exited, runtimeErrors).toBe(0);
		expect(JSON.parse(actual)).toEqual([3, 7]);
	});
}
