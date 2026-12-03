import path from "node:path";
import ts from "typescript";
import { normalizePath } from "./resolver.ts";

export function addVirtualParentDirectories(
	file: string,
	directories: Set<string>,
	added = directories
): void {
	let directory = normalizePath(path.dirname(file));
	while (!directories.has(directory)) {
		directories.add(directory);
		added.add(directory);
		const parent = normalizePath(path.dirname(directory));
		if (parent === directory) {
			break;
		}
		directory = parent;
	}
}

/** The same virtual contents and parent paths serve planning and module resolution. */
export function createOverlayResolutionHost(
	overlay: ReadonlyMap<string, string | null>,
	virtualDirectories?: ReadonlySet<string>
): ts.ModuleResolutionHost {
	const directories = new Set<string>();
	if (!virtualDirectories) {
		for (const [file, content] of overlay) {
			if (content !== null) {
				addVirtualParentDirectories(file, directories);
			}
		}
	}
	const parents = virtualDirectories ?? directories;
	return {
		...ts.sys,
		fileExists: (file) => {
			const normalized = normalizePath(file);
			return overlay.has(normalized)
				? overlay.get(normalized) !== null
				: ts.sys.fileExists(file);
		},
		readFile: (file) => {
			const normalized = normalizePath(file);
			return overlay.has(normalized)
				? (overlay.get(normalized) ?? undefined)
				: ts.sys.readFile(file);
		},
		directoryExists: (directory) =>
			parents.has(normalizePath(directory)) ||
			ts.sys.directoryExists(directory),
		realpath: (file) =>
			overlay.has(normalizePath(file)) || parents.has(normalizePath(file))
				? file
				: (ts.sys.realpath?.(file) ?? file),
	};
}
