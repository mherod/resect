import { afterEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmod, link, mkdir, realpath, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { cleanup, makeTempDir } from "../commands/__test-helpers.ts";
import {
	finalizeRefactorRecovery,
	prepareRefactorRecovery,
	type RefactorRecoveryWrite,
	recoverRefactorBatch,
	refactorCheckpointPath,
	writeRefactorFile,
} from "./refactor-recovery.ts";

const directories: string[] = [];

afterEach(async () => {
	for (const directory of directories.splice(0)) {
		await cleanup(directory);
	}
});

async function fixture() {
	const directory = await makeTempDir("refactor-recovery");
	directories.push(directory);
	const root = path.join(await realpath(directory), "project");
	const recovery = path.join(directory, "checkpoints");
	await mkdir(root);
	return { root, recovery };
}

test("restores overwritten and deleted files and removes creations from a durable checkpoint", async () => {
	const { root, recovery } = await fixture();
	const existing = path.join(root, "existing.ts");
	const deleted = path.join(root, "deleted.ts");
	const created = path.join(root, "nested", "created.ts");
	const executableMode = 0o755;
	await Bun.write(existing, "export const original = 'café';\n");
	await Bun.write(deleted, "export const deleted = true;\n");
	await chmod(deleted, executableMode);
	const writes: RefactorRecoveryWrite[] = [
		{
			file: existing,
			before: await Bun.file(existing).text(),
			after: "updated\n",
		},
		{ file: deleted, before: await Bun.file(deleted).text(), after: null },
		{ file: created, before: null, after: "new\n" },
	];
	const checkpoint = await prepareRefactorRecovery(root, writes, recovery);
	for (const write of writes) {
		await writeRefactorFile(root, write, checkpoint.id);
	}
	expect(await Bun.file(existing).text()).toBe("updated\n");
	expect(await Bun.file(deleted).exists()).toBe(false);
	expect(await Bun.file(created).text()).toBe("new\n");

	const result = await recoverRefactorBatch(checkpoint.path, root);
	expect(result.pending).toEqual([]);
	expect(result.restored.toSorted()).toEqual(
		[created, deleted, existing].sort()
	);
	expect(await Bun.file(existing).text()).toBe(
		"export const original = 'café';\n"
	);
	expect(await Bun.file(deleted).text()).toBe("export const deleted = true;\n");
	expect((await stat(deleted)).mode.toString(8).endsWith("755")).toBe(true);
	expect(await Bun.file(created).exists()).toBe(false);
	await finalizeRefactorRecovery(checkpoint.path, root);
	expect(await Bun.file(checkpoint.path).exists()).toBe(false);
});

test("resumes after an interrupted exclusive link during apply and restoration", async () => {
	const { root, recovery } = await fixture();
	const created = path.join(root, "created.ts");
	const deleted = path.join(root, "deleted.ts");
	const contents = "export const checkpointed = true;\n";
	await Bun.write(deleted, contents);
	const deleteWrite = { file: deleted, before: contents, after: null };
	const writes = [
		{ file: created, before: null, after: contents },
		deleteWrite,
	];
	const id = randomUUID();
	const checkpoint = await prepareRefactorRecovery(root, writes, recovery, id);
	const discovered = refactorCheckpointPath(id, recovery);
	expect(await realpath(discovered)).toBe(checkpoint.path);

	const applyStage = interruptedStagePath(created, id, "apply");
	await mkdir(path.dirname(applyStage), { mode: 0o700 });
	await Bun.write(applyStage, contents);
	await link(applyStage, created);
	expect((await stat(created)).nlink).toBe(2);

	await writeRefactorFile(root, deleteWrite, id);
	const restoreStage = interruptedStagePath(deleted, id, "restore");
	await mkdir(path.dirname(restoreStage), { mode: 0o700 });
	await Bun.write(restoreStage, contents);
	await link(restoreStage, deleted);
	expect((await stat(deleted)).nlink).toBe(2);

	expect(await recoverRefactorBatch(discovered, root)).toEqual({
		restored: [created, deleted],
		pending: [],
	});
	expect(await Bun.file(created).exists()).toBe(false);
	expect(await Bun.file(deleted).text()).toBe(contents);
	expect((await stat(deleted)).nlink).toBe(1);
	expect(await Bun.file(applyStage).exists()).toBe(false);
	expect(await Bun.file(restoreStage).exists()).toBe(false);
});

test("reports which packages to rebuild when resuming recovery from disk", async () => {
	const { root, recovery } = await fixture();
	const file = path.join(root, "created.ts");
	const writes = [{ file, before: null, after: "new\n" }];
	const builds = ["provider", "consumer"];
	const id = randomUUID();
	const checkpoint = await prepareRefactorRecovery(
		root,
		writes,
		recovery,
		id,
		builds
	);
	const report = await recoverRefactorBatch(checkpoint.path, root);
	expect(report).toEqual({
		restored: [file],
		pending: [],
		rebuildAfterRecovery: builds,
	});
});

function interruptedStagePath(
	file: string,
	id: string,
	phase: "apply" | "restore",
	filename = "contents"
): string {
	const suffix = createHash("sha256").update(path.basename(file)).digest("hex");
	return path.join(
		path.dirname(file),
		`.resect-refactor-${id}-${suffix}-${phase}.tmp`,
		filename
	);
}

test("resumes after interrupted apply and restore writes leave partial bytes", async () => {
	const { root, recovery } = await fixture();
	const existing = path.join(root, "existing.ts");
	const created = path.join(root, "created.ts");
	const original = "export const existing = 'before';\n";
	const updated = "export const existing = 'after';\n";
	await Bun.write(existing, original);
	const update = { file: existing, before: original, after: updated };
	const create = {
		file: created,
		before: null,
		after: "export const created = true;\n",
	};
	const checkpoint = await prepareRefactorRecovery(
		root,
		[update, create],
		recovery
	);
	await writeRefactorFile(root, update, checkpoint.id);
	const partialApply = interruptedStagePath(
		created,
		checkpoint.id,
		"apply",
		"partial"
	);
	const partialRestore = interruptedStagePath(
		existing,
		checkpoint.id,
		"restore",
		"partial"
	);
	for (const partial of [partialApply, partialRestore]) {
		await mkdir(path.dirname(partial), { mode: 0o700 });
		await Bun.write(partial, "export const");
	}

	expect(await recoverRefactorBatch(checkpoint.path, root)).toEqual({
		restored: [created, existing],
		pending: [],
	});
	expect(await Bun.file(existing).text()).toBe(original);
	expect(await Bun.file(created).exists()).toBe(false);
	for (const partial of [partialApply, partialRestore]) {
		await assert.rejects(stat(path.dirname(partial)), { code: "ENOENT" });
	}
});

test("leaves unknown staging data and existing checkpoints in place", async () => {
	const { root, recovery } = await fixture();
	const target = path.join(root, "created.ts");
	const write = { file: target, before: null, after: "planned\n" };
	const id = randomUUID();
	const checkpoint = await prepareRefactorRecovery(root, [write], recovery, id);
	const savedCheckpoint = await Bun.file(checkpoint.path).text();
	await assert.rejects(
		prepareRefactorRecovery(root, [write], recovery, id),
		/EEXIST/u
	);
	expect(await Bun.file(checkpoint.path).text()).toBe(savedCheckpoint);

	const stage = interruptedStagePath(target, id, "apply");
	await mkdir(path.dirname(stage), { mode: 0o700 });
	await Bun.write(stage, "unknown\n");
	await assert.rejects(writeRefactorFile(root, write, id), /EEXIST/u);
	expect(await recoverRefactorBatch(checkpoint.path, root)).toEqual({
		restored: [],
		pending: [
			{
				file: target,
				reason: expect.stringContaining("do not match the checkpoint"),
			},
		],
	});
	expect(await Bun.file(stage).text()).toBe("unknown\n");
	expect(await Bun.file(checkpoint.path).exists()).toBe(true);
	expect(await Bun.file(target).exists()).toBe(false);
});

test("reports partial rollback and retries without overwriting an intervening edit", async () => {
	const { root, recovery } = await fixture();
	const first = path.join(root, "first.ts");
	const second = path.join(root, "second.ts");
	await Bun.write(first, "first");
	await Bun.write(second, "second");
	const writes = [
		{ file: first, before: "first", after: "first changed" },
		{ file: second, before: "second", after: "second changed" },
	];
	const checkpoint = await prepareRefactorRecovery(root, writes, recovery);
	for (const write of writes) {
		await writeRefactorFile(root, write);
	}
	await Bun.write(second, "user edit");
	const result = await recoverRefactorBatch(checkpoint.path, root);
	expect(result.restored).toEqual([first]);
	expect(result.pending).toEqual([
		{ file: second, reason: expect.stringContaining("differ from both") },
	]);
	expect(await Bun.file(second).text()).toBe("user edit");
	expect(await Bun.file(checkpoint.path).exists()).toBe(true);

	await Bun.write(second, "second changed");
	expect(await recoverRefactorBatch(checkpoint.path, root)).toEqual({
		restored: [first, second],
		pending: [],
	});
	expect(await Bun.file(second).text()).toBe("second");
});

test("refuses stale inputs, metadata paths, and symlink escapes before writing", async () => {
	const { root, recovery } = await fixture();
	const file = path.join(root, "src.ts");
	await Bun.write(file, "already changed");
	await mkdir(recovery, { mode: 0o700 });
	await symlink(recovery, path.join(root, "linked"), "dir");
	await assert.rejects(
		prepareRefactorRecovery(
			root,
			[{ file, before: "original", after: "new" }],
			recovery
		),
		/changed since planning/u
	);
	await assert.rejects(
		prepareRefactorRecovery(
			root,
			[{ file: ".git/config", before: null, after: "new" }],
			recovery
		),
		/outside the writable workspace/u
	);
	await assert.rejects(
		prepareRefactorRecovery(
			root,
			[{ file: "linked/new.ts", before: null, after: "new" }],
			recovery
		),
		/not a regular directory/u
	);
	await assert.rejects(
		writeRefactorFile(root, { file, before: "original", after: "new" }),
		/changed since it was checked/u
	);
	expect(await Bun.file(file).text()).toBe("already changed");
	expect(await Bun.file(path.join(recovery, "new.ts")).exists()).toBe(false);
});

test("rejects a checkpoint opened from a different workspace", async () => {
	const { root, recovery } = await fixture();
	const extraRoot = path.join(root, "other");
	await mkdir(extraRoot);
	const checkpoint = await prepareRefactorRecovery(
		root,
		[{ file: "new.ts", before: null, after: "new" }],
		recovery
	);
	await assert.rejects(
		recoverRefactorBatch(checkpoint.path, extraRoot),
		/does not belong/u
	);
	expect(await Bun.file(checkpoint.path).exists()).toBe(true);
});
