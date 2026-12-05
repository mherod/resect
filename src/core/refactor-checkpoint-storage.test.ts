import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { chmod, mkdir, readdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import { cleanup, makeTempDir } from "../commands/__test-helpers.ts";
import {
	prepareRefactorRecovery,
	recoverRefactorBatch,
	writeRefactorFile,
} from "./refactor-recovery.ts";

test("refuses a symlink at the recovery storage path before recording a checkpoint", async () => {
	const root = await realpath(await makeTempDir("refactor-checkpoint-symlink"));
	try {
		const storage = path.join(root, "private");
		const alias = path.join(root, "checkpoint-alias");
		await mkdir(storage, { mode: 0o700 });
		await symlink(storage, alias, "dir");
		await assert.rejects(
			prepareRefactorRecovery(root, [], alias),
			/checkpoint storage is not a private directory/u
		);
		expect(await readdir(storage)).toEqual([]);
	} finally {
		await cleanup(root);
	}
});

test("rejects shared checkpoint storage before prepare or recovery", async () => {
	const root = await realpath(await makeTempDir("refactor-checkpoint-shared"));
	try {
		const storage = path.join(root, "checkpoints");
		const file = path.join(root, "source.ts");
		const write = { file, before: "original\n", after: "replacement\n" };
		await Bun.write(file, write.before);
		await mkdir(storage);
		await chmod(storage, 0o777);
		await assert.rejects(
			prepareRefactorRecovery(root, [write], storage),
			/checkpoint storage is not a private directory/u
		);
		expect(await readdir(storage)).toEqual([]);
		await chmod(storage, 0o700);
		const checkpoint = await prepareRefactorRecovery(root, [write], storage);
		await writeRefactorFile(root, write, checkpoint.id);
		await chmod(storage, 0o777);
		await assert.rejects(
			recoverRefactorBatch(checkpoint.path, root),
			/checkpoint storage is not a private directory/u
		);
		expect(await Bun.file(file).text()).toBe(write.after);
		expect(await Bun.file(checkpoint.path).exists()).toBe(true);
	} finally {
		await cleanup(root);
	}
});

test("rejects a recovery checkpoint with permissions for other users", async () => {
	const root = await realpath(
		await makeTempDir("refactor-checkpoint-file-mode")
	);
	try {
		const storage = path.join(root, "checkpoints");
		const checkpoint = await prepareRefactorRecovery(root, [], storage);
		await chmod(checkpoint.path, 0o640);
		await assert.rejects(
			recoverRefactorBatch(checkpoint.path, root),
			/Invalid refactor checkpoint file/u
		);
		expect(await Bun.file(checkpoint.path).exists()).toBe(true);
		await chmod(checkpoint.path, 0o600);
		expect(await recoverRefactorBatch(checkpoint.path, root)).toEqual({
			restored: [],
			pending: [],
		});
	} finally {
		await cleanup(root);
	}
});
