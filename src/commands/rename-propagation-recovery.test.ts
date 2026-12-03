import { afterEach, expect, test } from "bun:test";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeRename } from "./rename.ts";
import { makePropagationFixture } from "./rename-propagation-test-helpers.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

const RECOVERY_FILES = {
	"source.ts": "export const foo = 1;\n",
	"bridge.ts": 'export { foo } from "./source";\n',
	"consumer.ts":
		'import { foo } from "./bridge"; export const value = { foo };\n',
	"keep.txt": "unrelated\n",
};

const failingVerification: MutationPipelineDependencies["runWithTypecheckGuard"] =
	async (_project, apply) => ({
		result: await apply(),
		delta: {
			success: false,
			errorsBefore: [],
			errorsAfter: ["new diagnostic"],
			newErrors: ["new diagnostic"],
			fixedErrors: [],
			verificationIncomplete: false,
		},
	});

test("[BDD:REN-008] real verification and execution preserve the consumer's observable value", async () => {
	const { fixture, project, options } =
		await makePropagationFixture(RECOVERY_FILES);
	const outcome = await executeRename({ ...options, verify: true }, project);
	expect(outcome.success).toBe(true);
	expect(outcome.delta?.newErrors).toEqual([]);
	const consumer = await import(fixture.path("consumer.ts"));
	expect(consumer.value).toEqual({ foo: 1 });
});

