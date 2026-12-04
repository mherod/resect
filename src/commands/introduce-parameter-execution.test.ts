import { afterEach, expect, test } from "bun:test";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeIntroduceParameter } from "./introduce-parameter.ts";
import { planIntroduceParameter } from "./introduce-parameter-plan.ts";
import {
	INTRODUCTION_FILES,
	INTRODUCTION_SOURCE,
	makeParameterIntroductionFixture,
} from "./introduce-parameter-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

test("[BDD:IPAR-001,IPAR-014,IPAR-015] real verification and journal cover the selected expression and every caller", async () => {
	const { fixture, project, options } =
		await makeParameterIntroductionFixture(true);
	const preview = await executeIntroduceParameter(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(preview.success).toBe(true);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	const applied = await executeIntroduceParameter(
		{ ...options, verify: true, journal: true },
		project
	);
	expect(applied.success).toBe(true);
	expect(applied.delta?.newErrors).toEqual([]);
	expect(applied.journalEntry?.command).toBe("introduce-parameter");
	expect(applied.journalEntry?.args).toMatchObject({
		file: "source.ts",
		name: "rate",
		start: options.start,
		end: options.end,
	});
	expect(
		applied.journalEntry?.modifiedFiles.map((file) => file.path).sort()
	).toEqual(["consumer.ts", "source.ts"]);
	const changed = await Bun.file(options.file).text();
	await Bun.write(options.file, `${changed}// later edit\n`);
	const conflict: unknown = await undoJournalOperation(fixture.dir, {
		id: applied.journalEntry?.id,
	}).catch((error: unknown) => error);
	expect(conflict).toBeInstanceOf(Error);
	expect(await Bun.file(options.file).text()).toBe(`${changed}// later edit\n`);
	await Bun.write(options.file, changed);
	await undoJournalOperation(fixture.dir, { id: applied.journalEntry?.id });
	for (const [file, original] of Object.entries(INTRODUCTION_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(original);
	}
});

for (const git of [false, true]) {
	for (const failure of ["write", "diagnostic"] as const) {
		test(`[BDD:IPAR-012] ${failure} failure restores every source with git=${git}`, async () => {
			const { fixture, project, options } =
				await makeParameterIntroductionFixture(git);
			let injected = false;
			setRuntime({
				...bunRuntime,
				fs: {
					...bunRuntime.fs,
					writeFile: async (file, content) => {
						const inject = file === options.file && !injected;
						if (inject) {
							injected = true;
						}
						await bunRuntime.fs.writeFile(
							file,
							inject && failure === "diagnostic"
								? `${content}\nconst invalid: number = 'bad';\n`
								: content
						);
						if (inject && failure === "write") {
							throw new Error(
								"introduced parameter write failed after publication"
							);
						}
					},
				},
			});
			const outcome = await executeIntroduceParameter(
				{ ...options, verify: failure === "diagnostic", journal: git },
				project
			).catch((error: unknown) => error);
			expect(outcome).toMatchObject({ rolledBack: true });
			for (const [file, original] of Object.entries(INTRODUCTION_FILES)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(original);
			}
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		});
	}
}

test("[BDD:IPAR-011,IPAR-013] dirty refusal and forced verification failure preserve user edits", async () => {
	const { fixture, project, options } =
		await makeParameterIntroductionFixture(true);
	await Bun.write(options.file, `${INTRODUCTION_SOURCE}// user edit\n`);
	expect((await executeIntroduceParameter(options, project)).blocked).toBe(
		true
	);
	let injected = false;
	setRuntime({
		...bunRuntime,
		fs: {
			...bunRuntime.fs,
			writeFile: async (file, content) => {
				if (file === options.file && !injected) {
					injected = true;
					await bunRuntime.fs.writeFile(
						file,
						`${content}\nconst invalid: number = 'bad';\n`
					);
				} else {
					await bunRuntime.fs.writeFile(file, content);
				}
			},
		},
	});
	const outcome = await executeIntroduceParameter(
		{ ...options, force: true, verify: true },
		project
	);
	expect(outcome.success).toBe(false);
	expect(outcome.worktreeDirtyRollbackDisabled).toBe(true);
	expect(outcome.rolledBack).toBe(false);
	expect(await Bun.file(options.file).text()).toContain("rate: number");
	expect(await Bun.file(options.file).text()).toContain("// user edit");
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
		INTRODUCTION_FILES["keep.txt"]
	);
});

test("[BDD:IPAR-008,IPAR-010] disposable worker preserves exact preview and compact application proofs", async () => {
	const { project, options } = await makeParameterIntroductionFixture();
	const args: Parameters<typeof planIntroduceParameter> = [
		options.file,
		options.name,
		options.start,
		options.end,
		project,
	];
	const local = await planIntroduceParameter(...args);
	const preview = await runMutationPlanning({
		kind: "introduce-parameter",
		args,
		previewOnly: true,
	});
	const application = await runMutationPlanning({
		kind: "introduce-parameter",
		args,
		compactWrites: true,
	});
	expect(local.result.success).toBe(true);
	expect(preview.result).toEqual(local.result);
	expect(application.result).toEqual(local.result);
	expect(preview.writes).toEqual([]);
	expect(preview.scope).toBeUndefined();
	expect(application.scope?.compilerContext).toEqual(
		local.scope?.compilerContext
	);
	await applyModuleMutationPlan(application);
	expect(application.result.success).toBe(true);
});
