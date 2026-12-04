import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { executeRename, loadProject } from "../index.ts";
import { renameTool } from "../mcp-tools/mutating.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";
import type { RenameResult } from "./rename.ts";

type RenameJsonResult = Omit<RenameResult, "edits"> & {
	edits: SerializedEdit[];
};

afterEach(() => {
	setRuntime(bunRuntime);
});

async function renameFixture(git = false, privateMember = false) {
	const source = privateMember
		? "export class Box { #count = 1; read() { return this.#count; } }\n"
		: "export function total(count: number) { return { count }; }\n";
	const oldName = privateMember ? "#count" : "count";
	const fixture = await makeProject({
		name: "lexical-rename-execution",
		files: { "value.ts": source, "keep.txt": "unrelated" },
		tsconfig: "bundler",
		outsideRepo: true,
		git,
	});
	return {
		fixture,
		source,
		project: loadProject(fixture.path("tsconfig.json")),
		options: {
			file: fixture.path("value.ts"),
			oldName,
			newName: privateMember ? "#amount" : "amount",
			position: source.indexOf(oldName),
			verify: false,
		},
	};
}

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

test("[BDD:REN-002] CLI selects a parameter by reference without changing another binding", async () => {
	const source = [
		"export function total(count: number) { return count + 1; }",
		"export function other(count: number) { return count * 2; }",
		"",
	].join("\n");
	const fixture = await makeProject({
		name: "rename-position",
		files: { "src/value.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const args = [
		"rename",
		fixture.path("src/value.ts"),
		"count",
		"amount",
		"--position",
		String(source.indexOf("count +") + 2),
		"--no-verify",
		"--json",
		"-p",
		fixture.path("tsconfig.json"),
	];
	const preview = await fixture.run([...args, "--dry-run"]);
	expect(preview.exitCode).toBe(0);
	const report: RenameJsonResult = JSON.parse(preview.stdout);
	expect(report.success).toBe(true);
	expect(report.edits.length).toBeGreaterThan(0);
	expect(await Bun.file(fixture.path("src/value.ts")).text()).toBe(source);
	const applied = await fixture.run(args);
	expect(applied.exitCode).toBe(0);
	expect(await Bun.file(fixture.path("src/value.ts")).text()).toBe(
		source
			.replace("total(count:", "total(amount:")
			.replace("return count +", "return amount +")
	);
});

test("[BDD:REN-005] CLI, MCP and library preview the same exact edits without history", async () => {
	const { fixture, source, project, options } = await renameFixture(true);
	const library = await executeRename(
		{ ...options, dryRun: true, journal: true },
		project
	);
	const mcp = parseMcpTextPayload<RenameJsonResult>(
		await renameTool({
			...options,
			dryRun: true,
			force: false,
			journal: true,
			verbose: false,
		})
	);
	const cli = await fixture.run([
		"rename",
		options.file,
		options.oldName,
		options.newName,
		"--position",
		String(options.position),
		"--dry-run",
		"--journal",
		"--json",
		"--no-verify",
	]);
	expect(cli.exitCode).toBe(0);
	const cliReport: RenameJsonResult = JSON.parse(cli.stdout);
	expect(library.success).toBe(true);
	const edits = library.result?.edits ?? [];
	const serialized = serializeStructuredEdits(edits, (file) =>
		path.relative(project.rootDir, file)
	);
	expect(cliReport.edits).toEqual(serialized);
	expect(mcp.edits).toEqual(serialized);
	expect(cliReport.renamedSymbol).toEqual(mcp.renamedSymbol);
	expect(await Bun.file(options.file).text()).toBe(source);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	const applied = await executeRename(options, project);
	expect(applied.success).toBe(true);
	expect(await Bun.file(options.file).text()).toBe(
		applyStructuredEdits(source, edits)
	);
	const module = await import(options.file);
	expect(module.total(7)).toEqual({ count: 7 });
});

test("[BDD:REN-006] no-op and semantic refusal skip verification and journal preparation", async () => {
	const { fixture, source, project, options } = await renameFixture();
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
		{ ...options, newName: "count", verify: true, journal: true },
		project,
		{ dependencies }
	);
	const refused = await executeRename(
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
	expect(refused.success).toBe(false);
	expect(refused.result?.errors[0]?.code).toBe("InvalidName");
	expect(verificationCalls).toBe(0);
	expect(enabledJournalCalls).toBe(0);
	expect(await Bun.file(options.file).text()).toBe(source);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

test("[BDD:REN-004] position scope refuses workspace, excluded files and unsupported file kinds", async () => {
	const { source, project, options } = await renameFixture();
	const workspace = await executeRename(
		{ ...options, workspace: true, force: true },
		project
	);
	expect(workspace.result?.errors[0]?.code).toBe("InvalidScope");
	const excluded = await executeRename(options, { ...project, files: [] });
	expect(excluded.result?.errors[0]?.code).toBe("InvalidScope");
	const vueFile = options.file.replace(".ts", ".vue");
	await Bun.write(vueFile, `<script lang="ts">${source}</script>`);
	const unsupported = await executeRename(
		{ ...options, file: vueFile },
		{ ...project, files: [vueFile] }
	);
	expect(unsupported.result?.errors[0]?.code).toBe("UnsupportedTarget");
	expect(await Bun.file(options.file).text()).toBe(source);
});

test("[BDD:REN-004] CLI and MCP retain refusal codes even with force", async () => {
	const { fixture, source, options } = await renameFixture(true);
	for (const position of ["-1", "1.5", "no", String(source.length)]) {
		const cli = await fixture.run([
			"rename",
			options.file,
			"count",
			"amount",
			`--position=${position}`,
			"--force",
			"--journal",
			"--json",
			"--no-verify",
		]);
		expect(cli.exitCode).toBe(1);
		const report: RenameJsonResult = JSON.parse(cli.stdout);
		expect(report.errors[0]?.code).toBe("InvalidPosition");
	}
	const mcp = parseMcpTextPayload<RenameJsonResult>(
		await renameTool({
			...options,
			oldName: "wrong",
			dryRun: false,
			force: true,
			journal: true,
			verbose: false,
		})
	);
	expect(mcp.success).toBe(false);
	expect(mcp.errors[0]?.code).toBe("NameMismatch");
	expect(await Bun.file(options.file).text()).toBe(source);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

test("[BDD:REN-004] force never bypasses binding conflicts on any surface", async () => {
	const source =
		"export function total(count: number, amount: number) { return { count, amount }; }\n";
	const fixture = await makeProject({
		name: "rename-position-force-conflict",
		files: { "value.ts": source },
		tsconfig: "bundler",
		outsideRepo: true,
		git: true,
	});
	const options = {
		file: fixture.path("value.ts"),
		oldName: "count",
		newName: "amount",
		position: source.indexOf("count"),
		force: true,
		journal: true,
		verify: false,
	};
	const cli = await fixture.run([
		"rename",
		options.file,
		options.oldName,
		options.newName,
		"--position",
		String(options.position),
		"--force",
		"--journal",
		"--no-verify",
		"--json",
	]);
	expect(cli.exitCode).toBe(1);
	const cliReport: RenameJsonResult = JSON.parse(cli.stdout);
	const mcp = parseMcpTextPayload<RenameJsonResult>(
		await renameTool({ ...options, dryRun: false, verbose: false })
	);
	const library = await executeRename(
		options,
		loadProject(fixture.path("tsconfig.json"))
	);
	for (const result of [cliReport, mcp, library.result]) {
		expect(result?.success).toBe(false);
		expect(result?.errors[0]?.code).toBe("NameConflict");
		expect(result?.edits).toEqual([]);
	}
	expect(await Bun.file(options.file).text()).toBe(source);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

for (const privateMember of [false, true]) {
	const mode = privateMember ? "private member" : "lexical binding";
	test(`[BDD:PMEM-014,PMEM-016,PMEM-017] ${mode} journals its complete scope and undo preserves later-edit checks`, async () => {
		const { fixture, source, project, options } = await renameFixture(
			true,
			privateMember
		);
		const applied = await executeRename({ ...options, journal: true }, project);
		expect(applied.success).toBe(true);
		expect(applied.journalEntry?.args.position).toBe(options.position);
		expect(
			applied.journalEntry?.modifiedFiles.map((file) => file.path)
		).toEqual(["value.ts"]);
		const renamed = await Bun.file(options.file).text();
		const later = `${renamed}// later user edit\n`;
		await Bun.write(options.file, later);
		const undoFailure: unknown = await undoJournalOperation(fixture.dir, {
			id: applied.journalEntry?.id,
		}).catch((error: unknown) => error);
		expect(undoFailure).toBeInstanceOf(Error);
		expect(await Bun.file(options.file).text()).toBe(later);
		await Bun.write(options.file, renamed);
		await undoJournalOperation(fixture.dir, { id: applied.journalEntry?.id });
		expect(await Bun.file(options.file).text()).toBe(source);
		expect(await Bun.file(fixture.path("keep.txt")).text()).toBe("unrelated");
	});

	test(`[BDD:PMEM-012,PMEM-015] ${mode} write exceptions restore the local source outside Git`, async () => {
		const { fixture, source, project, options } = await renameFixture(
			false,
			privateMember
		);
		let failed = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					await bunRuntime.fs.writeFile(file, content);
					if (file === options.file && !failed) {
						failed = true;
						throw new Error("injected local write failure");
					}
				},
			},
		});
		const failure: unknown = await executeRename(options, project).catch(
			(error: unknown) => error
		);
		expect(failure).toMatchObject({
			rolledBack: true,
			rollbackAttempted: true,
		});
		expect(failure instanceof Error && failure.message).toContain(
			"injected local write failure"
		);
		expect(await Bun.file(options.file).text()).toBe(source);
		expect(await Bun.file(fixture.path("keep.txt")).text()).toBe("unrelated");
	});

	for (const git of [false, true]) {
		test(`[BDD:PMEM-012,PMEM-015] failed verification restores ${mode} ${git ? "inside" : "outside"} Git without applied history`, async () => {
			const { fixture, source, project, options } = await renameFixture(
				git,
				privateMember
			);
			const outcome = await executeRename(
				{ ...options, verify: true, journal: git },
				project,
				{ dependencies: { runWithTypecheckGuard: failingVerification } }
			);
			expect(outcome.success).toBe(false);
			expect(outcome.rolledBack).toBe(true);
			expect(await Bun.file(options.file).text()).toBe(source);
			expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		});
	}

	test(`[BDD:PMEM-012] ${mode} verification exceptions restore snapshots before rejection`, async () => {
		const { source, project, options } = await renameFixture(
			false,
			privateMember
		);
		const failure: unknown = await executeRename(
			{ ...options, verify: true },
			project,
			{
				dependencies: {
					runWithTypecheckGuard: async (_project, apply) => {
						await apply();
						throw new Error("closing compiler failure");
					},
				},
			}
		).catch((error: unknown) => error);
		expect(failure).toMatchObject({
			rolledBack: true,
			rollbackAttempted: true,
		});
		expect(await Bun.file(options.file).text()).toBe(source);
	});

	test(`[BDD:PMEM-011,PMEM-013] ${mode} forced dirty verification failure preserves both user edits and the rename`, async () => {
		const { fixture, source, project, options } = await renameFixture(
			true,
			privateMember
		);
		const dirty = `${source}// user change\n`;
		await Bun.write(options.file, dirty);
		const blocked = await executeRename(options, project);
		expect(blocked.blocked).toBe(true);
		const outcome = await executeRename(
			{ ...options, verify: true, force: true },
			project,
			{ dependencies: { runWithTypecheckGuard: failingVerification } }
		);
		expect(outcome.success).toBe(false);
		expect(outcome.rolledBack).toBe(false);
		expect(outcome.worktreeDirtyRollbackDisabled).toBe(true);
		expect(await Bun.file(options.file).text()).toContain("amount");
		expect(await Bun.file(options.file).text()).toContain("// user change");
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}
