import { expect, test } from "bun:test";
import path from "node:path";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import { loadProjectDirect } from "../core/project.ts";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import {
	executeMoveDeclaration,
	type MoveDeclarationResult,
} from "../index.ts";
import { moveDeclarationTool } from "../mcp-tools/mutating.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

type GroupJson = Omit<MoveDeclarationResult, "edits"> & {
	edits: SerializedEdit[];
};

async function groupPreview(
	source: string,
	names: string[],
	target = "",
	files: Record<string, string> = {},
	git = false
) {
	const fixture = await makeProject({
		name: "declaration-group",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files: {
			"source.ts": source,
			...(target ? { "target.ts": target } : {}),
			...files,
		},
	});
	const options = {
		file: fixture.path("source.ts"),
		target: fixture.path("target.ts"),
		position: source.indexOf("function selected") + "function ".length,
		additionalPositions: names.map((name) => source.indexOf(name)),
		dryRun: true,
		verify: false,
	};
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const outcome = await executeMoveDeclaration(options, project);
	const after = (name: string, before: string) =>
		applyStructuredEdits(
			before,
			outcome.result?.edits.filter(
				(edit) => edit.file === fixture.path(name)
			) ?? []
		);
	return { fixture, options, project, outcome, after };
}

test("[BDD:MDEC-021,MDEC-022] an explicit group moves a constant helper and result type while retaining source access", async () => {
	const source =
		"const helper = 7;\ninterface Result { value: number }\nexport function selected(): Result { return { value: helper }; }\nexport function remaining() { return helper; }";
	const { outcome, after } = await groupPreview(source, ["helper", "Result"]);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success).toBe(true);
	expect(after("target.ts", "")).toContain("export const helper = 7;");
	expect(after("target.ts", "")).toContain("interface Result");
	expect(after("target.ts", "")).not.toContain("export interface Result");
	expect(after("source.ts", source)).toContain(
		'import { helper } from "./target"'
	);
	expect(after("source.ts", source)).toContain("function remaining()");
	expect(outcome.result?.dependencyGroup).toMatchObject({
		importBacks: [{ name: "helper", typeOnly: false }],
		exports: expect.arrayContaining([
			{ name: "helper", added: true, reason: "source-reference" },
			{ name: "selected", added: false, reason: "original" },
		]),
	});
});

test("[BDD:MDEC-021] a mutually recursive group keeps its unshared helper private", async () => {
	const source =
		"function helper(n: number): number { return n ? selected(n - 1) : 0; }\nexport function selected(n: number): number { return helper(n); }";
	const { outcome, after } = await groupPreview(source, ["helper"]);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.success).toBe(true);
	expect(after("target.ts", "")).toContain("function helper(");
	expect(after("target.ts", "")).not.toContain("export function helper");
});

test("[BDD:MDEC-020,MDEC-023] an incomplete selection reports its exact required closure without moving it", async () => {
	const source =
		"const helper = 7;\nexport function selected() { return helper; }";
	const { outcome, fixture } = await groupPreview(source, []);
	expect(outcome.success).toBe(false);
	expect(outcome.result).toMatchObject({
		dependencyGroup: {
			declarations: [
				{ name: "helper", position: source.indexOf("helper"), selected: false },
				{
					name: "selected",
					position: source.indexOf("selected"),
					selected: true,
				},
			],
		},
	});
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(fixture.path("target.ts")).exists()).toBe(false);
});

test("[BDD:MDEC-023] a collision in any explicitly selected member refuses the whole group", async () => {
	const source =
		"function helper() { return 7; }\nexport function selected() { return helper(); }";
	const { outcome } = await groupPreview(
		source,
		["helper"],
		"const helper = 1; export {};\n"
	);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.errors[0]?.code).toBe("NameConflict");
	expect(outcome.result?.edits).toEqual([]);
});

