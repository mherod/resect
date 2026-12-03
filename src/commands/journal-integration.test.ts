import { describe, expect, test } from "bun:test";
import path from "node:path";
import { readOperationJournal } from "../core/journal.ts";
import { makeProject, runCli, runGitCommand } from "./__test-helpers.ts";

async function makeRepository(
	name: string,
	files: Record<string, string>,
	tsconfig: Record<string, unknown> = {
		compilerOptions: { noEmit: true, strict: true },
		include: ["src/**/*.ts"],
	}
): Promise<string> {
	const fixture = await makeProject({
		name,
		files,
		git: true,
		outsideRepo: true,
		tsconfig,
	});
	return fixture.dir;
}

async function runJournalCli(
	dir: string,
	...args: string[]
): Promise<{ exitCode: number | null; stderr: string; stdout: string }> {
	return runCli(args, {
		cwd: dir,
		env: {
			PATH: `${path.resolve(import.meta.dir, "../../node_modules/.bin")}${path.delimiter}${globalThis.process.env.PATH ?? ""}`,
		},
	});
}

async function readJournalSummary(
	dir: string
): Promise<{ command: string | undefined; entryCount: number }> {
	const journal = await readOperationJournal(dir);
	return {
		command: journal.entries[0]?.command,
		entryCount: journal.entries.length,
	};
}

