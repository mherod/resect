import { afterEach, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { loadProjectDirect } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { executeMoveDeclaration } from "./move-declaration.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

const files = {
	"source.ts":
		"export function selected<T>(value: T): T { return value; }\nexport function remaining() { return selected(7); }\n",
	"consumer.ts":
		'import { selected } from "./source"; export const result = selected(3);\n',
	"keep.txt": "unrelated\n",
};

async function fixtureFor(git = false) {
	const fixture = await makeProject({
		name: "declaration-execution",
		outsideRepo: true,
		git,
		tsconfig: "bundler",
		files,
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const options = {
		file: fixture.path("source.ts"),
		target: fixture.path("nested/target.ts"),
		position: files["source.ts"].indexOf("selected"),
		verify: false,
	};
	return { fixture, project, options };
}

test("[BDD:MDEC-001,MDEC-005,MDEC-011] real verification applies exactly the preview and preserves observable results", async () => {
	const { fixture, project, options } = await fixtureFor();
	const preview = await executeMoveDeclaration(
		{ ...options, dryRun: true },
		project
	);
	expect(preview.success).toBe(true);
	expect(await Bun.file(options.target).exists()).toBe(false);
	const outcome = await executeMoveDeclaration(
		{ ...options, verify: true },
		project
	);
	expect(outcome.success).toBe(true);
	expect(outcome.delta?.newErrors).toEqual([]);
	expect(outcome.result?.edits).toEqual(preview.result?.edits);
	for (const name of ["source.ts", "consumer.ts", "nested/target.ts"]) {
		const file = fixture.path(name);
		const before = name in files ? files[name as keyof typeof files] : "";
		expect(await Bun.file(file).text()).toBe(
			applyStructuredEdits(
				before,
				preview.result?.edits.filter((edit) => edit.file === file) ?? []
			)
		);
	}
	expect((await import(fixture.path("consumer.ts"))).result).toBe(3);
	expect((await import(fixture.path("source.ts"))).remaining()).toBe(7);
});

for (const change of [
	"source",
	"destination",
	"configuration",
	"membership",
	"package",
	"ancestor",
	"unreadable",
] as const) {
	test(`[BDD:MDEC-013] refuses stale ${change} before any planned write`, async () => {
		const { fixture, project, options } = await fixtureFor();
		const plan = await planMoveDeclaration(
			options.file,
			options.target,
			options.position,
			project
		);
		expect(plan.result.success).toBe(true);
		if (change === "source") {
			await Bun.write(options.file, `${files["source.ts"]}// later\n`);
		}
		if (change === "destination") {
			await Bun.write(options.target, "export const later = 1;\n");
		}
		if (change === "configuration") {
			await Bun.write(
				fixture.path("tsconfig.json"),
				'{"compilerOptions":{"module":"CommonJS"},"include":["**/*.ts"]}'
			);
		}
		if (change === "membership") {
			await Bun.write(fixture.path("new.ts"), "export const later = 1;");
		}
		if (change === "package") {
			await Bun.write(fixture.path("nested/package.json"), '{"type":"module"}');
		}
		if (change === "ancestor") {
			await mkdir(fixture.path("nested"));
		}
		if (change === "unreadable") {
			setRuntime({
				...bunRuntime,
				fs: {
					...bunRuntime.fs,
					readFile: async (file) => {
						if (file === fixture.path("consumer.ts")) {
							throw new Error("consumer became unreadable");
						}
						return bunRuntime.fs.readFile(file);
					},
				},
			});
		}
		const sourceBefore = await Bun.file(options.file).text();
		const consumerBefore = await Bun.file(fixture.path("consumer.ts")).text();
		await applyModuleMutationPlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.code).toBe("StaleSource");
		expect(await Bun.file(options.file).text()).toBe(sourceBefore);
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
			consumerBefore
		);
		expect(await Bun.file(options.target).exists()).toBe(
			change === "destination"
		);
	});
}

test("[BDD:MDEC-013] a changed external type resolution refuses all writes", async () => {
	const source =
		'import type { Contract } from "external"; export interface selected extends Contract {}';
	const fixture = await makeProject({
		name: "declaration-stale-resolution",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": source,
			"node_modules/external/package.json": '{"types":"./one.d.ts"}',
			"node_modules/external/one.d.ts":
				"export interface Contract { name: string }",
			"node_modules/external/two.d.ts":
				"export interface Contract { name: string }",
		},
	});
	const target = fixture.path("target.ts");
	const plan = await planMoveDeclaration(
		fixture.path("source.ts"),
		target,
		source.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.success).toBe(true);
	await Bun.write(
		fixture.path("node_modules/external/package.json"),
		'{"types":"./two.d.ts"}'
	);
	await applyModuleMutationPlan(plan);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.code).toBe("StaleSource");
	expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(target).exists()).toBe(false);
});

