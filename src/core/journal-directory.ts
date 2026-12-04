import { realpath } from "node:fs/promises";
import path from "node:path";
import {
	inspectDirectoryDestination,
	inspectDirectoryTree,
} from "./directory-move-paths.ts";
import {
	createDirectoryRelocationCheckpoint,
	type DirectoryRelocationCheckpoint,
	removeEmptyDirectoryParents,
} from "./directory-relocation.ts";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "./filesystem-proof.ts";
import type { JournalMove, OperationJournalEntry } from "./journal.ts";
import { isWithinPath } from "./path-utils.ts";

export interface JournalDirectoryMove extends JournalMove {
	/** Relative child directories, including the empty root spelling. */
	directories: string[];
	/** Repository-relative parents created only for the destination. */
	createdParents: string[];
}

export function isJournalDirectoryMove(
	value: unknown
): value is JournalDirectoryMove {
	if (!(value && typeof value === "object")) {
		return false;
	}
	return (
		"from" in value &&
		typeof value.from === "string" &&
		"to" in value &&
		typeof value.to === "string" &&
		"directories" in value &&
		Array.isArray(value.directories) &&
		value.directories.every((item: unknown) => typeof item === "string") &&
		"createdParents" in value &&
		Array.isArray(value.createdParents) &&
		value.createdParents.every((item: unknown) => typeof item === "string")
	);
}

export async function normalizeDirectoryJournalMove(
	repositoryRoot: string,
	directory: JournalDirectoryMove,
	moves: readonly JournalMove[]
): Promise<{
	movedDirectory: JournalDirectoryMove;
	movedFiles: JournalMove[];
}> {
	const normalizeRoot = async (file: string): Promise<string> => {
		const absolute = path.resolve(repositoryRoot, file);
		return path
			.relative(
				repositoryRoot,
				path.join(
					await realpath(path.dirname(absolute)),
					path.basename(absolute)
				)
			)
			.split(path.sep)
			.join("/");
	};
	const from = await normalizeRoot(directory.from);
	const to = await normalizeRoot(directory.to);
	const movedDirectory = {
		from,
		to,
		directories: directory.directories,
		createdParents: await Promise.all(
			directory.createdParents.map(normalizeRoot)
		),
	};
	const movedFiles = moves.map((move) => ({
		from: path
			.join(from, path.relative(directory.from, move.from))
			.split(path.sep)
			.join("/"),
		to: path
			.join(to, path.relative(directory.to, move.to))
			.split(path.sep)
			.join("/"),
	}));
	return { movedDirectory, movedFiles };
}

function assertSafeDirectoryPath(
	root: string,
	file: string,
	allowRoot = false
): void {
	const absolute = path.resolve(root, file);
	if (
		path.isAbsolute(file) ||
		!isWithinPath(root, absolute) ||
		(!allowRoot && absolute === root) ||
		file.split(/[\\/]/u).some((part) => part === ".git" || part === ".resect")
	) {
		throw new Error(`Unsafe directory journal path: ${file}`);
	}
}

export function assertDirectoryEntryPaths(
	repositoryRoot: string,
	entry: OperationJournalEntry
): void {
	const directory = entry.movedDirectory;
	if (!directory) {
		return;
	}
	assertSafeDirectoryPath(repositoryRoot, directory.from);
	assertSafeDirectoryPath(repositoryRoot, directory.to);
	const from = path.join(repositoryRoot, directory.from);
	const to = path.join(repositoryRoot, directory.to);
	if (
		isWithinPath(from, to) ||
		isWithinPath(to, from) ||
		entry.movedFiles.length === 0
	) {
		throw new Error(
			"Directory journal requires distinct non-nested roots and a complete file map."
		);
	}
	if (
		!directory.directories.includes("") ||
		new Set(directory.directories).size !== directory.directories.length
	) {
		throw new Error(
			"Directory journal has invalid child directory membership."
		);
	}
	for (const child of directory.directories) {
		assertSafeDirectoryPath(from, child, true);
	}
	for (const parent of directory.createdParents) {
		assertSafeDirectoryPath(repositoryRoot, parent);
		const absolute = path.join(repositoryRoot, parent);
		if (absolute === to || !isWithinPath(absolute, to)) {
			throw new Error(
				"Directory journal cleanup path is not a destination parent."
			);
		}
	}
	const seen = new Set<string>();
	for (const move of entry.movedFiles) {
		const relative = path.relative(directory.from, move.from);
		if (
			!(relative && isWithinPath(directory.from, move.from)) ||
			relative !== path.relative(directory.to, move.to) ||
			seen.has(relative)
		) {
			throw new Error(
				"Directory journal contains an inconsistent file mapping."
			);
		}
		seen.add(relative);
	}
}

/** Force may accept later bytes in known files, but cannot authorize relocating
 * an unrecorded file, empty directory, symlink or a conflicting original root. */
export async function assertDirectoryUndoState(
	repositoryRoot: string,
	entry: OperationJournalEntry
): Promise<void> {
	const directory = entry.movedDirectory;
	if (!directory) {
		return;
	}
	assertDirectoryEntryPaths(repositoryRoot, entry);
	const source = path.join(repositoryRoot, directory.to);
	const target = path.join(repositoryRoot, directory.from);
	const observer = createFileSystemObserver();
	const caseOnly = await inspectDirectoryDestination(
		source,
		target,
		observer.observe
	);
	for (const move of entry.movedFiles) {
		await inspectSourcePathAncestry(
			path.join(repositoryRoot, move.to),
			repositoryRoot,
			observer.observe
		);
		if (!caseOnly) {
			await inspectSourcePathAncestry(
				path.join(repositoryRoot, move.from),
				repositoryRoot,
				observer.observe
			);
		}
	}
	const expected = [
		...directory.directories.map((file) => ({ path: file, kind: "directory" })),
		...entry.movedFiles.map((move) => ({
			path: path.relative(directory.to, move.to),
			kind: "file",
		})),
	].sort((left, right) => left.path.localeCompare(right.path));
	const actual = (await inspectDirectoryTree(source)).sort((left, right) =>
		left.path.localeCompare(right.path)
	);
	if (JSON.stringify(actual) !== JSON.stringify(expected)) {
		throw new Error(
			"Undo refused: directory membership contains missing or unrecorded entries."
		);
	}
}

export async function createDirectoryUndoCheckpoint(
	repositoryRoot: string,
	entry: OperationJournalEntry,
	historyFile?: string
): Promise<DirectoryRelocationCheckpoint | undefined> {
	const directory = entry.movedDirectory;
	if (!directory) {
		return undefined;
	}
	const from = path.join(repositoryRoot, directory.from);
	const to = path.join(repositoryRoot, directory.to);
	const outside = entry.modifiedFiles
		.map(({ path: file }) => path.join(repositoryRoot, file))
		.filter((file) => !(isWithinPath(from, file) || isWithinPath(to, file)));
	return createDirectoryRelocationCheckpoint(to, from, [
		...entry.movedFiles.map((move) => path.join(repositoryRoot, move.to)),
		...outside,
		...(historyFile ? [historyFile] : []),
	]);
}

export async function cleanupDirectoryJournalParents(
	repositoryRoot: string,
	entry: OperationJournalEntry
): Promise<void> {
	await removeEmptyDirectoryParents(
		(entry.movedDirectory?.createdParents ?? []).map((parent) =>
			path.join(repositoryRoot, parent)
		)
	);
}
