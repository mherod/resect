import path from "node:path";
import ts from "typescript";

interface DirectoryEntries {
	files: string[];
	directories: string[];
}

/** A candidate-only tree lets the compiler apply its own wildcard semantics
 * without creating a preview file or approximating inherited include/exclude rules. */
function proposedTree(files: readonly string[]): Map<string, DirectoryEntries> {
	const entries = new Map<string, DirectoryEntries>();
	const entryFor = (directory: string): DirectoryEntries => {
		let entry = entries.get(directory);
		if (!entry) {
			entry = { files: [], directories: [] };
			entries.set(directory, entry);
		}
		return entry;
	};
	for (const file of files) {
		let current = path.dirname(file);
		entryFor(current).files.push(path.basename(file));
		for (;;) {
			const parent = path.dirname(current);
			if (parent === current) {
				break;
			}
			const directories = entryFor(parent).directories;
			const name = path.basename(current);
			if (!directories.includes(name)) {
				directories.push(name);
			}
			current = parent;
		}
	}
	return entries;
}

/** TypeScript exports its directory matcher at runtime but omits it from the
 * declaration API. Keep that dependency checked and fail closed; never substitute
 * a glob approximation. Fixture tests compare this overlay with real file discovery. */
function proposedDirectoryReader(
	files: readonly string[],
	removedSources: ReadonlySet<string>
): ts.ParseConfigHost["readDirectory"] {
	const matchFiles: unknown = Reflect.get(ts, "matchFiles");
	if (typeof matchFiles !== "function") {
		throw new Error(
			"The installed TypeScript compiler cannot prove new source membership."
		);
	}
	const entries = proposedTree(files);
	return (root, extensions, excludes, includes, depth) => {
		const virtual: unknown = matchFiles(
			root,
			extensions,
			excludes,
			includes,
			ts.sys.useCaseSensitiveFileNames,
			ts.sys.getCurrentDirectory(),
			depth,
			(directory: string) =>
				entries.get(path.resolve(directory)) ?? { files: [], directories: [] },
			(directory: string) => path.resolve(directory)
		);
		if (
			!(
				Array.isArray(virtual) &&
				virtual.every((entry: unknown) => typeof entry === "string")
			)
		) {
			throw new Error(
				"TypeScript returned an invalid source-membership proof."
			);
		}
		return [
			...new Set([
				...ts.sys
					.readDirectory(root, extensions, excludes, includes, depth)
					.filter((file) => !removedSources.has(path.resolve(file))),
				...virtual,
			]),
		];
	};
}

/** Includes a not-yet-created file only when the actual selected configuration
 * would include it. The compiler still owns extends, files and extension precedence. */
export function includesProposedSource(
	tsconfigPath: string,
	file: string,
	observedReads?: Map<string, string | undefined>
): boolean {
	return proposedSourceMembership(tsconfigPath, [file], observedReads).has(
		path.resolve(file)
	);
}

/** Prove one complete proposed tree with the compiler, including removal of old
 * spellings during case-only relocation, without writing any candidate files. */
export function proposedSourceMembership(
	tsconfigPath: string,
	files: readonly string[],
	observedReads?: Map<string, string | undefined>,
	removedSources: ReadonlySet<string> = new Set()
): Set<string> {
	const readFile = (name: string): string | undefined => {
		const content = ts.sys.readFile(name);
		observedReads?.set(path.resolve(name), content);
		return content;
	};
	const config = ts.readConfigFile(tsconfigPath, readFile);
	if (config.error) {
		throw new Error(
			ts.flattenDiagnosticMessageText(config.error.messageText, "\n")
		);
	}
	const parsed = ts.parseJsonConfigFileContent(
		config.config,
		{
			...ts.sys,
			readFile,
			readDirectory: proposedDirectoryReader(
				files.map((file) => path.resolve(file)),
				removedSources
			),
		},
		path.dirname(tsconfigPath)
	);
	const error = parsed.errors.find((diagnostic) => diagnostic.code !== 18_003);
	if (error) {
		throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
	}
	return new Set(
		parsed.fileNames
			.map((candidate) => path.resolve(candidate))
			.filter((candidate) => !removedSources.has(candidate))
	);
}
