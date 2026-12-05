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

/** Give the checker the same file view as planning and module resolution. */
export function createOverlayCompilerHost(
	options: ts.CompilerOptions,
	overlay: ReadonlyMap<string, string | null>
): ts.CompilerHost {
	const base = ts.createCompilerHost(options);
	const resolution = createOverlayResolutionHost(overlay);
	return {
		...base,
		fileExists: (file) => resolution.fileExists(file),
		readFile: (file) => resolution.readFile(file),
		directoryExists: (directory) =>
			resolution.directoryExists?.(directory) ?? false,
		realpath: (file) => resolution.realpath?.(file) ?? file,
		getSourceFile(file, languageVersion, onError, shouldCreate) {
			const key = normalizePath(file);
			if (overlay.has(key)) {
				const text = overlay.get(key);
				return text == null
					? undefined
					: ts.createSourceFile(file, text, languageVersion, true);
			}
			return base.getSourceFile(file, languageVersion, onError, shouldCreate);
		},
	};
}