test("[BDD:MDEC-014,MDEC-015] journal undo restores modified files and removes a created destination", async () => {
	const { fixture, project, options } = await fixtureFor(true);
	const result = await executeMoveDeclaration(
		{ ...options, journal: true },
		project
	);
	expect(result.success).toBe(true);
	expect(
		result.journalEntry?.modifiedFiles.map((file) => file.path).sort()
	).toEqual(["consumer.ts", "nested/target.ts", "source.ts"]);
	const appliedTarget = await Bun.file(options.target).text();
	const laterTarget = `${appliedTarget}// later user edit\n`;
	await Bun.write(options.target, laterTarget);
	const refusedUndo: unknown = await undoJournalOperation(fixture.dir, {
		id: result.journalEntry?.id,
	}).catch((error: unknown) => error);
	expect(refusedUndo).toBeInstanceOf(Error);
	expect(await Bun.file(options.target).text()).toBe(laterTarget);
	await Bun.write(options.target, appliedTarget);
	await undoJournalOperation(fixture.dir, { id: result.journalEntry?.id });
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
	expect(await Bun.file(options.target).exists()).toBe(false);
});

const failVerification: MutationPipelineDependencies["runWithTypecheckGuard"] =
	async (_project, apply) => ({
		result: await apply(),
		delta: {
			success: false,
			errorsBefore: [],
			errorsAfter: ["closing diagnostic"],
			newErrors: ["closing diagnostic"],
			fixedErrors: [],
			verificationIncomplete: false,
		},
	});

