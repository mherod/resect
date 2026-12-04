import path from "node:path";
import ts from "typescript";
import { extractVueScript } from "./vue-sfc.ts";

/** Bind one file's lexical scopes without loading its imports or ambient libraries.
 * This is for local symbol identity, including rename within the declaration
 * file. Cross-file resolution and type verification must use their own seams. */
function fileScopeCompilerOptions(
	compilerOptions: ts.CompilerOptions
): ts.CompilerOptions {
	return {
		...compilerOptions,
		noResolve: true,
		noLib: true,
		types: [],
	};
}

export function createFileScopeProgram(
	filePath: string,
	compilerOptions: ts.CompilerOptions
): ts.Program {
	const options = fileScopeCompilerOptions(compilerOptions);
	const host = ts.createCompilerHost(options, true);
	const getSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (file, ...args) =>
		file === filePath ? getSourceFile(file, ...args) : undefined;
	return ts.createProgram([filePath], options, host);
}

/** One in-memory file, with the same bounded semantic scope as the program seam.
 * The caller owns disposal and supplies every snapshot, including virtual edits. */
export function createFileScopeLanguageService(
	filePath: string,
	content: string,
	compilerOptions: ts.CompilerOptions
): { service: ts.LanguageService; update: (next: string) => void } {
	return createSnapshotLanguageService(
		filePath,
		content,
		fileScopeCompilerOptions(compilerOptions)
	);
}

export interface CompilerFileProbe {
	file: string;
	kind: "file" | "directory";
	exists: boolean;
}

export interface CompilerContextProof {
	probes: CompilerFileProbe[];
	directories: { file: string; names: readonly string[] }[];
	realPaths: { file: string; target: string }[];
}

/** Recheck the compiler's negative candidates and ambient-type membership as
 * well as its successful reads. A newly available input can change inference. */
export function changedCompilerContext(
	proof: CompilerContextProof
): string | undefined {
	for (const probe of proof.probes) {
		const exists =
			probe.kind === "file"
				? ts.sys.fileExists(probe.file)
				: ts.sys.directoryExists(probe.file);
		if (exists !== probe.exists) {
			return probe.file;
		}
	}
	for (const { file, names } of proof.directories) {
		if (
			JSON.stringify([...ts.sys.getDirectories(file)].sort()) !==
			JSON.stringify(names)
		) {
			return file;
		}
	}
	for (const { file, target } of proof.realPaths) {
		if ((ts.sys.realpath?.(file) ?? file) !== target) {
			return file;
		}
	}
	return undefined;
}

/** A selected-file language service with real types and recorded read context.
 * It does not add every project source as a root or retain a process-wide cache.
 * Callers dispose it after producing plain edits and validating its input proof. */
export function createTypeAwareLanguageService(
	filePath: string,
	content: string,
	compilerOptions: ts.CompilerOptions,
	currentDirectory: string
) {
	return createSnapshotLanguageService(
		filePath,
		content,
		{ ...compilerOptions, noCheck: false },
		currentDirectory
	);
}

/** Private-member proof must observe every selected project root, including
 * files that do not import the declaration. The caller still owns disposal. */
export function createProjectLanguageService(
	filePath: string,
	content: string,
	compilerOptions: ts.CompilerOptions,
	currentDirectory: string,
	rootFiles: readonly string[]
) {
	return createSnapshotLanguageService(
		filePath,
		content,
		{ ...compilerOptions, noCheck: false, checkJs: true },
		currentDirectory,
		rootFiles
	);
}