test("[BDD:MDEC-021,MDEC-022] mixed groups preserve comments, order, import aliases and consumers in an existing destination", async () => {
	const source = [
		'import { value as local, type Value, retained } from "./dependency";',
		"/** Shared shape. */",
		"export interface Result { value: Value }",
		"export function remaining(): Result { return { value: retained }; }",
		"// Private implementation.",
		"function helper(): Value { return local; }",
		"export function selected(): Result { return { value: helper() }; }",
	].join("\n");
	const consumer =
		'import { selected as run, type Result as Shape, remaining } from "./source"; export const result: Shape = run(); export { remaining };';
	const barrel =
		'export { selected as run, type Result as Shape, remaining } from "./source";';
	const target =
		'import { value as local } from "./dependency"; export function existing() { return local; }\n';
	const { outcome, after } = await groupPreview(
		source,
		["Result", "helper"],
		target,
		{
			"dependency.ts":
				"export type Value = number; export const value = 7; export const retained = 9;",
			"consumer.ts": consumer,
			"barrel.ts": barrel,
		}
	);
	expect(outcome.result?.errors).toEqual([]);
	const destination = after("target.ts", target);
	expect(destination.indexOf("/** Shared shape. */")).toBeLessThan(
		destination.indexOf("// Private implementation.")
	);
	expect(destination.indexOf("function helper")).toBeLessThan(
		destination.indexOf("function selected")
	);
	expect(destination.match(/value as local/gu)).toHaveLength(1);
	expect(destination).not.toContain("export function helper");
	expect(after("source.ts", source)).toContain(
		'import type { Result } from "./target"'
	);
	expect(after("source.ts", source)).not.toContain("value as local");
	expect(after("consumer.ts", consumer)).toContain('from "./target"');
	expect(after("consumer.ts", consumer)).toContain("selected as run");
	expect(after("consumer.ts", consumer)).toContain("type Result as Shape");
	expect(after("barrel.ts", barrel)).toContain("selected as run");
	expect(outcome.result?.dependencyGroup?.imports).toEqual([
		{
			specifier: "./dependency",
			locals: ["local", "Value"],
			retained: ["retained"],
		},
	]);
});

test("[BDD:MDEC-020] closure follows binding identity and transitive dependencies, not shadowed names", async () => {
	const source =
		"const leaf = 1;\nfunction helper() { return leaf; }\nexport function selected() { function leaf() { return 9; } return helper() + leaf(); }";
	const { outcome } = await groupPreview(source, ["helper"]);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.dependencyGroup?.declarations).toMatchObject([
		{ name: "leaf", selected: false, requiredBy: [source.indexOf("helper")] },
		{
			name: "helper",
			selected: true,
			requiredBy: [source.indexOf("selected")],
		},
		{ name: "selected", selected: true },
	]);
});

test("[BDD:MDEC-020] incomplete groups still distinguish transferred and retained imports", async () => {
	const source =
		'import { direct, retained } from "./dependency";\nfunction helper() { return retained; }\nexport function selected() { return direct + helper(); }';
	const { outcome } = await groupPreview(source, [], "", {
		"dependency.ts": "export const direct = 1; export const retained = 2;",
	});
	expect(outcome.success).toBe(false);
	expect(outcome.result?.dependencyGroup?.imports).toEqual([
		{ specifier: "./dependency", locals: ["direct"], retained: ["retained"] },
	]);
	expect(outcome.result?.edits).toEqual([]);
});

for (const consumer of [
	'import * as ns from "./source"; export const result = ns.selected();',
	'export * from "./source";',
]) {
	test(`[BDD:MDEC-023] unsupported group consumer refuses every member: ${consumer}`, async () => {
		const source =
			"function helper() { return 1; }\nexport function selected() { return helper(); }";
		const { outcome, fixture, options, project } = await groupPreview(
			source,
			["helper"],
			"",
			{ "consumer.ts": consumer }
		);
		expect(outcome.success).toBe(false);
		expect(outcome.result?.edits).toEqual([]);
		const forced = await executeMoveDeclaration(
			{ ...options, force: true, dryRun: false },
			project
		);
		expect(forced.success).toBe(false);
		expect(await Bun.file(options.file).text()).toBe(source);
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(consumer);
		expect(await Bun.file(options.target).exists()).toBe(false);
	});
}

