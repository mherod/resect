import { readdir, rmdir } from "node:fs/promises";
import path from "node:path";
import { getRuntime } from "../runtime/index.ts";
import {
	isSameDirectoryCaseOnlyRename,
	safeCaseRename,
} from "./filesystem-case.ts";
import { observeFileSystem } from "./filesystem-proof.ts";
import { isWithinPath } from "./path-utils.ts";
import {
	createFileContentsRollbackStrategy,
	createRollbackCheckpoint,
	type FileContentSnapshot,
	type RollbackCheckpoint,
} from "./rollback.ts";
import { hashPlannedContent } from "./text-changes.ts";

export interface DirectoryRelocationCheckpoint
	extends RollbackCheckpoint<unknown> {
	createdParents: string[];
	relocate: (from: string, to: string) => Promise<void>;
	retainedPaths: () => Promise<string[]>;
}

export async function missingDirectoryParents(
	target: string
): Promise<string[]> {
	const missing: string[] = [];
	let directory = path.dirname(target);
	while ((await observeFileSystem(directory)).kind === "absent") {
		missing.push(directory);
		directory = path.dirname(directory);
	}
	return missing;
}

/** Remove only known directories that this operation created and left empty. */
export async function removeEmptyDirectoryParents(
	directories: readonly string[]
): Promise<void> {
	for (const directory of directories) {
		try {
			await rmdir(directory);
		} catch (error) {
			if (
				!(error instanceof Error && "code" in error && error.code === "ENOENT")
			) {
				throw error;
			}
		}
	}
}

async function exactDirectoryIdentity(
	file: string,
	identity: string | undefined
): Promise<boolean> {
	const state = await observeFileSystem(file);
	return (
		state.kind === "directory" &&
		state.identity === identity &&
		(await readdir(path.dirname(file))).includes(path.basename(file))
	);
}

async function changedSnapshotFiles(
	snapshot: readonly FileContentSnapshot[],
	translate: (file: string) => string
): Promise<string[]> {
	const changed: string[] = [];
	for (const entry of snapshot) {
		const file = translate(entry.file);
		const state = await observeFileSystem(file, true);
		if (
			state.hash !==
			(entry.original === null ? undefined : hashPlannedContent(entry.original))
		) {
			changed.push(file);
		}
	}
	return changed;
}

/** Keep the real directory identity and every attempted rename hop. Content
 * checkpoints then restore bytes at their original paths after the tree returns. */
export async function createDirectoryRelocationCheckpoint(
	from: string,
	to: string,
	files: Iterable<string>
): Promise<DirectoryRelocationCheckpoint> {
	const original = await observeFileSystem(from);
	if (original.kind !== "directory") {
		throw new Error(`Cannot checkpoint a missing directory: ${from}`);
	}
	const sourceFiles: string[] = [];
	const outsideFiles: string[] = [];
	for (const file of files) {
		(isWithinPath(from, file) ? sourceFiles : outsideFiles).push(file);
	}
	const source = await createRollbackCheckpoint(
		createFileContentsRollbackStrategy(sourceFiles)
	);
	const outside = await createRollbackCheckpoint(
		createFileContentsRollbackStrategy(outsideFiles)
	);
	const createdParents = await missingDirectoryParents(to);
	const roots = new Set([from, to]);
	let started = false;
	const relocate = async (
		sourcePath: string,
		targetPath: string
	): Promise<void> => {
		started = true;
		await safeCaseRename(getRuntime(), sourcePath, targetPath, {
			forceCaseInsensitive: isSameDirectoryCaseOnlyRename(
				sourcePath,
				targetPath
			),
			onMoveAttempt: (current, next) => {
				roots.add(current);
				roots.add(next);
			},
		});
	};
	const currentRoot = async (): Promise<string | undefined> => {
		for (const root of roots) {
			if (await exactDirectoryIdentity(root, original.identity)) {
				return root;
			}
		}
		return undefined;
	};
	return {
		snapshot: { from, to, source: source.snapshot, outside: outside.snapshot },
		createdParents,
		relocate,
		async restore() {
			if (!started) {
				return;
			}
			const failures: unknown[] = [];
			try {
				const current = await currentRoot();
				if (!current) {
					throw new Error(
						"The relocated directory identity is no longer available."
					);
				}
				if (current !== from) {
					await relocate(current, from);
				}
				await source.restore();
			} catch (error) {
				failures.push(error);
			}
			for (const restore of [
				async () => outside.restore(),
				async () => removeEmptyDirectoryParents(createdParents),
			]) {
				try {
					await restore();
				} catch (error) {
					failures.push(error);
				}
			}
			if (failures.length) {
				throw new AggregateError(
					failures,
					"Could not restore the complete directory relocation"
				);
			}
		},
		async retainedPaths() {
			const current = await currentRoot();
			const changed =
				current && current !== from
					? [
							current,
							...source.snapshot.map(({ file }) =>
								path.join(current, path.relative(from, file))
							),
						]
					: await changedSnapshotFiles(source.snapshot, (file) => file);
			changed.push(
				...(await changedSnapshotFiles(outside.snapshot, (file) => file))
			);
			for (const directory of createdParents) {
				if ((await observeFileSystem(directory)).kind !== "absent") {
					changed.push(directory);
				}
			}
			return [...new Set(changed)].sort();
		},
	};
}
