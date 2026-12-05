import { createHash, randomUUID } from "node:crypto";
import {
	lstat,
	mkdir,
	open,
	readdir,
	realpath,
	unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const GROUP_AND_OTHER_PERMISSION_RANGE = 0o100;
const CLAIM_NAME = /^([1-9][0-9]{0,9})-[0-9a-f-]{36}\.lock$/u;

function hasCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

async function privateLockDirectory(): Promise<string> {
	const uid = process.getuid?.();
	const directory = path.join(
		tmpdir(),
		`resect-refactor-locks-${uid ?? "user"}`
	);
	await mkdir(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
	const info = await lstat(directory);
	const privateToUser =
		uid === undefined ||
		(info.uid === uid && info.mode % GROUP_AND_OTHER_PERMISSION_RANGE === 0);
	if (!(info.isDirectory() && privateToUser)) {
		throw new Error(
			`Refactor lock storage is not a private directory: ${directory}.`
		);
	}
	return directory;
}

function isLiveProcess(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		if (hasCode(error, "ESRCH")) {
			return false;
		}
		if (hasCode(error, "EPERM")) {
			return true;
		}
		throw error;
	}
}

async function removeClaim(file: string): Promise<void> {
	try {
		await unlink(file);
	} catch (error) {
		if (!hasCode(error, "ENOENT")) {
			throw error;
		}
	}
}

/**
 * Serialize refactor batch writes across local processes. Each contender
 * creates a unique claim before looking for peers, so at most one can proceed
 * while its claim remains visible. Simultaneous contenders can both refuse.
 * A stale claim can be removed by name because no later owner reuses it.
 */
export async function withRefactorBatchLock<T>(
	canonicalRoot: string,
	work: () => Promise<T>
): Promise<T> {
	const root = await realpath(canonicalRoot);
	const directory = await privateLockDirectory();
	const prefix = `${createHash("sha256").update(root).digest("hex")}-`;
	const name = `${prefix}${process.pid}-${randomUUID()}.lock`;
	const claim = path.join(directory, name);
	const handle = await open(claim, "wx", PRIVATE_FILE_MODE);
	try {
		await handle.close();
		for (const entry of await readdir(directory)) {
			if (!(entry.startsWith(prefix) && entry !== name)) {
				continue;
			}
			const pid = CLAIM_NAME.exec(entry.slice(prefix.length))?.[1];
			if (!pid) {
				continue;
			}
			if (isLiveProcess(Number(pid))) {
				throw new Error(
					`Another refactor batch already owns ${root} (PID ${pid}).`
				);
			}
			await removeClaim(path.join(directory, entry));
		}
		return await work();
	} finally {
		await removeClaim(claim);
	}
}
