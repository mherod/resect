import { afterEach, expect, test } from "bun:test";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeExtractInterface } from "./extract-interface.ts";
import {
	INTERFACE_FILES,
	INTERFACE_SOURCE,
	makeInterfaceFixture,
} from "./extract-interface-test-helpers.ts";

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

test("[BDD:CINT-005,CINT-010] real project verification preserves consumer assignability and runtime", async () => {
	const { fixture, options, project } = await makeInterfaceFixture();
	await Bun.write(
		fixture.path("consumer.ts"),
		'import { Repository, run } from "./source"; const accept = (input: { readonly id: string; load(value: number): number }) => input; export const repository = accept(new Repository()); export const result = run();\n'
	);
	const result = await executeExtractInterface(
		{ ...options, verify: true },
		project
	);
	expect(result.success).toBe(true);
	expect(result.delta?.newErrors).toEqual([]);
	expect((await import(fixture.path("consumer.ts"))).result).toBe(7);
});

test("[BDD:CINT-016,CINT-017,CINT-018,CINT-019] history records selection, restores exact bytes and rejects later edits", async () => {
	const { fixture, options, project } = await makeInterfaceFixture(true);
	expect(
		(
			await executeExtractInterface(
				{ ...options, dryRun: true, journal: true },
				project
			)
		).success
	).toBe(true);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	const applied = await executeExtractInterface(
		{ ...options, journal: true },
		project
	);
	expect(applied.success).toBe(true);
	expect(applied.journalEntry?.command).toBe("extract-interface");
	expect(applied.journalEntry?.args).toEqual({
		file: "source.ts",
		name: options.name,
		position: options.position,
		members: options.members,
	});
	expect(applied.journalEntry?.modifiedFiles.map((file) => file.path)).toEqual([
		"source.ts",
	]);
	const content = await Bun.file(options.file).text();
	await Bun.write(options.file, `${content}// later edit\n`);
	const rejected: unknown = await undoJournalOperation(fixture.dir, {
		id: applied.journalEntry?.id,
	}).catch((error: unknown) => error);
	expect(rejected).toBeInstanceOf(Error);
	expect(await Bun.file(options.file).text()).toBe(`${content}// later edit\n`);
	await Bun.write(options.file, content);
	await undoJournalOperation(fixture.dir, { id: applied.journalEntry?.id });
	for (const [file, original] of Object.entries(INTERFACE_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(original);
	}
});

for (const git of [false, true]) {
	test(`[BDD:CINT-014,CINT-017] failed verification restores exact bytes without history (git=${git})`, async () => {
		const { fixture, options, project } = await makeInterfaceFixture(git);
		const result = await executeExtractInterface(
			{ ...options, verify: true, journal: git },
			project,
			{ dependencies: { runWithTypecheckGuard: failingVerification } }
		);
		expect(result.success).toBe(false);
		expect(result.rolledBack).toBe(true);
		expect(result.delta?.newErrors).toEqual(["closing diagnostic"]);
		for (const [file, original] of Object.entries(INTERFACE_FILES)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
	test(`[BDD:CINT-014,CINT-017] a partial write is recovered (git=${git})`, async () => {
		const { fixture, options, project } = await makeInterfaceFixture(git);
		let failed = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					await bunRuntime.fs.writeFile(file, content);
					if (file === options.file && !failed) {
						failed = true;
						throw new Error("injected interface write failure");
					}
				},
			},
		});
		const failure: unknown = await executeExtractInterface(
			{ ...options, journal: git },
			project
		).catch((error: unknown) => error);
		expect(failure).toMatchObject({
			rolledBack: true,
			rollbackAttempted: true,
		});
		expect(failure instanceof Error && failure.message).toContain(
			"injected interface write failure"
		);
		expect(await Bun.file(options.file).text()).toBe(INTERFACE_SOURCE);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

test("[BDD:CINT-013,CINT-015] force preserves dirty edits and reports disabled rollback", async () => {
	const { fixture, options, project } = await makeInterfaceFixture(true);
	await Bun.write(options.file, `${INTERFACE_SOURCE}// user source edit\n`);
	await Bun.write(fixture.path("keep.txt"), "pending human work\n");
	expect((await executeExtractInterface(options, project)).blocked).toBe(true);
	const result = await executeExtractInterface(
		{ ...options, force: true, verify: true },
		project,
		{ dependencies: { runWithTypecheckGuard: failingVerification } }
	);
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(false);
	expect(result.worktreeDirtyRollbackDisabled).toBe(true);
	expect(await Bun.file(options.file).text()).toContain(
		"interface RepositoryContract"
	);
	expect(await Bun.file(options.file).text()).toContain("// user source edit");
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
		"pending human work\n"
	);
});

test("[BDD:CINT-007,CINT-017] semantic refusal never verifies, writes or journals", async () => {
	const { fixture, options, project } = await makeInterfaceFixture(true);
	let verified = false;
	const result = await executeExtractInterface(
		{
			...options,
			members: ["hidden"],
			force: true,
			verify: true,
			journal: true,
		},
		project,
		{
			dependencies: {
				runWithTypecheckGuard: async () => {
					verified = true;
					throw new Error("refusal verified");
				},
			},
		}
	);
	expect(result.success).toBe(false);
	expect(verified).toBe(false);
	expect(await Bun.file(options.file).text()).toBe(INTERFACE_SOURCE);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});