test("[BDD:REN-008] journal records every propagated file and undo refuses later edits before restoring all originals", async () => {
	const { fixture, files, project, options } = await makePropagationFixture(
		RECOVERY_FILES,
		true
	);
	const preview = await executeRename(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(preview.success).toBe(true);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	const applied = await executeRename({ ...options, journal: true }, project);
	expect(applied.success).toBe(true);
	expect(applied.journalEntry?.args.propagate).toBe(true);
	expect(
		applied.journalEntry?.modifiedFiles.map((file) => file.path).sort()
	).toEqual(["bridge.ts", "consumer.ts", "source.ts"]);
	const consumerFile = fixture.path("consumer.ts");
	const renamedConsumer = await Bun.file(consumerFile).text();
	const later = `${renamedConsumer}// later user edit\n`;
	await Bun.write(consumerFile, later);
	const failedUndo: unknown = await undoJournalOperation(fixture.dir, {
		id: applied.journalEntry?.id,
	}).catch((error: unknown) => error);
	expect(failedUndo).toBeInstanceOf(Error);
	expect(await Bun.file(consumerFile).text()).toBe(later);
	expect(await Bun.file(options.file).text()).toContain("const bar");
	await Bun.write(consumerFile, renamedConsumer);
	await undoJournalOperation(fixture.dir, { id: applied.journalEntry?.id });
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
});

test("[BDD:REN-012,REN-015] semantic refusal and unchanged name create no journal or verification work", async () => {
	const { fixture, files, project, options } = await makePropagationFixture(
		RECOVERY_FILES,
		true
	);
	let verificationCalls = 0;
	let enabledJournalCalls = 0;
	const dependencies: Partial<MutationPipelineDependencies> = {
		runWithTypecheckGuard: async () => {
			verificationCalls++;
			throw new Error("Unexpected verification");
		},
		prepareOperationJournal: async (_directory, enabled) => {
			if (enabled) {
				enabledJournalCalls++;
			}
			return null;
		},
	};
	const noop = await executeRename(
		{ ...options, newName: "foo", verify: true, journal: true },
		project,
		{ dependencies }
	);
	const refusal = await executeRename(
		{
			...options,
			newName: "two names",
			verify: true,
			journal: true,
			force: true,
		},
		project,
		{ dependencies }
	);
	expect(noop.success).toBe(true);
	expect(noop.result?.edits).toEqual([]);
	expect(refusal.success).toBe(false);
	expect(refusal.result?.errors[0]?.code).toBe("InvalidName");
	expect(verificationCalls).toBe(0);
	expect(enabledJournalCalls).toBe(0);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
});

for (const git of [false, true]) {
	test(`propagation write failure settles concurrent writes and restores every file ${git ? "inside" : "outside"} Git`, async () => {
		const { fixture, files, project, options } = await makePropagationFixture(
			RECOVERY_FILES,
			git
		);
		let failed = false;
		let delayedConsumerFinished = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					if (
						file === fixture.path("consumer.ts") &&
						!delayedConsumerFinished
					) {
						await new Promise<void>((resolve) => setTimeout(resolve, 20));
						await bunRuntime.fs.writeFile(file, content);
						delayedConsumerFinished = true;
						return;
					}
					await bunRuntime.fs.writeFile(file, content);
					if (file === options.file && !failed) {
						failed = true;
						throw new Error("injected propagation write failure");
					}
				},
			},
		});
		const failure: unknown = await executeRename(
			{ ...options, journal: git },
			project
		).catch((error: unknown) => error);
		expect(delayedConsumerFinished).toBe(true);
		expect(failure).toMatchObject({
			rolledBack: true,
			rollbackAttempted: true,
		});
		expect(failure instanceof Error && failure.message).toContain(
			"injected propagation write failure"
		);
		for (const [name, content] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(content);
		}
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`failed propagation verification restores every file ${git ? "inside" : "outside"} Git without history`, async () => {
		const { fixture, files, project, options } = await makePropagationFixture(
			RECOVERY_FILES,
			git
		);
		const outcome = await executeRename(
			{ ...options, verify: true, journal: git },
			project,
			{ dependencies: { runWithTypecheckGuard: failingVerification } }
		);
		expect(outcome.success).toBe(false);
		expect(outcome.rolledBack).toBe(true);
		for (const [name, content] of Object.entries(files)) {
			expect(await Bun.file(fixture.path(name)).text()).toBe(content);
		}
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

test("closing compiler exception restores the whole propagation before rejecting", async () => {
	const { fixture, files, project, options } =
		await makePropagationFixture(RECOVERY_FILES);
	const failure: unknown = await executeRename(
		{ ...options, verify: true },
		project,
		{
			dependencies: {
				runWithTypecheckGuard: async (_project, apply) => {
					await apply();
					throw new Error("closing propagation compiler failure");
				},
			},
		}
	).catch((error: unknown) => error);
	expect(failure).toMatchObject({ rolledBack: true, rollbackAttempted: true });
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
});

test("forced dirty propagation reports disabled rollback and preserves user changes on verification failure", async () => {
	const { fixture, project, options } = await makePropagationFixture(
		RECOVERY_FILES,
		true
	);
	await Bun.write(
		options.file,
		`${await Bun.file(options.file).text()}// user source change\n`
	);
	await Bun.write(fixture.path("keep.txt"), "pending human work\n");
	const blocked = await executeRename(options, project);
	expect(blocked.blocked).toBe(true);
	const outcome = await executeRename(
		{ ...options, force: true, verify: true },
		project,
		{ dependencies: { runWithTypecheckGuard: failingVerification } }
	);
	expect(outcome.success).toBe(false);
	expect(outcome.rolledBack).toBe(false);
	expect(outcome.worktreeDirtyRollbackDisabled).toBe(true);
	expect(await Bun.file(options.file).text()).toContain("const bar");
	expect(await Bun.file(options.file).text()).toContain(
		"// user source change"
	);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toContain(
		"foo: bar"
	);
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
		"pending human work\n"
	);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

test("a baseline compiler exception prevents propagation and leaves no history", async () => {
	const { fixture, files, project, options } = await makePropagationFixture(
		RECOVERY_FILES,
		true
	);
	const failure: unknown = await executeRename(
		{ ...options, verify: true, journal: true },
		project,
		{
			dependencies: {
				runWithTypecheckGuard: async () => {
					throw new Error("baseline compiler unavailable");
				},
			},
		}
	).catch((error: unknown) => error);
	expect(failure instanceof Error && failure.message).toContain(
		"baseline compiler unavailable"
	);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

test("forced-dirty write exceptions retain changes and report that rollback was disabled", async () => {
	const { fixture, project, options } = await makePropagationFixture(
		RECOVERY_FILES,
		true
	);
	await Bun.write(fixture.path("keep.txt"), "pending human work\n");
	setRuntime({
		...bunRuntime,
		fs: {
			...bunRuntime.fs,
			writeFile: async (file, content) => {
				await bunRuntime.fs.writeFile(file, content);
				if (file === options.file) {
					throw new Error("forced-dirty write failure");
				}
			},
		},
	});
	const failure: unknown = await executeRename(
		{ ...options, force: true },
		project
	).catch((error: unknown) => error);
	expect(failure).toMatchObject({
		rolledBack: false,
		rollbackAttempted: false,
		worktreeDirtyRollbackDisabled: true,
	});
	expect(await Bun.file(options.file).text()).toContain("const bar");
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
		"pending human work\n"
	);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});
