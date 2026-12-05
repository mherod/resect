import type { Stats } from "node:fs";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const PRIVATE_DIRECTORY_MODE = 0o700;
const GROUP_AND_OTHER_PERMISSION_RANGE = 0o100;
const uid = process.getuid?.();

export const DEFAULT_REFACTOR_CHECKPOINT_DIRECTORY = path.join(
	tmpdir(),
	`resect-refactor-recovery-${uid ?? "user"}`
);

function isPrivateToCurrentUser(info: Stats): boolean {
	return (
		uid === undefined ||
		(info.uid === uid && info.mode % GROUP_AND_OTHER_PERMISSION_RANGE === 0)
	);
}

export async function validateRefactorCheckpointDirectory(
	directory = DEFAULT_REFACTOR_CHECKPOINT_DIRECTORY
): Promise<string> {
	const info = await lstat(directory);
	if (!(info.isDirectory() && isPrivateToCurrentUser(info))) {
		throw new Error(
			`Refactor checkpoint storage is not a private directory: ${directory}.`
		);
	}
	return realpath(directory);
}

export async function prepareRefactorCheckpointDirectory(
	directory = DEFAULT_REFACTOR_CHECKPOINT_DIRECTORY
): Promise<string> {
	await mkdir(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
	return validateRefactorCheckpointDirectory(directory);
}

export function isPrivateRefactorCheckpointFile(info: Stats): boolean {
	return info.isFile() && info.nlink === 1 && isPrivateToCurrentUser(info);
}