function createSnapshotLanguageService(
	filePath: string,
	content: string,
	options: ts.CompilerOptions,
	typedDirectory?: string,
	rootFiles: readonly string[] = [filePath]
) {
	let snapshot = ts.ScriptSnapshot.fromString(content);
	let version = 0;
	const reads = new Map<string, string>([[filePath, content]]);
	const probes = new Map<string, CompilerFileProbe>();
	const directories = new Map<string, readonly string[]>();
	const realPaths = new Map<string, string>();
	const snapshots = new Map<string, ts.IScriptSnapshot>();
	let overlays: ReadonlyMap<string, string> = new Map();
	const realpath = (file: string): string => {
		const target = ts.sys.realpath?.(file) ?? file;
		const prior = realPaths.get(file);
		if (prior !== undefined && prior !== target) {
			throw new Error(
				`Compiler input changed physical path during planning: ${file}`
			);
		}
		realPaths.set(file, target);
		return target;
	};
	const probe = (file: string, kind: CompilerFileProbe["kind"]): boolean => {
		const exists =
			kind === "file" ? ts.sys.fileExists(file) : ts.sys.directoryExists(file);
		const prior = probes.get(`${kind}:${file}`);
		if (prior && prior.exists !== exists) {
			throw new Error(`Compiler input changed during planning: ${file}`);
		}
		probes.set(`${kind}:${file}`, { file, kind, exists });
		if (exists) {
			realpath(file);
		}
		return exists;
	};
	const readFile = (file: string): string | undefined => {
		if (file === filePath) {
			return snapshot.getText(0, snapshot.getLength());
		}
		if (typedDirectory === undefined) {
			return undefined;
		}
		const cached = reads.get(file);
		if (cached !== undefined) {
			return overlays.get(file) ?? cached;
		}
		if (!probe(file, "file")) {
			return undefined;
		}
		const value = ts.sys.readFile(file);
		realpath(file);
		if (value !== undefined) {
			reads.set(file, value);
		}
		return overlays.get(file) ?? value;
	};
	if (typedDirectory !== undefined) {
		probe(filePath, "file");
	}
	const service = ts.createLanguageService({
		getCompilationSettings: () => options,
		getScriptFileNames: () => [...rootFiles],
		getScriptVersion: (file) =>
			file === filePath || overlays.has(file) ? String(version) : "0",
		getScriptSnapshot(file) {
			if (file === filePath) {
				return snapshot;
			}
			const cached = snapshots.get(file);
			if (cached) {
				return cached;
			}
			const value = readFile(file);
			if (value === undefined) {
				return undefined;
			}
			const created = ts.ScriptSnapshot.fromString(value);
			snapshots.set(file, created);
			return created;
		},
		getCurrentDirectory: () => typedDirectory ?? path.dirname(filePath),
		getDefaultLibFileName: () =>
			typedDirectory === undefined ? "" : ts.getDefaultLibFilePath(options),
		fileExists: (file) =>
			file === filePath ||
			(typedDirectory !== undefined && probe(file, "file")),
		readFile,
		useCaseSensitiveFileNames: () => true,
		...(typedDirectory === undefined
			? {}
			: {
					directoryExists: (file: string) => probe(file, "directory"),
					getDirectories(file: string) {
						if (probe(file, "directory")) {
							realpath(file);
						}
						const value = ts.sys.getDirectories(file);
						const sorted = [...value].sort();
						const prior = directories.get(file);
						if (prior && JSON.stringify(prior) !== JSON.stringify(sorted)) {
							throw new Error(
								`Compiler directory changed during planning: ${file}`
							);
						}
						directories.set(file, sorted);
						return value;
					},
					realpath,
				}),
	});
	return {
		service,
		reads,
		contextProof(): CompilerContextProof {
			return {
				probes: [...probes.values()],
				directories: [...directories].map(([file, names]) => ({ file, names })),
				realPaths: [...realPaths].map(([file, target]) => ({ file, target })),
			};
		},
		update(next: string, updatedFiles?: ReadonlyMap<string, string>) {
			snapshot = ts.ScriptSnapshot.fromString(next);
			overlays = updatedFiles ?? new Map();
			snapshots.clear();
			version++;
		},
	};
}

const SUPPRESSED_TYPE_CHECK = /@ts-(?:ignore|expect-error|nocheck)\b/u;

function hasSuppressedTypeChecks(source: ts.SourceFile): boolean {
	const visit = (node: ts.Node): boolean => {
		const comments = [
			...(ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? []),
			...(ts.getTrailingCommentRanges(source.text, node.getEnd()) ?? []),
		];
		if (
			comments.some(({ pos, end }) =>
				SUPPRESSED_TYPE_CHECK.test(source.text.slice(pos, end))
			)
		) {
			return true;
		}
		return ts.forEachChild(node, visit) === true;
	};
	return visit(source);
}