describe("journaled CLI mutations", () => {
	test("a retained move with incomplete verification remains undoable", async () => {
		const original = "export const value = 1;\n";
		const consumer = 'import { value } from "./a";\nexport { value };\n';
		const dir = await makeRepository(
			"journal-incomplete-move",
			{
				"src/a.ts": original,
				"src/use.ts": consumer,
				"notes.txt": "original notes\n",
			},
			{
				compilerOptions: {
					noEmit: true,
					types: ["resect-deliberately-missing-types"],
				},
				include: ["src/**/*.ts"],
			}
		);
		const project = path.join(dir, "tsconfig.json");
		const source = path.join(dir, "src/a.ts");
		const target = path.join(dir, "src/moved/a.ts");
		const move = await runJournalCli(
			dir,
			"move",
			source,
			target,
			"--project",
			project,
			"--journal",
			"--json"
		);
		const report = JSON.parse(move.stdout);
		expect(move.exitCode, move.stderr).toBe(1);
		expect(report.success).toBe(false);
		expect(report.typecheck.verificationIncomplete).toBe(true);
		expect(report.rolledBack).toBe(false);
		expect(await Bun.file(target).exists()).toBe(true);
		const entry = (await readOperationJournal(dir)).entries[0];
		expect(entry?.id).toBeString();
		expect(report.journalEntryId).toBe(entry?.id);
		expect(entry?.modifiedFiles.map((file) => file.path).sort()).toEqual([
			"src/a.ts",
			"src/moved/a.ts",
			"src/use.ts",
		]);

		const preview = await runJournalCli(
			dir,
			"undo",
			"--project",
			project,
			"--dry-run",
			"--json"
		);
		expect(preview.exitCode, preview.stderr).toBe(0);
		const previewReport = JSON.parse(preview.stdout);
		expect(previewReport.entry.id).toBe(entry?.id);
		expect(previewReport.restoredFiles.sort()).toEqual([
			"src/a.ts",
			"src/moved/a.ts",
			"src/use.ts",
		]);
		expect(await Bun.file(target).exists()).toBe(true);
		await Bun.write(target, `${original}// later edit\n`);
		const changedTarget = await runJournalCli(
			dir,
			"undo",
			"--project",
			project,
			"--no-verify",
			"--json"
		);
		expect(changedTarget.exitCode).toBe(1);
		expect(`${changedTarget.stdout}${changedTarget.stderr}`).toContain(
			"has changed since operation"
		);
		expect(await Bun.file(target).text()).toBe(`${original}// later edit\n`);
		await Bun.write(target, original);
		const notes = path.join(dir, "notes.txt");
		await Bun.write(notes, "later notes\n");
		const unrelated = await runJournalCli(
			dir,
			"undo",
			"--project",
			project,
			"--no-verify",
			"--json"
		);
		expect(unrelated.exitCode).toBe(1);
		expect(`${unrelated.stdout}${unrelated.stderr}`).toContain(
			"unrelated changes"
		);
		expect(await Bun.file(notes).text()).toBe("later notes\n");
		expect(await Bun.file(target).exists()).toBe(true);
		await Bun.write(notes, "original notes\n");
		const verifiedUndo = await runJournalCli(
			dir,
			"undo",
			"--project",
			project,
			"--json"
		);
		expect(verifiedUndo.exitCode).toBe(1);
		expect(
			JSON.parse(verifiedUndo.stdout).verification.verificationIncomplete
		).toBe(true);
		expect(await Bun.file(target).exists()).toBe(true);
		expect(await Bun.file(source).exists()).toBe(false);
		expect(
			(await readOperationJournal(dir)).entries[0]?.undoneAt
		).toBeUndefined();
		const undo = await runJournalCli(
			dir,
			"undo",
			"--project",
			project,
			"--no-verify",
			"--json"
		);
		expect(undo.exitCode, undo.stderr).toBe(0);
		expect(await Bun.file(source).text()).toBe(original);
		expect(await Bun.file(target).exists()).toBe(false);
		expect(await Bun.file(path.join(dir, "src/use.ts")).text()).toBe(consumer);
		expect(
			await runGitCommand(dir, ["status", "--porcelain", "--", "src"])
		).toBe("");
		expect(
			await runGitCommand(dir, ["diff", "--cached", "--name-status"])
		).toBe("");
	});

	test("move records an entry that the undo command restores", async () => {
		const dir = await makeRepository("journal-move", {
			"src/a.ts": "export const value = 1;\n",
			"src/use.ts": 'import { value } from "./a";\nexport { value };\n',
		});
		const project = path.join(dir, "tsconfig.json");
		const source = path.join(dir, "src/a.ts");
		const target = path.join(dir, "src/moved/a.ts");
		const move = await runJournalCli(
			dir,
			"move",
			source,
			target,
			"--project",
			project,
			"--journal",
			"--no-verify",
			"--json"
		);

		expect(move.exitCode, move.stderr).toBe(0);
		expect(await readJournalSummary(dir)).toEqual({
			command: "move",
			entryCount: 1,
		});
		expect(await Bun.file(target).exists()).toBe(true);

		const undo = await runJournalCli(
			dir,
			"undo",
			"--project",
			project,
			"--no-verify",
			"--json"
		);
		expect(undo.exitCode, undo.stderr).toBe(0);
		expect(await Bun.file(source).exists()).toBe(true);
		expect(await Bun.file(target).exists()).toBe(false);
	});

	test("rename records an entry when journaling is enabled", async () => {
		const dir = await makeRepository("journal-rename", {
			"src/a.ts": "export const before = 1;\n",
			"src/use.ts": 'import { before } from "./a";\nexport { before };\n',
		});
		const result = await runJournalCli(
			dir,
			"rename",
			path.join(dir, "src/a.ts"),
			"before",
			"after",
			"--project",
			path.join(dir, "tsconfig.json"),
			"--journal",
			"--no-verify",
			"--json"
		);

		expect(result.exitCode, result.stderr).toBe(0);
		expect(await readJournalSummary(dir)).toEqual({
			command: "rename",
			entryCount: 1,
		});
	});

	test("alias records an entry when journaling is enabled", async () => {
		const dir = await makeRepository(
			"journal-alias",
			{
				"src/a.ts": "export const value = 1;\n",
				"src/use.ts": 'import { value } from "./a";\nexport { value };\n',
			},
			{
				compilerOptions: {
					baseUrl: ".",
					noEmit: true,
					paths: { "@/*": ["src/*"] },
					strict: true,
				},
				include: ["src/**/*.ts"],
			}
		);
		const result = await runJournalCli(
			dir,
			"alias",
			path.join(dir, "src/use.ts"),
			"--prefer",
			"alias",
			"--project",
			path.join(dir, "tsconfig.json"),
			"--journal",
			"--no-verify",
			"--json"
		);

		expect(result.exitCode, result.stderr).toBe(0);
		expect(await readJournalSummary(dir)).toEqual({
			command: "alias",
			entryCount: 1,
		});
	});

	test("tidy --fix records its successful fix batch", async () => {
		const dir = await makeRepository("journal-tidy", {
			"src/util.ts": `
export function helper() {
	return 1;
}

export function usedInternal() {
	return helper();
}
`,
		});
		const result = await runJournalCli(
			dir,
			"tidy",
			path.join(dir, "src"),
			"--experimental",
			"--fix=dead-exports",
			"--journal",
			"--json"
		);

		expect(result.exitCode, result.stderr).toBe(0);
		expect(await readJournalSummary(dir)).toEqual({
			command: "tidy",
			entryCount: 1,
		});
	});
});
