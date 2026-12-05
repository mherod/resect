import { createHash, randomUUID } from "node:crypto";
import {
	link,
	lstat,
	mkdir,
	open,
	readFile,
	realpath,
	rename,
	statfs,
	unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { isWithinPath } from "./path-utils.ts";

const CHECKPOINT_FILE = /^resect-refactor-([0-9a-f-]{36})\.json$/iu;
const CHECKPOINT_DIRECTORY = path.join(tmpdir(), "resect-refactor-recovery");
const CHECKPOINT_MODE = 0o600;
const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o666;
const PERMISSIONS_MASK = 0o777;
const hash = (contents: string): string =>
	createHash("sha256").update(contents).digest("hex");

const checkpointEntrySchema = z.object({
	file: z.string(),
	before: z.string().nullable(),
	afterHash: z.string().length(64).nullable(),
	mode: z.number().int().min(0).max(PERMISSIONS_MASK).nullable(),
});
const checkpointSchema = z.object({
	version: z.literal(1),
	id: z.uuid(),
	root: z.string(),
	writes: z.array(checkpointEntrySchema),
});
type CheckpointEntry = z.infer<typeof checkpointEntrySchema>;
type StagingPhase = "apply" | "restore";

export interface RefactorRecoveryWrite {
	file: string;
	before: string | null;
	after: string | null;
}

export interface RefactorRecoveryResult {
	restored: string[];
	pending: { file: string; reason: string }[];
}

function hasCode(error: unknown, ...codes: string[]): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		codes.some((code) => code === error.code)
	);
}

async function statIfPresent(file: string) {
	try {
		return await lstat(file);
	} catch (error) {
		if (hasCode(error, "ENOENT")) {
			return null;
		}
		throw error;
	}
}

function relativeFile(root: string, file: string): string {
	const relative = path.relative(root, path.resolve(root, file));
	if (
		!(relative && isWithinPath(root, path.resolve(root, file))) ||
		relative.split(path.sep).some((segment) => segment.toLowerCase() === ".git")
	) {
		throw new Error(
			`Refactor path is outside the writable workspace: ${file}.`
		);
	}
	return relative;
}

/** Verify every existing parent before following it or creating a child. */
async function existingParent(root: string, relative: string): Promise<string> {
	let parent = root;
	const segments = relative.split(path.sep).slice(0, -1);
	for (const segment of segments) {
		const child = path.join(parent, segment);
		const info = await statIfPresent(child);
		if (!info) {
			break;
		}
		if (!info.isDirectory()) {
			throw new Error(`Refactor parent is not a regular directory: ${child}.`);
		}
		if (await statIfPresent(path.join(child, ".git"))) {
			throw new Error(`Refactor path enters a nested repository: ${child}.`);
		}
		parent = child;
	}
	return parent;
}

async function readSnapshot(root: string, relative: string) {
	const file = path.join(root, relative);
	const parent = await existingParent(root, relative);
	const info = parent === path.dirname(file) ? await statIfPresent(file) : null;
	if (!info) {
		return { file, parent, contents: null, mode: null };
	}
	if (!(info.isFile() && info.nlink === 1)) {
		throw new Error(`Refactor target is not a single regular file: ${file}.`);
	}
	const bytes = await readFile(file);
	const contents = bytes.toString("utf8");
	if (!bytes.equals(Buffer.from(contents))) {
		throw new Error(`Refactor target is not UTF-8 text: ${file}.`);
	}
	return { file, parent, contents, mode: info.mode % (PERMISSIONS_MASK + 1) };
}

async function syncDirectory(directory: string): Promise<void> {
	try {
		const handle = await open(directory, "r");
		try {
			await handle.sync();
		} finally {
			await handle.close();
		}
	} catch (error) {
		if (
			!(
				hasCode(error, "EINVAL", "ENOTSUP", "EISDIR") ||
				(process.platform === "win32" && hasCode(error, "EPERM", "EACCES"))
			)
		) {
			throw error;
		}
	}
}

async function writeSynced(
	file: string,
	contents: string,
	mode: number,
	preserveMode = false
): Promise<void> {
	const handle = await open(file, "wx", mode);
	try {
		try {
			await handle.writeFile(contents);
			if (preserveMode) {
				await handle.chmod(mode);
			}
			await handle.sync();
		} finally {
			await handle.close();
		}
	} catch (error) {
		await unlinkIfPresent(file);
		throw error;
	}
}

async function unlinkIfPresent(file: string): Promise<void> {
	try {
		await unlink(file);
	} catch (error) {
		if (!hasCode(error, "ENOENT")) {
			throw error;
		}
	}
}

async function createDurableParents(
	root: string,
	relative: string,
	parent: string,
	directory: string
): Promise<void> {
	await mkdir(directory, { recursive: true });
	if ((await existingParent(root, relative)) !== directory) {
		throw new Error(`Refactor target parent changed: ${directory}.`);
	}
	// Sync each new directory's entry from its parent before writing the file.
	for (let next = directory; next !== parent; next = path.dirname(next)) {
		await syncDirectory(path.dirname(next));
	}
}

