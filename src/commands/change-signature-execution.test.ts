import { afterEach, expect, test } from "bun:test";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeChangeSignature } from "./change-signature.ts";
import { planChangeSignature } from "./change-signature-plan.ts";
import {
	makeSignatureFixture,
	SIGNATURE_FILES,
	SIGNATURE_SOURCE,
} from "./change-signature-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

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

test("[BDD:SIG-002,SIG-013] real before/after verification accepts the complete signature update", async () => {
	const { fixture, project, options } = await makeSignatureFixture();
	const result = await executeChangeSignature(
		{ ...options, verify: true },
		project
	);
	expect(result.success).toBe(true);
	expect(result.delta?.newErrors).toEqual([]);
	expect((await import(fixture.path("consumer.ts"))).result).toBe("x3");
});

test("[BDD:SIG-015,SIG-016] journal covers both changed files and undo protects later edits", async () => {
	const { fixture, project, options } = await makeSignatureFixture(true);
	const preview = await executeChangeSignature(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(preview.success).toBe(true);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	const result = await executeChangeSignature(
		{ ...options, journal: true },
		project
	);
	expect(result.success).toBe(true);
	expect(result.journalEntry?.command).toBe("change-signature");
	expect(result.journalEntry?.args).toMatchObject({
		file: "source.ts",
		position: options.position,
		parameters: JSON.stringify(options.parameters),
	});
	expect(
		result.journalEntry?.modifiedFiles.map((file) => file.path).sort()
	).toEqual(["consumer.ts", "source.ts"]);
	const changed = await Bun.file(options.file).text();
	await Bun.write(options.file, `${changed}// later edit\n`);
	const refused: unknown = await undoJournalOperation(fixture.dir, {
		id: result.journalEntry?.id,
	}).catch((error: unknown) => error);
	expect(refused).toBeInstanceOf(Error);
	expect(await Bun.file(options.file).text()).toBe(`${changed}// later edit\n`);
	await Bun.write(options.file, changed);
	await undoJournalOperation(fixture.dir, { id: result.journalEntry?.id });
	for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(original);
	}
});

for (const git of [false, true]) {
	test(`[BDD:SIG-013] verification failure restores all files (git=${git})`, async () => {
		const { fixture, project, options } = await makeSignatureFixture(git);
		const result = await executeChangeSignature(
			{ ...options, verify: true, journal: git },
			project,
			{ dependencies: { runWithTypecheckGuard: failingVerification } }
		);
		expect(result.success).toBe(false);
		expect(result.rolledBack).toBe(true);
		for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});

	test(`[BDD:SIG-013] partially failed writes restore both sources (git=${git})`, async () => {
		const { fixture, project, options } = await makeSignatureFixture(git);
		let failed = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					await bunRuntime.fs.writeFile(file, content);
					if (file === options.file && !failed) {
						failed = true;
						throw new Error("injected signature write failure");
					}
				},
			},
		});
		const failure: unknown = await executeChangeSignature(
			{ ...options, journal: git },
			project
		).catch((error: unknown) => error);
		expect(failure).toMatchObject({
			rolledBack: true,
			rollbackAttempted: true,
		});
		for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(original);
		}
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

test("[BDD:SIG-012,SIG-014] dirty refusal and forced failure preserve pre-existing edits", async () => {
	const { fixture, project, options } = await makeSignatureFixture(true);
	await Bun.write(options.file, `${SIGNATURE_SOURCE}// user edit\n`);
	expect((await executeChangeSignature(options, project)).blocked).toBe(true);
	const result = await executeChangeSignature(
		{ ...options, force: true, verify: true },
		project,
		{ dependencies: { runWithTypecheckGuard: failingVerification } }
	);
	expect(result.success).toBe(false);
	expect(result.worktreeDirtyRollbackDisabled).toBe(true);
	expect(result.rolledBack).toBe(false);
	expect(await Bun.file(options.file).text()).toContain("prefix: string");
	expect(await Bun.file(options.file).text()).toContain("// user edit");
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
		SIGNATURE_FILES["keep.txt"]
	);
});

test("[BDD:SIG-009,SIG-011] disposable worker retains exact reports and compact application", async () => {
	const { project, options } = await makeSignatureFixture();
	const args: Parameters<typeof planChangeSignature> = [
		options.file,
		options.position,
		options.parameters,
		project,
	];
	const local = await planChangeSignature(...args);
	const preview = await runMutationPlanning({
		kind: "change-signature",
		args,
		previewOnly: true,
	});
	const application = await runMutationPlanning({
		kind: "change-signature",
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

test("[BDD:SIG-006,SIG-015] malformed library mappings and identity no-ops keep journaling disabled", async () => {
	const { fixture, project, options } = await makeSignatureFixture(true);
	const enabledRequests: boolean[] = [];
	const context: Parameters<typeof executeChangeSignature>[2] = {
		dependencies: {
			prepareOperationJournal: async (_root, enabled) => {
				enabledRequests.push(enabled);
				return null;
			},
		},
	};
	const identity = await executeChangeSignature(
		{ ...options, parameters: [{ from: 0 }, { from: 1 }], journal: true },
		project,
		context
	);
	expect(identity.success).toBe(true);
	expect(identity.result?.edits).toEqual([]);
	Reflect.set(options, "parameters", {});
	const malformed = await executeChangeSignature(
		{ ...options, journal: true },
		project,
		context
	);
	expect(malformed.success).toBe(false);
	expect(malformed.result?.edits).toEqual([]);
	expect(enabledRequests).toEqual([false, false]);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(original);
	}
});

test("[BDD:SIG-013] a closing compiler exception restores every file and leaves no successful history", async () => {
	const { fixture, project, options } = await makeSignatureFixture(true);
	const failure: unknown = await executeChangeSignature(
		{ ...options, verify: true, journal: true },
		project,
		{
			dependencies: {
				runWithTypecheckGuard: async (_project, apply) => {
					await apply();
					throw new Error("injected signature compiler failure");
				},
			},
		}
	).catch((error: unknown) => error);
	expect(failure).toMatchObject({ rolledBack: true, rollbackAttempted: true });
	for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(original);
	}
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});
