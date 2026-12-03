import { expect, test } from "bun:test";
import {
	DEFAULT_JOURNAL_LIMIT,
	JOURNAL_RELATIVE_PATH,
	readOperationJournal,
	undoJournalOperation,
} from "../core/journal.ts";
import { MutationExecutionError } from "../core/mutation-pipeline.ts";
import { getRuntime, setRuntime } from "../runtime/index.ts";
import { runGitCommand } from "./__test-helpers.ts";
import { extractionFixture } from "./extraction-test-helpers.ts";

for (const kind of ["component", "common"] as const) {
	test(`${kind} extraction records every write and undoes created-file absence`, async () => {
		const fixture = await extractionFixture(kind);
		const result = await fixture.apply(true);
		expect(result.success, JSON.stringify(result)).toBe(true);
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(true);
		const { entries } = await readOperationJournal(fixture.dir);
		expect(entries).toHaveLength(1);
		const entry = entries[0];
		if (!entry) {
			throw new Error("Expected the successful extraction to record history");
		}
		expect(result).toMatchObject({ journalEntryId: entry.id });
		const affected = Object.keys(fixture.files)
			.filter((file) => file !== "globals.d.ts")
			.concat(fixture.target)
			.sort();
		expect(entry.modifiedFiles.map((file) => file.path).sort()).toEqual(
			affected
		);
		expect(
			entry.modifiedFiles.find((file) => file.path === fixture.target)
		).toMatchObject({
			beforeExists: false,
		});
		const preview = await undoJournalOperation(fixture.dir, { dryRun: true });
		expect(preview.restoredFiles.sort()).toEqual(affected);
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(true);
		await undoJournalOperation(fixture.dir);
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
		expect(await runGitCommand(fixture.dir, ["diff", "--name-only"])).toBe("");
		expect(
			await runGitCommand(fixture.dir, ["diff", "--cached", "--name-only"])
		).toBe("");
	});

	test(`${kind} extraction keeps journaling opt-in`, async () => {
		const fixture = await extractionFixture(kind);
		const result = await fixture.apply(false);
		expect(result.success, JSON.stringify(result)).toBe(true);
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(true);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`${kind} extraction restores an existing target exactly`, async () => {
		const target = kind === "component" ? "Part.tsx" : "shared.ts";
		const originalTarget =
			"// retain this exact baseline\nexport const preserved = 42;\n";
		const fixture = await extractionFixture(kind, {
			files: { [target]: originalTarget },
		});
		const result = await fixture.apply(true, { force: true });
		expect(result.success, JSON.stringify(result)).toBe(true);
		expect(
			result.writes.find((write) => write.file === fixture.path(target))?.kind
		).toBe("modify");
		const { entries } = await readOperationJournal(fixture.dir);
		expect(
			entries[0]?.modifiedFiles.find((file) => file.path === target)
				?.beforeExists
		).toBe(true);
		await undoJournalOperation(fixture.dir);
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
	});

	test(`${kind} extraction previews every write without creating history`, async () => {
		const fixture = await extractionFixture(kind);
		const preview = await fixture.apply(true, { dryRun: true });
		expect(preview.success).toBe(true);
		expect(preview.modifiedFiles).toEqual([]);
		expect(preview.journalEntryId).toBeUndefined();
		expect(preview.writes.length).toBeGreaterThan(1);
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		const applied = await fixture.apply(true);
		expect(applied.success).toBe(true);
		expect(applied.writes).toEqual(preview.writes);
		for (const write of preview.writes) {
			expect(await Bun.file(write.file).text()).toBe(write.content);
		}
	});

	test(`${kind} extraction rolls back incomplete verification without history`, async () => {
		const fixture = await extractionFixture(kind, {
			types: ["missing-extraction-types"],
		});
		const result = await fixture.apply(true);
		expect(result).toMatchObject({
			success: false,
			rolledBack: true,
			modifiedFiles: [],
		});
		expect(result.typecheck?.verificationIncomplete).toBe(true);
		expect(result.journalEntryId).toBeUndefined();
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	for (const git of [true, false]) {
		test(`${kind} extraction restores partial writes ${git ? "with history enabled" : "outside Git"}`, async () => {
			const fixture = await extractionFixture(kind, { git });
			const failedFile = fixture.path(
				kind === "component" ? "Card.tsx" : "b.ts"
			);
			const runtime = getRuntime();
			const failure = new Error("Injected extraction write failure");
			let failed = false;
			setRuntime({
				...runtime,
				fs: {
					...runtime.fs,
					writeFile: async (file, content) => {
						await runtime.fs.writeFile(file, content);
						if (file === failedFile && !failed) {
							failed = true;
							throw failure;
						}
					},
				},
			});
			try {
				const error = await fixture
					.apply(git)
					.catch((caught: unknown) => caught);
				expect(error).toBeInstanceOf(MutationExecutionError);
				expect(error).toMatchObject({ cause: failure, rolledBack: true });
			} finally {
				setRuntime(runtime);
			}
			for (const [file, original] of Object.entries(fixture.files)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(original);
			}
			expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		});
	}

	test(`${kind} extraction refuses journaling outside Git before writing`, async () => {
		const fixture = await extractionFixture(kind, { git: false });
		const error = await fixture.apply(true).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(Error);
		expect(error).toMatchObject({
			message: expect.stringContaining("requires a Git repository"),
		});
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
		const result = await fixture.apply(false);
		expect(result.success).toBe(true);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`${kind} extraction requires a clean journal baseline even with force`, async () => {
		const fixture = await extractionFixture(kind, {
			files: { "unrelated.txt": "original\n" },
		});
		await Bun.write(fixture.path("unrelated.txt"), "user edit\n");
		const blocked = await fixture.apply(true);
		expect(blocked.success).toBe(false);
		const error = await fixture
			.apply(true, { force: true })
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(Error);
		expect(error).toMatchObject({
			message: expect.stringContaining("dirty worktree"),
		});
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(
				file === "unrelated.txt" ? "user edit\n" : original
			);
		}
		expect(await Bun.file(fixture.path(fixture.target)).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`${kind} extraction refuses an ignored target before changing any source`, async () => {
		const target = kind === "component" ? "Part.tsx" : "shared.ts";
		const fixture = await extractionFixture(kind, {
			files: { ".gitignore": `${target}\n` },
		});
		const error = await fixture.apply(true).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(Error);
		expect(error).toMatchObject({
			message: expect.stringContaining("ignored untracked target"),
		});
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect(await Bun.file(fixture.path(target)).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`${kind} extraction leaves conflicts unchanged without recording history`, async () => {
		const target = kind === "component" ? "Part.tsx" : "shared.ts";
		const content =
			kind === "component"
				? "export const existing = true;\n"
				: "export function formatDate() { return 'existing'; }\n";
		const fixture = await extractionFixture(kind, {
			files: { [target]: content },
		});
		const result = await fixture.apply(true);
		expect(result.success).toBe(false);
		expect(result.modifiedFiles).toEqual([]);
		expect(result.journalEntryId).toBeUndefined();
		for (const [file, original] of Object.entries(fixture.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`${kind} extraction can undo a new nested target`, async () => {
		const target =
			kind === "component" ? "nested/Part.tsx" : "nested/shared.ts";
		const fixture = await extractionFixture(kind, { target });
		const result = await fixture.apply(true);
		expect(result.success, JSON.stringify(result)).toBe(true);
		expect(
			(await readOperationJournal(fixture.dir)).entries[0]?.modifiedFiles
		).toContainEqual({
			path: target,
			beforeExists: false,
			afterSha256: expect.any(String),
		});
		await undoJournalOperation(fixture.dir);
		expect(await Bun.file(fixture.path(target)).exists()).toBe(false);
	});

	for (const edited of ["source", "target"] as const) {
		test(`${kind} extraction undo refuses later ${edited} edits and preserves unrelated edits`, async () => {
			const fixture = await extractionFixture(kind, {
				files: { "unrelated.txt": "original\n" },
			});
			const result = await fixture.apply(true);
			expect(result.success).toBe(true);
			const sourceFile = kind === "component" ? "Card.tsx" : "b.ts";
			const editedFile = fixture.path(
				edited === "target" ? fixture.target : sourceFile
			);
			const editedContent = `${await Bun.file(editedFile).text()}\n// later edit\n`;
			await Bun.write(editedFile, editedContent);
			const changedError = await undoJournalOperation(fixture.dir).catch(
				(caught: unknown) => caught
			);
			expect(changedError).toBeInstanceOf(Error);
			expect(changedError).toMatchObject({
				message: expect.stringContaining("changed since"),
			});
			await Bun.write(fixture.path("unrelated.txt"), "unrelated user edit\n");
			const snapshot = await Promise.all(
				result.writes.map(async (write) => ({
					file: write.file,
					content: await Bun.file(write.file).text(),
				}))
			);
			const unrelatedError = await undoJournalOperation(fixture.dir).catch(
				(caught: unknown) => caught
			);
			expect(unrelatedError).toBeInstanceOf(Error);
			expect(unrelatedError).toMatchObject({
				message: expect.stringContaining("unrelated changes"),
			});
			for (const file of snapshot) {
				expect(await Bun.file(file.file).text()).toBe(file.content);
			}
			expect(await Bun.file(fixture.path("unrelated.txt")).text()).toBe(
				"unrelated user edit\n"
			);
			expect(
				(await readOperationJournal(fixture.dir)).entries[0]?.undoneAt
			).toBeUndefined();
		});
	}
}

test("extract-common journals consolidation without an output file and skips a subsequent no-op", async () => {
	const fixture = await extractionFixture("common");
	const result = await fixture.apply(true, { output: false });
	expect(result.success).toBe(true);
	expect(result.writes.map((write) => write.file)).toEqual([
		fixture.path("b.ts"),
	]);
	expect(
		(await readOperationJournal(fixture.dir)).entries[0]?.modifiedFiles.map(
			(file) => file.path
		)
	).toEqual(["b.ts"]);
	await undoJournalOperation(fixture.dir);
	await runGitCommand(fixture.dir, ["add", JOURNAL_RELATIVE_PATH]);
	await runGitCommand(fixture.dir, ["commit", "-m", "record undone history"]);
	await Bun.write(fixture.path("b.ts"), "export const today = new Date();\n");
	await runGitCommand(fixture.dir, ["add", "b.ts"]);
	await runGitCommand(fixture.dir, ["commit", "-m", "remove duplicate"]);
	const noOp = await fixture.apply(true);
	expect(noOp).toMatchObject({
		success: true,
		totalGroups: 0,
		writes: [],
		modifiedFiles: [],
	});
	expect(noOp.journalEntryId).toBeUndefined();
	expect((await readOperationJournal(fixture.dir)).entries).toHaveLength(1);
});

test("successful extraction uses the existing bounded journal retention", async () => {
	const fixture = await extractionFixture("common");
	await fixture.apply(true);
	await undoJournalOperation(fixture.dir);
	const journal = await readOperationJournal(fixture.dir);
	const entry = journal.entries[0];
	if (!entry) {
		throw new Error("Expected a completed extraction entry");
	}
	journal.entries = Array.from(
		{ length: DEFAULT_JOURNAL_LIMIT },
		(_, index) => ({ ...entry, id: `previous-${index}` })
	);
	await Bun.write(fixture.path(JOURNAL_RELATIVE_PATH), JSON.stringify(journal));
	const result = await fixture.apply(true);
	expect(result.success).toBe(true);
	const { entries } = await readOperationJournal(fixture.dir);
	expect(entries).toHaveLength(DEFAULT_JOURNAL_LIMIT);
	expect(entries[0]?.id).toBe("previous-1");
	expect(entries.at(-1)?.id).toBe(result.journalEntryId);
});