test("[BDD:MDEC-023] a cycle introduced by any group member refuses the whole plan", async () => {
	const source =
		'import { value } from "./dependency";\nfunction helper() { return value(); }\nexport function selected() { return helper(); }';
	const { outcome } = await groupPreview(
		source,
		["helper"],
		"export const existing = 1;",
		{
			"dependency.ts":
				'import { existing } from "./target"; export function value() { return existing; }',
		}
	);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.errors[0]?.message).toContain("cycle");
	expect(outcome.result?.edits).toEqual([]);
});

for (const helper of [
	"let helper = 1;",
	"var helper = 1;",
	"const helper = Date.now();",
	"const helper = 1, other = 2;",
	"declare const helper: number;",
	"class helper {}",
]) {
	test(`[BDD:MDEC-023] unsupported or evaluation-sensitive group member is refused: ${helper}`, async () => {
		const source = `${helper}\nexport function selected() { return helper; }`;
		const { outcome, options, fixture } = await groupPreview(source, [
			"helper",
		]);
		expect(outcome.success).toBe(false);
		expect(outcome.result?.edits).toEqual([]);
		const forced = await executeMoveDeclaration(
			{ ...options, force: true },
			loadProjectDirect(fixture.path("tsconfig.json"))
		);
		expect(forced.success).toBe(false);
		expect(forced.result?.errors).toEqual(outcome.result?.errors);
		expect(await Bun.file(options.file).text()).toBe(source);
		expect(await Bun.file(options.target).exists()).toBe(false);
	});
}

test("[BDD:MDEC-023] duplicate declaration selection and call-site offsets are refused", async () => {
	const source =
		"function helper() { return 1; }\nexport function selected() { return helper(); }";
	const { outcome, options, fixture } = await groupPreview(source, [
		"helper",
		"helper",
	]);
	expect(outcome.result?.errors[0]?.code).toBe("InvalidPosition");
	const callSite = await executeMoveDeclaration(
		{ ...options, additionalPositions: [source.lastIndexOf("helper")] },
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(callSite.result?.errors[0]?.code).toBe("InvalidPosition");
});

const executableGroup = [
	"const helper = { value: 7 };",
	"interface Result { value: number }",
	"export function selected(): Result { return helper; }",
	"export function remaining() { return helper; }",
].join("\n");

test("[BDD:MDEC-021] escaped declaration names retain valid UTF-16 selection offsets", async () => {
	const source =
		"const helper = 7; export function \\u0073elected() { return helper; }";
	const fixture = await makeProject({
		name: "escaped-group",
		outsideRepo: true,
		tsconfig: "bundler",
		files: { "source.ts": source },
	});
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("target.ts"),
			position: source.indexOf("\\u0073") + 4,
			additionalPositions: [source.indexOf("helper")],
			dryRun: true,
		},
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.result?.movedDeclaration.name).toBe("selected");
});

test("[BDD:MDEC-021,MDEC-022] mutually dependent types move without evaluating unrelated source initialization", async () => {
	const source =
		"interface Helper { child?: Selected }\nexport interface Selected { helper: Helper }\nexport type Remaining = Helper;\nconsole.log('unrelated');";
	const fixture = await makeProject({
		name: "type-group",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": source,
			"consumer.ts":
				'import type { Selected as Public } from "./source"; export type Result = Public;',
		},
	});
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("target.ts"),
			position: source.indexOf("interface Selected") + "interface ".length,
			additionalPositions: [source.indexOf("Helper")],
			dryRun: true,
		},
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(outcome.result?.errors).toEqual([]);
	expect(outcome.result?.dependencyGroup?.importBacks).toEqual([
		{ name: "Helper", typeOnly: true },
	]);
	expect(outcome.result?.dependencyGroup?.exports).toContainEqual({
		name: "Helper",
		added: true,
		reason: "source-reference",
	});
	const after = applyStructuredEdits(
		source,
		outcome.result?.edits.filter(
			(edit) => edit.file === fixture.path("source.ts")
		) ?? []
	);
	expect(after).toContain("console.log('unrelated')");
	expect(after).toContain('import type { Helper } from "./target"');
});

