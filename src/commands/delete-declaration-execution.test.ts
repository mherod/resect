import { afterEach, describe, expect, test } from "bun:test";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeDeleteDeclaration } from "./delete-declaration.ts";
import {
	DELETION_FILES,
	DELETION_SOURCE,
	makeDeletionFixture,
} from "./delete-declaration-test-helpers.ts";
import { executeInlineConstant } from "./inline-constant.ts";
import {
	INLINING_FILES,
	INLINING_SOURCE,
	makeInliningFixture,
} from "./inline-constant-test-helpers.ts";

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

const POSITION_MUTATIONS = [
	{
		command: "delete-declaration",
		execute: executeDeleteDeclaration,
		makeFixture: makeDeletionFixture,
		source: DELETION_SOURCE,
		files: DELETION_FILES,
		removed: "function selected",
		result: 5,
	},
	{
		command: "inline-constant",
		execute: executeInlineConstant,
		makeFixture: makeInliningFixture,
		source: INLINING_SOURCE,
		files: INLINING_FILES,
		removed: "const selected",
		result: 20,
	},
] as const;

for (const mode of POSITION_MUTATIONS) {
	describe(mode.command, () => {
		const {
			command,
			execute: executePositionMutation,
			makeFixture,
			source,
			files,
		} = mode;
		test("[BDD:DDEL-001,DDEL-012,LINL-002,LINL-009] real before/after verification preserves retained behavior", async () => {
			const { fixture, options, project } = await makeFixture();
			const result = await executePositionMutation(
				{ ...options, verify: true },
				project
			);
			expect(result.success).toBe(true);
			expect(result.delta?.newErrors).toEqual([]);
			expect((await import(fixture.path("consumer.ts"))).result).toBe(
				mode.result
			);
		});

		test("[BDD:DDEL-014,DDEL-015,DDEL-016,LINL-015,LINL-017,LINL-018] optional history restores exact content and rejects later edits", async () => {
			const { fixture, options, project } = await makeFixture(true);
			const preview = await executePositionMutation(
				{ ...options, dryRun: true, journal: true },
				project
			);
			expect(preview.success).toBe(true);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
			const applied = await executePositionMutation(
				{ ...options, journal: true },
				project
			);
			expect(applied.success).toBe(true);
			expect(applied.journalEntry?.command).toBe(command);
			expect(applied.journalEntry?.args).toEqual({
				file: "source.ts",
				position: options.position,
			});
			expect(
				applied.journalEntry?.modifiedFiles.map((file) => file.path)
			).toEqual(["source.ts"]);
			const content = await Bun.file(options.file).text();
			await Bun.write(options.file, `${content}// later edit\n`);
			const rejected: unknown = await undoJournalOperation(fixture.dir, {
				id: applied.journalEntry?.id,
			}).catch((error: unknown) => error);
			expect(rejected).toBeInstanceOf(Error);
			expect(await Bun.file(options.file).text()).toBe(
				`${content}// later edit\n`
			);
			await Bun.write(options.file, content);
			await Bun.write(fixture.path("keep.txt"), "unrelated user edit\n");
			const unrelated: unknown = await undoJournalOperation(fixture.dir, {
				id: applied.journalEntry?.id,
			}).catch((error: unknown) => error);
			expect(unrelated instanceof Error && unrelated.message).toContain(
				"unrelated changes"
			);
			expect(await Bun.file(options.file).text()).toBe(content);
			await undoJournalOperation(fixture.dir, {
				id: applied.journalEntry?.id,
				force: true,
			});
			for (const [file, original] of Object.entries(files)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(
					file === "keep.txt" ? "unrelated user edit\n" : original
				);
			}
		});

		for (const git of [false, true]) {
			test(`[BDD:DDEL-012,DDEL-014,LINL-013,LINL-016] closing diagnostics restore exact bytes without applied history (git=${git})`, async () => {
				const { fixture, options, project } = await makeFixture(git);
				const result = await executePositionMutation(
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
			test(`[BDD:DDEL-012,DDEL-014,LINL-013,LINL-016] partial write failure restores source (git=${git})`, async () => {
				const { fixture, options, project } = await makeFixture(git);
				let failed = false;
				setRuntime({
					...bunRuntime,
					fs: {
						...bunRuntime.fs,
						writeFile: async (file, content) => {
							await bunRuntime.fs.writeFile(file, content);
							if (file === options.file && !failed) {
								failed = true;
								throw new Error("injected deletion write failure");
							}
						},
					},
				});
				const failure: unknown = await executePositionMutation(
					{ ...options, journal: git },
					project
				).catch((error: unknown) => error);
				expect(failure).toMatchObject({
					rolledBack: true,
					rollbackAttempted: true,
				});
				expect(failure instanceof Error && failure.message).toContain(
					"injected deletion write failure"
				);
				expect(await Bun.file(options.file).text()).toBe(source);
				expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
			});
		}

		for (const closing of [false, true]) {
			test(`[BDD:DDEL-012,DDEL-014,LINL-013,LINL-016] verification exceptions leave original content (closing=${closing})`, async () => {
				const { fixture, options, project } = await makeFixture(true);
				const failure: unknown = await executePositionMutation(
					{ ...options, verify: true, journal: true },
					project,
					{
						dependencies: {
							runWithTypecheckGuard: async (_project, apply) => {
								if (closing) {
									await apply();
								}
								throw new Error("injected deletion compiler failure");
							},
						},
					}
				).catch((error: unknown) => error);
				expect(failure instanceof Error && failure.message).toContain(
					"injected deletion compiler failure"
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

		test("[BDD:DDEL-011,DDEL-013,LINL-012,LINL-014] force preserves dirty edits and reports disabled recovery truthfully", async () => {
			const { fixture, options, project } = await makeFixture(true);
			await Bun.write(options.file, `${source}// user source edit\n`);
			await Bun.write(fixture.path("keep.txt"), "pending human work\n");
			expect((await executePositionMutation(options, project)).blocked).toBe(
				true
			);
			const result = await executePositionMutation(
				{ ...options, force: true, verify: true },
				project,
				{ dependencies: { runWithTypecheckGuard: failingVerification } }
			);
			expect(result.success).toBe(false);
			expect(result.rolledBack).toBe(false);
			expect(result.worktreeDirtyRollbackDisabled).toBe(true);
			expect(await Bun.file(options.file).text()).not.toContain(mode.removed);
			expect(await Bun.file(options.file).text()).toContain(
				"// user source edit"
			);
			expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
				"pending human work\n"
			);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		});

		test("[BDD:DDEL-009,DDEL-014,LINL-006,LINL-016] semantic refusals never enter verification, writes or history", async () => {
			const { fixture, options, project } = await makeFixture(true);
			let entered = false;
			const result = await executePositionMutation(
				{
					...options,
					position: source.indexOf("retained"),
					verify: true,
					force: true,
					journal: true,
				},
				project,
				{
					dependencies: {
						runWithTypecheckGuard: async () => {
							entered = true;
							throw new Error("must not verify");
						},
					},
				}
			);
			expect(result.success).toBe(false);
			expect(entered).toBe(false);
			expect(result.result?.edits).toEqual([]);
			expect(await Bun.file(options.file).text()).toBe(source);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		});
	});
}