async function replaceContents(
	root: string,
	relative: string,
	before: string | null,
	after: string | null,
	options: { id: string; phase: StagingPhase; restoreMode?: number }
): Promise<void> {
	const snapshot = await readSnapshot(root, relative);
	const { file, mode, contents } = snapshot;
	if (contents !== before) {
		throw new Error(`Refactor target changed since it was checked: ${file}.`);
	}
	if (contents === after) {
		return;
	}
	const directory = path.dirname(file);
	if (after === null) {
		await unlink(file);
		await syncDirectory(directory);
		return;
	}
	await createDurableParents(root, relative, snapshot.parent, directory);
	const tempFile = stagedFile(directory, relative, options.id, options.phase);
	await writeSynced(
		tempFile,
		after,
		options.restoreMode ?? mode ?? FILE_MODE,
		options.restoreMode !== undefined || mode !== null
	);
	try {
		const current = await readSnapshot(root, relative);
		if (current.contents !== before || current.mode !== mode) {
			throw new Error(`Refactor target changed since it was checked: ${file}.`);
		}
		if (before === null) {
			// A link commits a new file exclusively, so a concurrent create survives.
			await link(tempFile, file);
		} else {
			await rename(tempFile, file);
		}
	} finally {
		await unlinkIfPresent(tempFile);
	}
	await syncDirectory(directory);
}

function stagedFile(
	directory: string,
	relative: string,
	id: string,
	phase: StagingPhase
): string {
	return path.join(
		directory,
		`.resect-refactor-${id}-${hash(relative)}-${phase}.tmp`
	);
}

/** Apply one complete planned write while keeping a recoverable before/after state. */
export async function writeRefactorFile(
	root: string,
	write: RefactorRecoveryWrite,
	id: string = randomUUID()
): Promise<void> {
	const relative = relativeFile(root, write.file);
	await replaceContents(
		await realpath(root),
		relative,
		write.before,
		write.after,
		{ id: z.uuid().parse(id), phase: "apply" }
	);
}

async function requireSpace(directory: string, bytes: bigint): Promise<void> {
	const { bavail, bsize } = await statfs(directory, { bigint: true });
	if (bavail * bsize < bytes) {
		throw new Error(
			`Insufficient disk space for refactor and recovery at ${directory}. Need ${bytes} bytes, have ${bavail * bsize}.`
		);
	}
}

/** Store and flush all originals before the caller attempts any project write. */
export async function prepareRefactorRecovery(
	root: string,
	writes: readonly RefactorRecoveryWrite[],
	checkpointDirectory = CHECKPOINT_DIRECTORY,
	id: string = randomUUID()
): Promise<{ id: string; path: string }> {
	const canonicalRoot = await realpath(root);
	const rootInfo = await lstat(canonicalRoot);
	if (!rootInfo.isDirectory()) {
		throw new Error(`Refactor workspace is not a directory: ${root}.`);
	}
	await mkdir(checkpointDirectory, { recursive: true, mode: DIRECTORY_MODE });
	const checkpointInfo = await lstat(checkpointDirectory);
	if (!checkpointInfo.isDirectory()) {
		throw new Error(
			`Recovery checkpoint location is not a regular directory: ${checkpointDirectory}.`
		);
	}
	const checkpointPath = refactorCheckpointPath(
		id,
		await realpath(checkpointDirectory)
	);
	const entries: CheckpointEntry[] = [];
	const paths = new Set<string>();
	let stagingBytes = 0n;
	const blockSize = (await statfs(canonicalRoot, { bigint: true })).bsize;
	for (const write of writes) {
		const file = relativeFile(root, write.file);
		if (paths.has(file)) {
			throw new Error(`Refactor checkpoint contains duplicate path: ${file}.`);
		}
		paths.add(file);
		const snapshot = await readSnapshot(canonicalRoot, file);
		await assertNoStagedFiles(canonicalRoot, file, id, snapshot.parent);
		if (snapshot.contents !== write.before) {
			throw new Error(
				`Refactor target changed since planning: ${snapshot.file}.`
			);
		}
		if ((await lstat(snapshot.parent)).dev !== rootInfo.dev) {
			throw new Error(
				`Refactor target is on a different filesystem: ${snapshot.file}.`
			);
		}
		entries.push({
			file,
			before: snapshot.contents,
			afterHash: write.after === null ? null : hash(write.after),
			mode: snapshot.mode,
		});
		// Round up for each staged file and include its former bytes for rollback.
		for (const contents of [write.before, write.after]) {
			if (contents !== null) {
				const size = BigInt(Buffer.byteLength(contents));
				stagingBytes += ((size + blockSize - 1n) / blockSize + 1n) * blockSize;
			}
		}
	}
	const data = JSON.stringify({
		version: 1,
		id,
		root: canonicalRoot,
		writes: entries,
	});
	const checkpointBytes = BigInt(Buffer.byteLength(data)) + blockSize;
	if (rootInfo.dev === checkpointInfo.dev) {
		await requireSpace(canonicalRoot, stagingBytes + checkpointBytes);
	} else {
		await requireSpace(canonicalRoot, stagingBytes);
		await requireSpace(checkpointDirectory, checkpointBytes);
	}
	await writeSynced(checkpointPath, data, CHECKPOINT_MODE);
	try {
		await syncDirectory(path.dirname(checkpointPath));
	} catch (error) {
		await unlinkIfPresent(checkpointPath);
		throw error;
	}
	return { id, path: checkpointPath };
}