test("[BDD:MDEC-016] failed closing verification restores prior contents and new-file absence", async () => {
	const { fixture, project, options } = await fixtureFor(true);
	const result = await executeMoveDeclaration(
		{ ...options, verify: true, journal: true },
		project,
		{ dependencies: { runWithTypecheckGuard: failVerification } }
	);
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(true);
	expect(result.delta?.newErrors).toEqual(["closing diagnostic"]);
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
	expect(await Bun.file(options.target).exists()).toBe(false);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

for (const git of [false, true]) {
	test(`[BDD:MDEC-016] write failures settle a delayed new-file write before recovery (git=${git})`, async () => {
		const { fixture, project, options } = await fixtureFor(git);
		let failed = false;
		let destinationFinished = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					if (file === options.target && !destinationFinished) {
						await new Promise<void>((resolve) => setTimeout(resolve, 20));
						await bunRuntime.fs.writeFile(file, content);
						destinationFinished = true;
						return;
					}
					await bunRuntime.fs.writeFile(file, content);
					if (file === options.file && !failed) {
						failed = true;
						throw new Error("injected declaration write failure");
					}
				},
			},
		});
		const failure: unknown = await executeMoveDeclaration(
			{ ...options, journal: git },
			project
		).catch((error: unknown) => error);
		expect(destinationFinished).toBe(true);
		expect(failure).toMatchObject({
			rolledBack: true,
			rollbackAttempted: true,
		});
		expect(failure instanceof Error && failure.message).toContain(
			"injected declaration write failure"
		);
		for (const [name, content] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(content);
		}
		expect(await Bun.file(options.target).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

for (const closing of [false, true]) {
	test(`[BDD:MDEC-016] compiler exceptions leave complete prior file state (closing=${closing})`, async () => {
		const { fixture, project, options } = await fixtureFor(true);
		const failure: unknown = await executeMoveDeclaration(
			{ ...options, verify: true, journal: true },
			project,
			{
				dependencies: {
					runWithTypecheckGuard: async (_project, apply) => {
						if (closing) {
							await apply();
						}
						throw new Error("injected declaration compiler failure");
					},
				},
			}
		).catch((error: unknown) => error);
		expect(failure instanceof Error && failure.message).toContain(
			"injected declaration compiler failure"
		);
		if (closing) {
			expect(failure).toMatchObject({
				rolledBack: true,
				rollbackAttempted: true,
			});
		}
		for (const [name, content] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(content);
		}
		expect(await Bun.file(options.target).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

test("[BDD:MDEC-016] forced dirty execution retains user edits and reports disabled recovery", async () => {
	const { fixture, project, options } = await fixtureFor(true);
	await Bun.write(options.file, `${files["source.ts"]}// user source change\n`);
	await Bun.write(fixture.path("keep.txt"), "pending human work\n");
	expect((await executeMoveDeclaration(options, project)).blocked).toBe(true);
	const result = await executeMoveDeclaration(
		{ ...options, force: true, verify: true },
		project,
		{ dependencies: { runWithTypecheckGuard: failVerification } }
	);
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(false);
	expect(result.worktreeDirtyRollbackDisabled).toBe(true);
	expect(await Bun.file(options.target).text()).toContain(
		"export function selected"
	);
	expect(await Bun.file(options.file).text()).toContain(
		"// user source change"
	);
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
		"pending human work\n"
	);
});

for (const dirty of [false, true]) {
	test(`[BDD:MDEC-016] thrown writes report actual failed or disabled recovery (dirty=${dirty})`, async () => {
		const { fixture, project, options } = await fixtureFor(true);
		if (dirty) {
			await Bun.write(fixture.path("keep.txt"), "pending human work\n");
		}
		let originalWriteFailed = false;
		let sourceRestoreAttempted = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					if (file === options.file && originalWriteFailed) {
						sourceRestoreAttempted = true;
						throw new Error("injected restoration failure");
					}
					await bunRuntime.fs.writeFile(file, content);
					if (file === options.file) {
						originalWriteFailed = true;
						throw new Error("original declaration write failure");
					}
				},
			},
		});
		const failure: unknown = await executeMoveDeclaration(
			{ ...options, force: dirty, journal: !dirty },
			project
		).catch((error: unknown) => error);
		expect(failure).toMatchObject({
			rolledBack: false,
			rollbackAttempted: !dirty,
			worktreeDirtyRollbackDisabled: dirty,
		});
		expect(failure instanceof Error && failure.message).toContain(
			"original declaration write failure"
		);
		expect(sourceRestoreAttempted).toBe(!dirty);
		expect(await Bun.file(options.file).text()).not.toContain(
			"export function selected"
		);
		expect(await Bun.file(options.target).exists()).toBe(dirty);
		if (!dirty) {
			expect(failure instanceof Error && failure.message).toContain(
				"Rollback failed"
			);
			expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
				files["consumer.ts"]
			);
		}
		expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
			dirty ? "pending human work\n" : files["keep.txt"]
		);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

test("[BDD:MDEC-011,MDEC-013] disposable worker replies preserve compact new-file application and exact preview parity", async () => {
	const { project, options } = await fixtureFor();
	const args: Parameters<typeof planMoveDeclaration> = [
		options.file,
		options.target,
		options.position,
		project,
	];
	const local = await planMoveDeclaration(...args);
	const preview = await runMutationPlanning({
		kind: "move-declaration",
		args,
		previewOnly: true,
	});
	const application = await runMutationPlanning({
		kind: "move-declaration",
		args,
		compactWrites: true,
	});
	expect(preview.result).toEqual(local.result);
	expect(application.result).toEqual(local.result);
	expect(preview.writes).toEqual([]);
	expect(preview.inputs).toBeUndefined();
	expect(preview.scope).toBeUndefined();
	expect(application.writes.every((write) => write.content === undefined)).toBe(
		true
	);
	expect(
		application.writes.find((write) => write.file === options.target)
			?.expectedAbsent
	).toBe(true);
	expect(Object.keys(application.result.edits[0] ?? {})).not.toContain("line");
	await applyModuleMutationPlan(application);
	expect(application.result.success).toBe(true);
	expect(await Bun.file(options.target).text()).toContain(
		"export function selected"
	);
});
