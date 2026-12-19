import { afterEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdir, readdir, stat } from "node:fs/promises";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeMoveDirectory } from "./move-directory.ts";
import { directoryFixture } from "./move-directory-test-helpers.ts";
import { executeUndo } from "./undo.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

for (const caseOnly of [false, true]) {
	test(`[BDD:DIRM-014,DIRM-015,DIRM-016] one journal entry restores the entire tree and casing (case=${caseOnly})`, async () => {
		const { files, project, source, target } = await directoryFixture({}, true);
		const destination = caseOnly ? files.path("src/Cart") : target;
		const original = await Bun.file(files.path("src/use.ts")).text();
		const preview = await executeMoveDirectory(
			{ source, target: destination, dryRun: true, journal: true },
			project
		);
		expect(preview.success).toBe(true);
		expect((await readOperationJournal(files.dir)).entries).toEqual([]);
		const applied = await executeMoveDirectory(
			{ source, target: destination, verify: false, journal: true },
			project
		);
		expect(applied.success).toBe(true);
		expect(applied.journalEntry?.movedFiles).toHaveLength(3);
		expect(applied.journalEntry?.movedDirectory).toMatchObject({
			from: "src/cart",
			to: caseOnly ? "src/Cart" : "src/domain/cart",
			directories: ["", "empty", "nested"],
		});
		expect((await readOperationJournal(files.dir)).entries).toHaveLength(1);
		await undoJournalOperation(files.dir);
		expect(await Bun.file(files.path("src/use.ts")).text()).toBe(original);
		expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
		expect((await stat(files.path("src/cart/empty"))).isDirectory()).toBe(true);
		expect(await readdir(files.path("src"))).not.toContain(
			caseOnly ? "Cart" : "domain"
		);
		expect(
			(await readOperationJournal(files.dir)).entries[0]?.undoneAt
		).toBeString();
		const status = await bunRuntime.process.exec(
			["git", "status", "--porcelain", "--untracked-files=no"],
			{ cwd: files.dir }
		);
		expect(status.stdout.trim()).toBe("");
	});
}

test("[BDD:DIRM-020] a failed Git restoration recovers the applied directory and leaves history active", async () => {
	const { files, project, source, target } = await directoryFixture({}, true);
	await executeMoveDirectory(
		{ source, target, verify: false, journal: true },
		project
	);
	const applied = await Bun.file(files.path("src/use.ts")).text();
	let injected = false;
	setRuntime({
		...bunRuntime,
		process: {
			...bunRuntime.process,
			exec: async (command, options) => {
				if (!injected && command[0] === "git" && command.includes("restore")) {
					injected = true;
					return {
						stdout: "",
						stderr: "injected undo restoration failure",
						exitCode: 1,
						termination: { kind: "exit", exitCode: 1 },
						outputTruncated: false,
					};
				}
				return bunRuntime.process.exec(command, options);
			},
		},
	});
	await assert.rejects(undoJournalOperation(files.dir), /injected undo/iu);
	expect(injected).toBe(true);
	expect(await Bun.file(files.path("src/domain/cart/a.ts")).exists()).toBe(
		true
	);
	expect(await Bun.file(files.path("src/use.ts")).text()).toBe(applied);
	expect(
		(await readOperationJournal(files.dir)).entries[0]?.undoneAt
	).toBeUndefined();
});

test("[BDD:DIRM-017] undo refuses a newly occupied original root even with force", async () => {
	const { files, project, source, target } = await directoryFixture({}, true);
	await executeMoveDirectory(
		{ source, target, verify: false, journal: true },
		project
	);
	await Bun.write(files.path("src/cart/user.ts"), "export const user = 1;\n");
	await assert.rejects(
		undoJournalOperation(files.dir, { force: true }),
		/destination|exist/iu
	);
	expect(await Bun.file(files.path("src/cart/user.ts")).text()).toBe(
		"export const user = 1;\n"
	);
	expect(
		(await readOperationJournal(files.dir)).entries[0]?.undoneAt
	).toBeUndefined();
});

for (const addition of ["file", "directory"]) {
	test(`[BDD:DIRM-017] undo refuses an unrecorded ${addition} even with force`, async () => {
		const { files, project, source, target } = await directoryFixture({}, true);
		await executeMoveDirectory(
			{ source, target, verify: false, journal: true },
			project
		);
		if (addition === "file") {
			await Bun.write(
				files.path("src/domain/cart/later.ts"),
				"export const later = 1;\n"
			);
		} else {
			await mkdir(files.path("src/domain/cart/later"));
		}
		await assert.rejects(
			undoJournalOperation(files.dir, { force: true }),
			/unrecorded|membership/iu
		);
		expect(await Bun.file(files.path("src/domain/cart/a.ts")).exists()).toBe(
			true
		);
		expect(
			(await readOperationJournal(files.dir)).entries[0]?.undoneAt
		).toBeUndefined();
	});
}

test("[BDD:DIRM-017] later source edits require explicit undo force and unrelated bytes survive", async () => {
	const { files, project, source, target } = await directoryFixture({}, true);
	await executeMoveDirectory(
		{ source, target, verify: false, journal: true },
		project
	);
	await Bun.write(files.path("src/domain/cart/a.ts"), "export const a = 99;\n");
	await Bun.write(files.path("keep.txt"), "user edit\n");
	await assert.rejects(undoJournalOperation(files.dir), /unrelated|changed/iu);
	await undoJournalOperation(files.dir, { force: true });
	expect(await Bun.file(files.path("keep.txt")).text()).toBe("user edit\n");
	expect(await Bun.file(files.path("src/cart/a.ts")).text()).toContain("b + 1");
});

for (const caseOnly of [false, true]) {
	test(`[BDD:DIRM-020] failed undo verification restores applied tree and active history (case=${caseOnly})`, async () => {
		const { files, project, source, target } = await directoryFixture({}, true);
		const destination = caseOnly ? files.path("src/Cart") : target;
		await executeMoveDirectory(
			{ source, target: destination, verify: false, journal: true },
			project
		);
		const applied = await Bun.file(files.path("src/use.ts")).text();
		let checks = 0;
		const undo = await executeUndo(
			{ project: project.tsconfigPath },
			{
				runTypeCheckDetailed: async () => ({
					success: ++checks === 1,
					errors: checks === 1 ? [] : ["post-undo diagnostic"],
					incomplete: false,
				}),
			}
		);
		expect(undo.success).toBe(false);
		expect(undo.verification?.rolledBack).toBe(true);
		expect(await Bun.file(files.path("src/use.ts")).text()).toBe(applied);
		expect(await Bun.file(`${destination}/a.ts`).exists()).toBe(true);
		expect(await readdir(files.path("src"))).not.toContain("cart");
		expect(
			(await readOperationJournal(files.dir)).entries[0]?.undoneAt
		).toBeUndefined();
	});
}