export function refactorCheckpointPath(
	id: string,
	checkpointDirectory = CHECKPOINT_DIRECTORY
): string {
	return path.resolve(
		checkpointDirectory,
		`resect-refactor-${z.uuid().parse(id)}.json`
	);
}

async function assertNoStagedFiles(
	root: string,
	relative: string,
	id: string,
	existing: string
): Promise<void> {
	const directory = path.dirname(path.join(root, relative));
	if (directory !== existing) {
		return;
	}
	for (const phase of ["apply", "restore"] as const) {
		const stage = stagedFile(directory, relative, id, phase);
		if (await statIfPresent(stage)) {
			throw new Error(`Refactor staging path already exists: ${stage}.`);
		}
	}
}

/** Identify completed staging data even if two directory entries survived a crash. */
async function removeInterruptedStaging(
	root: string,
	entry: CheckpointEntry,
	id: string
): Promise<void> {
	const target = path.join(root, entry.file);
	const directory = path.dirname(target);
	if ((await existingParent(root, entry.file)) !== directory) {
		return;
	}
	const stages = [
		{ phase: "apply", expectedHash: entry.afterHash },
		{
			phase: "restore",
			expectedHash: entry.before === null ? null : hash(entry.before),
		},
	] as const;
	for (const { phase, expectedHash } of stages) {
		const stage = stagedFile(directory, entry.file, id, phase);
		const staged = await statIfPresent(stage);
		if (!staged) {
			continue;
		}
		const live = await statIfPresent(target);
		const paired =
			live?.isFile() &&
			live.dev === staged.dev &&
			live.ino === staged.ino &&
			staged.nlink === 2;
		if (!(expectedHash && staged.isFile() && (staged.nlink === 1 || paired))) {
			throw new Error(
				`Cannot prove ownership of interrupted refactor staging file: ${stage}.`
			);
		}
		const actualHash = createHash("sha256")
			.update(await readFile(stage))
			.digest("hex");
		if (actualHash !== expectedHash) {
			throw new Error(
				`Interrupted refactor staging contents do not match the checkpoint: ${stage}.`
			);
		}
		await unlink(stage);
		await syncDirectory(directory);
	}
}

async function readCheckpoint(checkpointPath: string, root: string) {
	const name = CHECKPOINT_FILE.exec(path.basename(checkpointPath));
	const info = await lstat(checkpointPath);
	if (!(name && info.isFile() && info.nlink === 1)) {
		throw new Error("Invalid refactor checkpoint file.");
	}
	const data = checkpointSchema.parse(
		JSON.parse(await readFile(checkpointPath, "utf8"))
	);
	const canonicalRoot = await realpath(root);
	if (data.id !== name[1] || data.root !== canonicalRoot) {
		throw new Error("Refactor checkpoint does not belong to this workspace.");
	}
	const files = new Set<string>();
	for (const entry of data.writes) {
		if (
			relativeFile(canonicalRoot, entry.file) !== entry.file ||
			files.has(entry.file)
		) {
			throw new Error(`Invalid path in refactor checkpoint: ${entry.file}.`);
		}
		files.add(entry.file);
	}
	return data;
}

/** Retry individual restores without replacing content that appeared after the batch. */
export async function recoverRefactorBatch(
	checkpointPath: string,
	root: string
): Promise<RefactorRecoveryResult> {
	const data = await readCheckpoint(checkpointPath, root);
	const restored: string[] = [];
	const pending: RefactorRecoveryResult["pending"] = [];
	// Remove files created by the batch first to free space for other restores.
	const writes = data.writes.sort(
		(left, right) =>
			Number(right.before === null) - Number(left.before === null)
	);
	for (const entry of writes) {
		const file = path.join(data.root, entry.file);
		try {
			await removeInterruptedStaging(data.root, entry, data.id);
			const { contents } = await readSnapshot(data.root, entry.file);
			if (contents !== entry.before) {
				const actualHash = contents === null ? null : hash(contents);
				if (actualHash !== entry.afterHash) {
					throw new Error(
						"Contents differ from both the original and the planned write."
					);
				}
				await replaceContents(data.root, entry.file, contents, entry.before, {
					id: data.id,
					phase: "restore",
					restoreMode: entry.mode ?? undefined,
				});
			}
			restored.push(file);
		} catch (error) {
			pending.push({
				file,
				reason: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return { restored, pending };
}

export async function finalizeRefactorRecovery(
	checkpointPath: string,
	root: string
): Promise<void> {
	await readCheckpoint(checkpointPath, root);
	await unlink(checkpointPath);
	await syncDirectory(path.dirname(checkpointPath));
}
