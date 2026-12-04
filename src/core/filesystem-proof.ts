import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { ModuleMutationRefusal } from "./module-mutation-inventory.ts";
import { isWithinPath } from "./path-utils.ts";
import { hashPlannedContent } from "./text-changes.ts";

export interface FileSystemObservation {
	file: string;
	kind: "absent" | "file" | "directory" | "symlink" | "other";
	identity?: string;
	hash?: string;
}

export interface FileSystemProof {
	observations: FileSystemObservation[];
	singleLinkFiles?: string[];
}

/** A content rewrite must not mutate an untracked hard-link alias. */
export async function assertSingleLinkSource(file: string): Promise<void> {
	const state = await lstat(file);
	if (state.nlink > 1) {
		throw new Error(`Hard-linked source files are unsupported: ${file}`);
	}
	if (!state.isFile() || state.nlink !== 1) {
		throw new Error(
			`A source rewrite requires one regular, unlinked file: ${file}`
		);
	}
}

/** Observe every nearest-package probe, including absent manifests, so a new
 * package boundary invalidates the same proof as an edited manifest. */
export async function observePackageBoundary(
	file: string,
	fallback: string,
	observe: (file: string, content?: boolean) => Promise<FileSystemObservation>
): Promise<{ directory: string; manifest?: string; text?: string }> {
	let directory = path.dirname(file);
	for (;;) {
		const manifest = path.join(directory, "package.json");
		const state = await observe(manifest, true);
		if (state.kind !== "absent") {
			if (state.kind !== "file") {
				throw new Error(`Unsupported package manifest: ${manifest}`);
			}
			const text = await readFile(manifest, "utf8");
			if (hashPlannedContent(text) !== state.hash) {
				throw new Error(`Package changed during planning: ${manifest}`);
			}
			JSON.parse(text);
			return { directory, manifest, text };
		}
		const parent = path.dirname(directory);
		if (parent === directory) {
			return { directory: fallback };
		}
		directory = parent;
	}
}

export function createFileSystemObserver(proof?: FileSystemProof) {
	const observations = new Map(
		proof?.observations.map((entry) => [entry.file, entry])
	);
	return {
		observations,
		async observe(
			this: void,
			file: string,
			content = false
		): Promise<FileSystemObservation> {
			const prior = observations.get(file);
			const value = await observeFileSystem(
				file,
				content || prior?.hash !== undefined
			);
			if (
				prior &&
				(prior.kind !== value.kind ||
					prior.identity !== value.identity ||
					(prior.hash !== undefined && prior.hash !== value.hash))
			) {
				throw new Error(`Path changed during planning: ${file}`);
			}
			observations.set(file, value);
			return value;
		},
	};
}

/** Validate every path segment, retaining identities for the final pre-write check. */
export async function inspectSourcePathAncestry(
	file: string,
	boundary: string,
	observe: (file: string, content?: boolean) => Promise<FileSystemObservation>
): Promise<void> {
	if (!isWithinPath(boundary, file)) {
		throw new Error(`Path is outside the selected boundary: ${file}`);
	}
	const canonicalBoundary = await realpath(boundary);
	let current = boundary;
	let parentState = await observe(current);
	if (parentState.kind !== "directory") {
		throw new Error(`Invalid source directory: ${boundary}`);
	}
	for (const segment of path.relative(boundary, file).split(path.sep)) {
		if (parentState.kind === "directory") {
			const names = await readdir(current);
			if (
				names.some(
					(name) =>
						name !== segment && name.toLowerCase() === segment.toLowerCase()
				)
			) {
				throw new Error(`Ambiguous path casing: ${file}`);
			}
		}
		current = path.join(current, segment);
		const state = await observe(current);
		if (state.kind === "symlink") {
			throw new Error(`Symbolic-link path is unsupported: ${current}`);
		}
		if (state.kind !== "absent") {
			if (!isWithinPath(canonicalBoundary, await realpath(current))) {
				throw new Error(`Path escapes the selected boundary: ${current}`);
			}
			if (
				current === file ? state.kind !== "file" : state.kind !== "directory"
			) {
				throw new Error(
					`Expected a source file with directory parents: ${file}`
				);
			}
		}
		parentState = state;
	}
}

export async function observeFileSystem(
	file: string,
	content = false
): Promise<FileSystemObservation> {
	try {
		const stat = await lstat(file);
		let kind: FileSystemObservation["kind"] = "other";
		if (stat.isSymbolicLink()) {
			kind = "symlink";
		} else if (stat.isFile()) {
			kind = "file";
		} else if (stat.isDirectory()) {
			kind = "directory";
		}
		return {
			file,
			kind,
			identity: `${stat.dev}:${stat.ino}`,
			...(content && kind === "file"
				? { hash: hashPlannedContent(await readFile(file, "utf8")) }
				: {}),
		};
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return { file, kind: "absent" };
		}
		throw error;
	}
}

/** Plain path proofs survive worker transport and are rechecked before any write. */
export async function validateFileSystemProof(
	proof: FileSystemProof
): Promise<ModuleMutationRefusal | undefined> {
	for (const file of proof.singleLinkFiles ?? []) {
		try {
			await assertSingleLinkSource(file);
		} catch {
			return {
				file,
				code: "StaleSource",
				message: "A source acquired an unsafe physical alias after planning.",
			};
		}
	}
	for (const expected of proof.observations) {
		try {
			const actual = await observeFileSystem(
				expected.file,
				expected.hash !== undefined
			);
			if (JSON.stringify(actual) === JSON.stringify(expected)) {
				continue;
			}
		} catch {
			// An unreadable path cannot establish that the original boundary is intact.
		}
		return {
			file: expected.file,
			code: "StaleSource",
			message: "Filesystem or configuration boundary changed after planning.",
		};
	}
	return undefined;
}
