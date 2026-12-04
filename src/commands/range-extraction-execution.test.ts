import { afterEach, describe, expect, test } from "bun:test";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { runMutationPlanning } from "./mutation-planning.ts";
import {
	RANGE_EXTRACTION_CASES,
	type RangeExtractionResult,
} from "./range-extraction-test-helpers.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

const failingVerification: MutationPipelineDependencies["runWithTypecheckGuard"] =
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

for (const extraction of RANGE_EXTRACTION_CASES) {
	describe(extraction.command, () => {
		const {
			execute: executeExtraction,
			plan: planExtraction,
			makeFixture: makeExtractionFixture,
			files: fixtureFiles,
			source,
		} = extraction;

		test("[BDD:EFUN-002,EFUN-004,ETYP-006,LCON-003] real before/after verification preserves observable results", async () => {
			const { fixture, project, options } = await makeExtractionFixture();
			const result = await executeExtraction(
				{ ...options, verify: true },
				project
			);
			expect(result.success).toBe(true);
			expect(result.delta?.newErrors).toEqual([]);
			expect((await import(fixture.path("consumer.ts"))).result).toBe(
				extraction.result
			);
		});

		test("[BDD:EFUN-013,EFUN-014,ETYP-013,ETYP-014,LCON-013,LCON-014] preview writes no history and undo rejects later edits before exact restoration", async () => {
			const { fixture, project, options } = await makeExtractionFixture(true);
			const preview = await executeExtraction(
				{ ...options, dryRun: true, journal: true },
				project
			);
			expect(preview.success).toBe(true);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
			const applied = await executeExtraction(
				{ ...options, journal: true },
				project
			);
			expect(applied.success).toBe(true);
			expect(applied.journalEntry?.command).toBe(extraction.command);
			expect(applied.journalEntry?.args).toMatchObject({
				file: "source.ts",
				name: options.name,
				start: options.start,
				end: options.end,
			});
			expect(
				applied.journalEntry?.modifiedFiles.map((file) => file.path)
			).toEqual(["source.ts"]);
			const content = await Bun.file(options.file).text();
			await Bun.write(options.file, `${content}// later user edit\n`);
			const refused: unknown = await undoJournalOperation(fixture.dir, {
				id: applied.journalEntry?.id,
			}).catch((error: unknown) => error);
			expect(refused).toBeInstanceOf(Error);
			expect(await Bun.file(options.file).text()).toBe(
				`${content}// later user edit\n`
			);
			await Bun.write(options.file, content);
			await undoJournalOperation(fixture.dir, { id: applied.journalEntry?.id });
			for (const [file, before] of Object.entries(fixtureFiles)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(before);
			}
		});

		for (const git of [false, true]) {
			test(`[BDD:EFUN-011,ETYP-011,LCON-011] closing verification failure restores original bytes (git=${git})`, async () => {
				const { fixture, project, options } = await makeExtractionFixture(git);
				const result = await executeExtraction(
					{ ...options, verify: true, journal: git },
					project,
					{ dependencies: { runWithTypecheckGuard: failingVerification } }
				);
				expect(result.success).toBe(false);
				expect(result.rolledBack).toBe(true);
				expect(result.delta?.newErrors).toEqual(["closing diagnostic"]);
				expect(await Bun.file(options.file).text()).toBe(source);
				expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
			});

			test(`[BDD:EFUN-011,ETYP-011,LCON-011] a write that fails after changing the file restores it (git=${git})`, async () => {
				const { fixture, project, options } = await makeExtractionFixture(git);
				let failed = false;
				setRuntime({
					...bunRuntime,
					fs: {
						...bunRuntime.fs,
						writeFile: async (file, content) => {
							await bunRuntime.fs.writeFile(file, content);
							if (file === options.file && !failed) {
								failed = true;
								throw new Error("injected extraction write failure");
							}
						},
					},
				});
				const failure: unknown = await executeExtraction(
					{ ...options, journal: git },
					project
				).catch((error: unknown) => error);
				expect(failure).toMatchObject({
					rolledBack: true,
					rollbackAttempted: true,
				});
				expect(failure instanceof Error && failure.message).toContain(
					"injected extraction write failure"
				);
				expect(await Bun.file(options.file).text()).toBe(source);
				expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
			});
		}

		for (const closing of [false, true]) {
			test(`[BDD:EFUN-011,ETYP-011,LCON-011] compiler exceptions leave original bytes and no history (closing=${closing})`, async () => {
				const { fixture, project, options } = await makeExtractionFixture(true);
				const failure: unknown = await executeExtraction(
					{ ...options, verify: true, journal: true },
					project,
					{
						dependencies: {
							runWithTypecheckGuard: async (_project, apply) => {
								if (closing) {
									await apply();
								}
								throw new Error("injected extraction compiler failure");
							},
						},
					}
				).catch((error: unknown) => error);
				expect(failure instanceof Error && failure.message).toContain(
					"injected extraction compiler failure"
				);
				if (closing) {
					expect(failure).toMatchObject({
						rolledBack: true,
						rollbackAttempted: true,
					});
				}
				expect(await Bun.file(options.file).text()).toBe(source);
				expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
			});
		}

		test("[BDD:EFUN-010,EFUN-012,ETYP-010,ETYP-012,LCON-010,LCON-012] dirty execution requires force and never discards user edits on failure", async () => {
			const { fixture, project, options } = await makeExtractionFixture(true);
			await Bun.write(options.file, `${source}// user source edit\n`);
			await Bun.write(fixture.path("keep.txt"), "pending human work\n");
			expect((await executeExtraction(options, project)).blocked).toBe(true);
			const result = await executeExtraction(
				{ ...options, force: true, verify: true },
				project,
				{ dependencies: { runWithTypecheckGuard: failingVerification } }
			);
			expect(result.success).toBe(false);
			expect(result.rolledBack).toBe(false);
			expect(result.worktreeDirtyRollbackDisabled).toBe(true);
			expect(await Bun.file(options.file).text()).toContain(
				extraction.appliedMarker
			);
			expect(await Bun.file(options.file).text()).toContain(
				"// user source edit"
			);
			expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
				"pending human work\n"
			);
		});

		test("[BDD:EFUN-007,EFUN-009,ETYP-007,ETYP-008,ETYP-009,LCON-007,LCON-008,LCON-009] disposable worker preserves compact typed plans and exact preview/application parity", async () => {
			const { project, options } = await makeExtractionFixture();
			const args: Parameters<typeof planExtraction> = [
				options.file,
				options.name,
				options.start,
				options.end,
				project,
			];
			const local = await planExtraction(...args);
			const workerPlan = async (previewOnly: boolean) => {
				const job = { args, previewOnly, compactWrites: !previewOnly };
				if (extraction.command === "extract-type") {
					return runMutationPlanning({ ...job, kind: "extract-type" });
				}
				if (extraction.command === "extract-constant") {
					return runMutationPlanning({ ...job, kind: "extract-constant" });
				}
				return runMutationPlanning({ ...job, kind: "extract-function" });
			};
			const preview = await workerPlan(true);
			const application = await workerPlan(false);
			expect(local.result.success).toBe(true);
			expect(preview.result).toEqual(local.result);
			expect(application.result).toEqual(local.result);
			expect(preview.writes).toEqual([]);
			expect(preview.inputs).toBeUndefined();
			expect(preview.scope).toBeUndefined();
			expect(application.scope?.compilerContext).toEqual(
				local.scope?.compilerContext
			);
			expect(
				application.writes.every((write) => write.content === undefined)
			).toBe(true);
			expect(Object.keys(application.result.edits[0] ?? {})).not.toContain(
				"line"
			);
			await applyModuleMutationPlan<RangeExtractionResult>(application);
			expect(application.result.success).toBe(true);
			expect(await Bun.file(options.file).text()).toBe(
				applyStructuredEdits(source, local.result.edits)
			);
		});
	});
}
