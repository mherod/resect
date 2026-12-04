import { afterEach, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { readOperationJournal } from "../core/journal.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeMoveDirectory } from "./move-directory.ts";
import { directoryFixture } from "./move-directory-test-helpers.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

test("[BDD:DIRM-007,DIRM-009] real before/after compiler verification preserves runtime behavior", async () => {
	const { files, project, source, target } = await directoryFixture();
	const result = await executeMoveDirectory({ source, target }, project);
	expect(result.success).toBe(true);
	expect(result.delta?.newErrors).toEqual([]);
	expect(result.delta?.verificationIncomplete).toBe(false);
	expect((await import(files.path("src/use.ts"))).result).toBe(3);
});

for (const unsupported of [{ workspace: true }, { transform: "missing.js" }]) {
	test(`[BDD:DIRM-004,DIRM-006] unsupported options ${JSON.stringify(unsupported)} refuse without history or writes`, async () => {
		const { files, project, source, target } = await directoryFixture();
		const result = await executeMoveDirectory(
			{
				source,
				target,
				force: true,
				verify: false,
				journal: true,
				...unsupported,
			},
			project
		);
		expect(result.success).toBe(false);
		expect(result.result?.errors[0]?.code).toBe("InvalidScope");
		expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
		expect((await readOperationJournal(files.dir)).entries).toEqual([]);
	});
}

test("[BDD:DIRM-010] late consumer edits survive prewrite refusal", async () => {
	const { files, project, source, target } = await directoryFixture();
	const result = await executeMoveDirectory(
		{ source, target, verify: false },
		project,
		{
			dependencies: {
				checkRollbackSafeWorktree: async () => {
					await Bun.write(
						files.path("src/use.ts"),
						"export const result = 99;\n"
					);
					return {
						blocked: false,
						dirty: false,
						rollbackEnabled: true,
						worktreeDirtyRollbackDisabled: false,
					};
				},
			},
		}
	);
	expect(result.success).toBe(false);
	expect(result.result?.errors[0]?.message).toContain("Source changed");
	expect(result.result?.errors[0]?.code).toBe("StaleSource");
	expect(result.result?.errors[0]?.message).not.toContain("Rollback failed");
	expect(await Bun.file(files.path("src/use.ts")).text()).toBe(
		"export const result = 99;\n"
	);
	expect(await readdir(files.path("src"))).not.toContain("domain");
});

test("[BDD:DIRM-013] failed case rename and failed cleanup report the actual temporary tree", async () => {
	const { files, project, source } = await directoryFixture({}, true);
	await Bun.write(files.path("keep.txt"), "user work\n");
	let moves = 0;
	setRuntime({
		...bunRuntime,
		process: {
			...bunRuntime.process,
			exec: async (command, options) => {
				if (command[0] === "git" && command[1] === "mv" && ++moves > 1) {
					return {
						stdout: "",
						stderr: "injected case rename failure",
						exitCode: 1,
						termination: { kind: "exit", exitCode: 1 },
						outputTruncated: false,
					};
				}
				return bunRuntime.process.exec(command, options);
			},
		},
	});
	const result = await executeMoveDirectory(
		{ source, target: files.path("src/Cart"), force: true, verify: false },
		project
	);
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(false);
	expect(result.worktreeDirtyRollbackDisabled).toBe(true);
	const temporary = result.result?.retainedPaths?.find(
		(file) => file.includes(".resect-tmp-") && !file.endsWith(".ts")
	);
	expect(temporary).toBeDefined();
	expect(await Bun.file(`${temporary}/a.ts`).exists()).toBe(true);
	expect(result.result?.errors[0]?.message).toContain(
		"injected case rename failure"
	);
	expect(await Bun.file(files.path("keep.txt")).text()).toBe("user work\n");
});