test("[BDD:MDEC-023] an excluded consumer in the dependency chain prevents group movement", async () => {
	const source =
		"function helper() { return 7; } export function selected() { return helper(); }";
	const outside = 'export { selected } from "./source";';
	const fixture = await makeProject({
		name: "group-incomplete-inputs",
		outsideRepo: true,
		files: {
			"source.ts": source,
			"outside.ts": outside,
			"consumer.ts":
				'import { selected } from "./outside"; export const result = selected();',
		},
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				types: [],
			},
			files: ["source.ts", "consumer.ts"],
		},
	});
	const outcome = await executeMoveDeclaration(
		{
			file: fixture.path("source.ts"),
			target: fixture.path("consumer.ts"),
			position: source.indexOf("selected"),
			additionalPositions: [source.indexOf("helper")],
			force: true,
			verify: false,
		},
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.errors[0]?.code).toBe("IncompleteCoverage");
	expect(outcome.result?.edits).toEqual([]);
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(fixture.path("outside.ts")).text()).toBe(outside);
});
const groupConsumer =
	'import { selected } from "./source"; export const result = selected();';

test("[BDD:MDEC-011,MDEC-012,MDEC-020] dirty group previews are identical across CLI, MCP and the public library", async () => {
	const { fixture, options, project } = await groupPreview(
		executableGroup,
		["helper", "Result"],
		"",
		{ "consumer.ts": groupConsumer },
		true
	);
	const dirty = `${executableGroup}\n// pending user edit\n`;
	await Bun.write(options.file, dirty);
	const library = await executeMoveDeclaration(
		{ ...options, journal: true },
		project
	);
	expect(library.success).toBe(true);
	const cli = await fixture.runJson<GroupJson>([
		"move-declaration",
		options.file,
		options.target,
		"--position",
		String(options.position),
		...options.additionalPositions.flatMap((offset) => [
			"--with-position",
			String(offset),
		]),
		"--dry-run",
		"--no-verify",
		"--json",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<GroupJson>(
		await moveDeclarationTool({ ...options, dryRun: undefined, journal: true })
	);
	expect(mcp).toEqual(cli);
	expect(mcp.dependencyGroup).toEqual(library.result?.dependencyGroup);
	expect(mcp.edits).toEqual(
		serializeStructuredEdits(library.result?.edits ?? [], (file) =>
			path.relative(project.rootDir, file)
		)
	);
	expect(await Bun.file(options.file).text()).toBe(dirty);
	expect(await Bun.file(options.target).exists()).toBe(false);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:MDEC-011,MDEC-012,MDEC-021,MDEC-022] ${surface} applies the exact group preview and preserves shared object identity`, async () => {
		const { fixture, options, project, outcome, after } = await groupPreview(
			executableGroup,
			["helper", "Result"],
			"",
			{ "consumer.ts": groupConsumer }
		);
		expect(outcome.success).toBe(true);
		let applied: { success: boolean };
		if (surface === "cli") {
			applied = await fixture.runJson<MoveDeclarationResult>([
				"move-declaration",
				options.file,
				options.target,
				"--position",
				String(options.position),
				...options.additionalPositions.flatMap((offset) => [
					"--with-position",
					String(offset),
				]),
				"--no-verify",
				"--json",
			]);
		} else if (surface === "mcp") {
			applied = parseMcpTextPayload<MoveDeclarationResult>(
				await moveDeclarationTool({ ...options, dryRun: false })
			);
		} else {
			applied = await executeMoveDeclaration(
				{ ...options, dryRun: false },
				project
			);
		}
		expect(applied.success).toBe(true);
		for (const [name, before] of Object.entries({
			"source.ts": executableGroup,
			"target.ts": "",
			"consumer.ts": groupConsumer,
		})) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(
				after(name, before)
			);
		}
		const consumer = await import(fixture.path("consumer.ts"));
		const remaining = await import(options.file);
		expect(consumer.result).toEqual({ value: 7 });
		expect(remaining.remaining()).toBe(consumer.result);
	});
}

test("[BDD:MDEC-014,MDEC-015,MDEC-021] one journal entry records and undoes the entire group", async () => {
	const { fixture, options, project } = await groupPreview(
		executableGroup,
		["helper", "Result"],
		"",
		{ "consumer.ts": groupConsumer },
		true
	);
	const applied = await executeMoveDeclaration(
		{ ...options, dryRun: false, journal: true },
		project
	);
	expect(applied.success).toBe(true);
	expect(applied.journalEntry?.args.additionalPositions).toEqual(
		options.additionalPositions
	);
	expect(
		applied.journalEntry?.modifiedFiles.map((file) => file.path).sort()
	).toEqual(["consumer.ts", "source.ts", "target.ts"]);
	expect((await readOperationJournal(fixture.dir)).entries).toHaveLength(1);
	await undoJournalOperation(fixture.dir, { id: applied.journalEntry?.id });
	expect(await Bun.file(options.file).text()).toBe(executableGroup);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		groupConsumer
	);
	expect(await Bun.file(options.target).exists()).toBe(false);
});

test("[BDD:MDEC-016,MDEC-021] closing verification failure rolls back every group member and consumer", async () => {
	const { fixture, options, project } = await groupPreview(
		executableGroup,
		["helper", "Result"],
		"",
		{ "consumer.ts": groupConsumer },
		true
	);
	const applied = await executeMoveDeclaration(
		{ ...options, dryRun: false, verify: true, journal: true },
		project,
		{
			dependencies: {
				runWithTypecheckGuard: async (_project, apply) => ({
					result: await apply(),
					delta: {
						success: false,
						errorsBefore: [],
						errorsAfter: ["closing diagnostic"],
						newErrors: ["closing diagnostic"],
						fixedErrors: [],
						verificationIncomplete: false,
					},
				}),
			},
		}
	);
	expect(applied.success).toBe(false);
	expect(applied.rolledBack).toBe(true);
	expect(await Bun.file(options.file).text()).toBe(executableGroup);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		groupConsumer
	);
	expect(await Bun.file(options.target).exists()).toBe(false);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

test("[BDD:MDEC-011,MDEC-013,MDEC-021] worker group plans retain reports and reject an edited helper before writes", async () => {
	const { fixture, options, project } = await groupPreview(
		executableGroup,
		["helper", "Result"],
		"",
		{ "consumer.ts": groupConsumer }
	);
	const args: Parameters<typeof planMoveDeclaration> = [
		options.file,
		options.target,
		options.position,
		project,
		options.additionalPositions,
	];
	const local = await planMoveDeclaration(...args);
	const worker = await runMutationPlanning({
		kind: "move-declaration",
		args,
		compactWrites: true,
	});
	expect(worker.result).toEqual(local.result);
	const later = executableGroup.replace("value: 7", "value: 9");
	await Bun.write(options.file, later);
	await applyModuleMutationPlan(worker);
	expect(worker.result.success).toBe(false);
	expect(worker.result.errors[0]?.code).toBe("StaleSource");
	expect(await Bun.file(options.file).text()).toBe(later);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		groupConsumer
	);
	expect(await Bun.file(options.target).exists()).toBe(false);
});
