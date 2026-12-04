import { afterEach, expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { readOperationJournal } from "../core/journal.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeMoveDirectory } from "./move-directory.ts";
import { directoryFixture } from "./move-directory-test-helpers.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

const failingVerification: MutationPipelineDependencies["runWithTypecheckGuard"] =
	async (_project, apply) => ({
		result: await apply(),
		delta: {
			success: false,
			errorsBefore: [],
			errorsAfter: ["closing failure"],
			newErrors: ["closing failure"],
			fixedErrors: [],
			verificationIncomplete: false,
		},
	});

test("[BDD:DIRM-001,DIRM-007,DIRM-009] apply one directory transaction and preserve empty children", async () => {
	const { files, project, source, target } = await directoryFixture();
	let guards = 0;
	let checks = 0;
	const outcome = await executeMoveDirectory({ source, target }, project, {
		dependencies: {
			checkRollbackSafeWorktree: async () => {
				guards++;
				return {
					blocked: false,
					dirty: false,
					rollbackEnabled: true,
					worktreeDirtyRollbackDisabled: false,
				};
			},
			runWithTypecheckGuard: async (_project, apply, options) => {
				checks++;
				expect(
					options?.translateBeforeFile?.(files.path("src/cart/a.ts"))
				).toBe(files.path("src/domain/cart/a.ts"));
				return {
					result: await apply(),
					delta: {
						success: true,
						errorsBefore: [],
						errorsAfter: [],
						newErrors: [],
						fixedErrors: [],
						verificationIncomplete: false,
					},
				};
			},
		},
	});
	expect(outcome.success).toBe(true);
	expect(guards).toBe(1);
	expect(checks).toBe(1);
	expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(false);
	expect(await Bun.file(files.path("src/domain/cart/a.ts")).text()).toContain(
		'from "./nested/b"'
	);
	expect((await stat(files.path("src/domain/cart/empty"))).isDirectory()).toBe(
		true
	);
	expect(await Bun.file(files.path("src/use.ts")).text()).toContain(
		'from "./domain/cart"'
	);
	expect((await import(files.path("src/use.ts"))).result).toBe(3);
});

for (const git of [false, true]) {
	for (const caseOnly of [false, true]) {
		test(`[BDD:DIRM-008,DIRM-012] closing failure restores tree, casing, empty children and importers (git=${git}, case=${caseOnly})`, async () => {
			const { files, project, source, target } = await directoryFixture(
				{},
				git
			);
			const original = await Bun.file(files.path("src/use.ts")).text();
			const outcome = await executeMoveDirectory(
				{
					source,
					target: caseOnly ? files.path("src/Cart") : target,
					journal: git,
				},
				project,
				{ dependencies: { runWithTypecheckGuard: failingVerification } }
			);
			expect(outcome.success).toBe(false);
			expect(outcome.rolledBack).toBe(true);
			expect(outcome.result?.retainedPaths).toEqual([]);
			expect((await readOperationJournal(files.dir)).entries).toEqual([]);
			expect(await Bun.file(files.path("src/use.ts")).text()).toBe(original);
			expect(await readdir(files.path("src"))).toContain("cart");
			expect(await readdir(files.path("src"))).not.toContain(
				caseOnly ? "Cart" : "domain"
			);
			expect((await stat(files.path("src/cart/empty"))).isDirectory()).toBe(
				true
			);
			if (git) {
				expect(
					(
						await bunRuntime.process.exec(["git", "status", "--porcelain"], {
							cwd: files.dir,
						})
					).stdout.trim()
				).toBe("");
			}
		});
	}
}

for (const fault of ["write", "rename"]) {
	test(`[BDD:DIRM-012] ${fault} throwing after mutation recovers without verification`, async () => {
		const { files, project, source, target } = await directoryFixture();
		const original = await Bun.file(files.path("src/use.ts")).text();
		let failed = false;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, content) => {
					await bunRuntime.fs.writeFile(file, content);
					if (fault === "write" && !failed) {
						failed = true;
						throw new Error("injected write failure");
					}
				},
				rename: async (from, to) => {
					await bunRuntime.fs.rename(from, to);
					if (fault === "rename" && !failed) {
						failed = true;
						throw new Error("injected rename failure");
					}
				},
			},
		});
		const outcome = await executeMoveDirectory(
			{ source, target, verify: false },
			project
		);
		expect(outcome.success).toBe(false);
		expect(outcome.rolledBack).toBe(true);
		expect(outcome.result?.errors[0]?.message).toContain(
			`injected ${fault} failure`
		);
		expect(await Bun.file(files.path("src/use.ts")).text()).toBe(original);
		expect(await readdir(files.path("src"))).not.toContain("domain");
		expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
	});
}

test("[BDD:DIRM-011,DIRM-013] forced dirty failure retains applied paths and unrelated edits", async () => {
	const { files, project, source, target } = await directoryFixture({}, true);
	await Bun.write(files.path("keep.txt"), "user work\n");
	const blocked = await executeMoveDirectory(
		{ source, target, verify: false },
		project
	);
	expect(blocked.blocked).toBe(true);
	const outcome = await executeMoveDirectory(
		{ source, target, force: true },
		project,
		{ dependencies: { runWithTypecheckGuard: failingVerification } }
	);
	expect(outcome.success).toBe(false);
	expect(outcome.rolledBack).toBe(false);
	expect(outcome.worktreeDirtyRollbackDisabled).toBe(true);
	expect(outcome.result?.retainedPaths).toContain(target);
	expect(outcome.result?.retainedPaths).toContain(files.path("src/use.ts"));
	expect(await Bun.file(files.path("keep.txt")).text()).toBe("user work\n");
	expect(await Bun.file(files.path("src/domain/cart/a.ts")).exists()).toBe(
		true
	);
});
