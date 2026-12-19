import { expect, test } from "bun:test";
import { link, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import {
	createProjectFixtures,
	runGitCommand,
} from "../commands/__test-helpers.ts";
import { prepareWorkspaceReport } from "./project-context.ts";
import { applyVerifiedWorkspaceChanges } from "./workspace-mutation.ts";

const fixture = createProjectFixtures();
const before = "export const key=1;\n";
const after = "export const key=2;\n";
const config = JSON.stringify({
	compilerOptions: { types: [] },
	include: ["*.ts"],
});
async function setup(git = true) {
	const work = await fixture({
		name: "verified-hygiene",
		outsideRepo: true,
		git,
		files: {
			"package.json": '{"workspaces":["packages/*"]}',
			"packages/a/package.json": '{"name":"a"}',
			"packages/a/tsconfig.json": config,
			"packages/a/one.ts": before,
			"packages/b/package.json": '{"name":"b"}',
			"packages/b/tsconfig.json": config,
			"packages/b/two.ts": before,
			".gitignore": "file-alias\n",
			other: "unrelated",
		},
	});
	const directory = await realpath(work.dir);
	const a = path.join(directory, "packages/a/one.ts");
	const b = path.join(directory, "packages/b/two.ts");
	const changes = [a, b].map((file) => ({ file, before, after }));
	const context = await prepareWorkspaceReport({ directory });
	const apply = async (
		dependencies?: Parameters<typeof applyVerifiedWorkspaceChanges>[2]
	) =>
		applyVerifiedWorkspaceChanges(context, changes, {
			check: async () => ({ incomplete: false, errors: [] }),
			...dependencies,
		});
	return { a, b, directory, context, changes, apply };
}

test.each([
	"staged",
	"unstaged",
	"untracked",
	"no-repo",
	"assume-unchanged",
	"hard-link",
])("[BDD:WSH-017] refuse unsafe workspace %s without writing", async (kind) => {
	const { a, b, directory, apply } = await setup(kind !== "no-repo");
	if (kind === "staged" || kind === "unstaged") {
		await writeFile(path.join(directory, "other"), "pending");
	}
	if (kind === "staged") {
		await runGitCommand(directory, ["add", "other"]);
	}
	if (kind === "untracked") {
		await writeFile(path.join(directory, "untracked"), "pending");
	}
	if (kind === "assume-unchanged") {
		await runGitCommand(directory, [
			"update-index",
			"--assume-unchanged",
			"packages/b/two.ts",
		]);
	}
	if (kind === "hard-link") {
		await link(a, path.join(directory, "file-alias"));
	}
	let writes = 0;
	const result = await apply({
		async write() {
			writes++;
		},
	});
	expect(writes).toBe(0);
	expect(result.success).toBe(false);
	expect(result.errors.join(" ")).toBeTruthy();
	expect(await Bun.file(a).text()).toBe(before);
	expect(await Bun.file(b).text()).toBe(before);
	if (kind === "staged") {
		expect(
			await runGitCommand(directory, ["diff", "--cached", "--name-only"])
		).toContain("other");
	}
});

test("[BDD:WSH-018,WSH-020] revalidate every planned input after the baseline and before writing any file", async () => {
	const { a, b, apply } = await setup();
	let writes = 0;
	const result = await apply({
		async check(project) {
			if (project.rootDir.endsWith("/b")) {
				await writeFile(b, "user edit");
			}
			return { incomplete: false, errors: [] };
		},
		async write() {
			writes++;
		},
	});
	expect(result.success).toBe(false);
	expect(writes).toBe(0);
	expect(await Bun.file(a).text()).toBe(before);
	expect(await Bun.file(b).text()).toBe("user edit");
});

test.each([
	false,
	true,
])("[BDD:WSH-021] later write failure restores every changed file including write-then-throw=%s", async (wrote) => {
	const { a, b, apply, directory } = await setup();
	const result = await apply({
		async write(file, text) {
			if (file === b && text === after) {
				if (wrote) {
					await writeFile(file, text);
				}
				await writeFile(path.join(directory, "other"), "concurrent");
				throw new Error("second package write failed");
			}
			await writeFile(file, text);
		},
	});
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(true);
	expect(result.errors.join(" ")).toContain("second package write failed");
	expect(result.unrestoredFiles).toEqual([]);
	expect(await Bun.file(a).text()).toBe(before);
	expect(await Bun.file(b).text()).toBe(before);
	expect(await Bun.file(path.join(directory, "other")).text()).toBe(
		"concurrent"
	);
	expect(
		await runGitCommand(directory, ["diff", "--cached", "--name-only"])
	).toBe("");
});

test.each([
	"incomplete",
	"regression",
	"exception",
])("[BDD:WSH-022,WSH-023] restore both packages and name failed closing configuration for %s", async (kind) => {
	const { a, b, apply } = await setup();
	const result = await apply({
		async check(project) {
			if (
				project.rootDir.endsWith("/b") &&
				(await Bun.file(b).text()) === after
			) {
				if (kind === "exception") {
					throw new Error("compiler crashed");
				}
				return {
					incomplete: kind === "incomplete",
					errors: ["two.ts(1,1): error TS2322: new problem"],
				};
			}
			return { incomplete: false, errors: [] };
		},
	});
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(true);
	expect(result.checks.map((item) => item.phase)).toEqual([
		"baseline",
		"baseline",
		"closing",
		"closing",
	]);
	expect(result.errors.join(" ")).toContain("packages/b/tsconfig.json");
	expect(await Bun.file(a).text()).toBe(before);
	expect(await Bun.file(b).text()).toBe(before);
});

test("[BDD:WSH-024] disclose original failure, intervening changes and failed restorations independently", async () => {
	const { a, b, apply } = await setup();
	const result = await apply({
		async write(file, text) {
			if (file === a && text === before) {
				throw new Error("restore blocked");
			}
			await writeFile(file, text);
			if (file === b && text === after) {
				await writeFile(b, "intervening change");
				throw new Error("failed after write");
			}
		},
	});
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(false);
	expect(result.errors.join(" ")).toContain("failed after write");
	expect(result.errors.join(" ")).toContain("restore blocked");
	expect(result.unrestoredFiles).toEqual([a, b]);
	expect(await Bun.file(a).text()).toBe(after);
	expect(await Bun.file(b).text()).toBe("intervening change");
});

test.each([
	["--assume-unchanged", "packages/b/tsconfig.json"],
	["--skip-worktree", "other"],
])("[BDD:WSH-017] hidden pending change with %s in %s blocks every edit", async (flag, file) => {
	const { a, b, directory, apply } = await setup();
	await runGitCommand(directory, ["update-index", flag, file]);
	const hidden = path.join(directory, file);
	await writeFile(hidden, "pending content");
	expect(await runGitCommand(directory, ["status", "--porcelain"])).toBe("");
	let writes = 0;
	const result = await apply({
		async write() {
			writes++;
		},
	});
	expect(writes).toBe(0);
	expect(result.success).toBe(false);
	expect(result.errors.join(" ")).toContain(file);
	expect(await Bun.file(hidden).text()).toBe("pending content");
	expect(await Bun.file(a).text()).toBe(before);
	expect(await Bun.file(b).text()).toBe(before);
});