/** Stable, unsuppressed error identities for virtual transformations; positions may move. */
export function languageServiceErrors(
	service: ts.LanguageService,
	file: string
): string[] {
	const source = service.getProgram()?.getSourceFile(file);
	if (source && hasSuppressedTypeChecks(source)) {
		return [
			`${file}: TypeScript suppression directives prevent complete transformation type proof.`,
		];
	}
	return [
		...service.getCompilerOptionsDiagnostics(),
		...service.getSyntacticDiagnostics(file),
		...service.getSemanticDiagnostics(file),
	]
		.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
		.map((diagnostic) => {
			const message = ts.flattenDiagnosticMessageText(
				diagnostic.messageText,
				" "
			);
			return diagnostic.file
				? `${diagnostic.file.fileName}(1,1): error TS${diagnostic.code}: ${message}`
				: `error TS${diagnostic.code}: ${message}`;
		});
}

/**
 * Read and parse a Vue SFC file into a SourceFile by extracting its script block.
 * Uses a virtual .vue.ts filename so the TypeScript compiler accepts the content.
 * Returns null if the file cannot be read or contains no script block.
 */
function parseVueSourceFile(filePath: string): ts.SourceFile | null {
	const raw = ts.sys.readFile(filePath);
	if (!raw) {
		return null;
	}
	const script = extractVueScript(raw);
	if (!script) {
		return null;
	}
	const virtualName = `${filePath}.${script.lang}`;
	return createSourceFileFromText(virtualName, script.content);
}

/**
 * Parse an in-memory text string into a SourceFile without touching the disk.
 * Wraps the recurring `ts.createSourceFile(..., ts.ScriptTarget.Latest, true)` pattern.
 */
export function createSourceFileFromText(
	fileName: string,
	text: string
): ts.SourceFile {
	return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
}

/**
 * Read and parse a TypeScript/JavaScript/Vue file into a SourceFile.
 * For .vue files, the <script> block is extracted first.
 * Returns null if the file cannot be read or (for .vue) has no script block.
 */
export function parseSourceFile(filePath: string): ts.SourceFile | null {
	if (filePath.endsWith(".vue")) {
		return parseVueSourceFile(filePath);
	}
	const content = ts.sys.readFile(filePath);
	if (!content) {
		return null;
	}
	return createSourceFileFromText(filePath, content);
}

/**
 * Return a node's parent, typed as possibly-undefined.
 *
 * `ts.Node.parent` is declared non-nullable, but it is `undefined` at the
 * SourceFile root and throughout trees parsed without parent pointers. Reading
 * `.parent` directly hides that runtime nullability, so the linter flags the
 * defensive guards walkers need (`no-unnecessary-condition`). Routing parent
 * access through this helper restores the honest `ts.Node | undefined` type:
 * the guard stays necessary to the compiler and keeps its crash protection.
 */
export function parentOf(node: ts.Node | undefined): ts.Node | undefined {
	return node?.parent;
}

/**
 * Run a callback with a parsed source file from disk or an existing program.
 *
 * @example
 * const exports = withSourceFile(filePath, scanExports, []);
 *
 * @example
 * const refs = withSourceFile(
 *   program,
 *   filePath,
 *   (sourceFile) => scanModuleReferences(sourceFile, project),
 *   []
 * );
 */
export function withSourceFile<T>(
	filePath: string,
	callback: (sourceFile: ts.SourceFile) => T,
	fallback: T
): T;
export function withSourceFile<T>(
	program: ts.Program,
	filePath: string,
	callback: (sourceFile: ts.SourceFile) => T,
	fallback: T
): T;
export function withSourceFile<T>(
	source: string | ts.Program,
	filePathOrCallback: string | ((sourceFile: ts.SourceFile) => T),
	callbackOrFallback: ((sourceFile: ts.SourceFile) => T) | T,
	maybeFallback?: T
): T {
	let sourceFile: ts.SourceFile | undefined | null;
	let callback: (sourceFile: ts.SourceFile) => T;
	let fallback: T;

	if (typeof source === "string") {
		sourceFile = parseSourceFile(source);
		callback = filePathOrCallback as (sourceFile: ts.SourceFile) => T;
		fallback = callbackOrFallback as T;
	} else {
		sourceFile = source.getSourceFile(filePathOrCallback as string);
		callback = callbackOrFallback as (sourceFile: ts.SourceFile) => T;
		fallback = maybeFallback as T;
	}

	if (!sourceFile) {
		return fallback;
	}

	return callback(sourceFile);
}
