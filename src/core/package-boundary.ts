import path from "node:path";
import ts from "typescript";
import type { ProjectConfig } from "../types.ts";
import { mapConcurrent } from "./concurrency.ts";
import {
	type BoundaryResolutionMode,
	type PackageBoundaryReach,
	scanPackageBoundaryReferences,
} from "./package-boundary-references.ts";
import {
	expandEntrypointCandidates,
	isTypeExportCondition,
	loadPackageExportManifest,
	matchPackageExportSubpath,
	matchPackageExportWildcard,
	PACKAGE_SOURCE_EXTENSIONS,
	type PackageExportManifest,
	type PackageExportTarget,
} from "./package-export-targets.ts";
import { isWithinPath } from "./path-utils.ts";
import { createProjectLoader } from "./project.ts";
import {
	createResolutionContext,
	matchPathAlias,
	normalizePath,
	packageNameFromSpecifier,
	resolveModuleSpecifier,
} from "./resolver.ts";
import { createSourceFileFromText } from "./source-file.ts";
import { discoverWorkspace, type WorkspaceInfo } from "./workspace.ts";

export type { PackageBoundaryReach } from "./package-boundary-references.ts";

export interface PackageBoundaryOptions {
	manifest?: PackageExportManifest;
	project?: ProjectConfig;
	/** A resolution host with any proposed file edits and removals overlaid. */
	overlay?: ts.ModuleResolutionHost;
	/** Existing virtual filenames that may match a wildcard export. */
	overlayFiles?: readonly string[];
	workspace?: WorkspaceInfo;
}

export interface PackageBoundaryStep {
	file: string;
	specifier: string;
	line: number;
}

export interface PackageBoundaryFinding {
	dependency: string;
	reach: PackageBoundaryReach;
	path: PackageBoundaryStep[];
}

export interface PackageBoundaryEntry extends PackageExportTarget {
	sourceFile: string | null;
	findings: PackageBoundaryFinding[];
}

export interface PackageBoundaryIssue {
	file: string;
	message: string;
	line?: number;
	specifier?: string;
}

export interface PackageBoundaryReport {
	directory: string;
	name: string | null;
	restrictedDependencies: string[];
	status: "complete" | "incomplete";
	entries: PackageBoundaryEntry[];
	issues: PackageBoundaryIssue[];
}

const EMITTED_DIRS = new Set(["dist", "build", "lib"]);
const DECLARATION_EXTENSION = /\.d\.(?:[cm])?ts$/u;
const NODE_MODULES_DIR = /(?:^|\/)node_modules\//u;
const DEPENDENCY_NAME = /^(?:@[\w.-]+\/)?[\w.-]+$/u;
const EXTENSIONS = new Set(PACKAGE_SOURCE_EXTENSIONS);
const COMMONJS_EXTENSION = /\.(?:cjs|cts)$/u;
const ES_MODULE_EXTENSION = /\.(?:mjs|mts)$/u;
const MODULE_VARIANTS = new Set([".cts", ".cjs", ".mts", ".mjs"]);
const SOURCE_DISCOVERY_EXCLUSIONS = ["**/node_modules/**", "**/.git/**"];

function sourceModuleMode(
	file: string,
	inherited: BoundaryResolutionMode
): BoundaryResolutionMode {
	if (COMMONJS_EXTENSION.test(file)) {
		return "require";
	}
	return ES_MODULE_EXTENSION.test(file) ? "import" : inherited;
}

function matchingSourceVariant(origin: string, candidates: string[]): string[] {
	const extension = path.extname(origin);
	if (!MODULE_VARIANTS.has(extension)) {
		return candidates.filter(
			(candidate) => !MODULE_VARIANTS.has(path.extname(candidate))
		);
	}
	const typedVariant = extension.startsWith(".c") ? ".cts" : ".mts";
	const typed = candidates.filter(
		(candidate) => path.extname(candidate) === typedVariant
	);
	return typed.length > 0
		? typed
		: candidates.filter(
				(candidate) => !MODULE_VARIANTS.has(path.extname(candidate))
			);
}

function defaultProject(rootDir: string): ProjectConfig {
	return {
		rootDir,
		tsconfigPath: path.join(rootDir, "tsconfig.json"),
		compilerOptions: {
			allowJs: true,
			module: ts.ModuleKind.Preserve,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
		},
		pathAliases: new Map(),
		include: [],
		exclude: [],
		files: [],
	};
}

function combineReach(
	parent: PackageBoundaryReach,
	child: PackageBoundaryReach
): PackageBoundaryReach {
	if (parent === "type-only" || child === "type-only") {
		return "type-only";
	}
	return parent === "lazy" || child === "lazy" ? "lazy" : "eager";
}

function sourceCandidates(
	directory: string,
	target: string,
	project: ProjectConfig,
	host: ts.ModuleResolutionHost
): string[] {
	const origins = sourceOrigins(directory, target, project);
	if (target.includes("*")) {
		return [];
	}
	const found = new Set<string>();
	for (const origin of origins) {
		for (const candidate of existingSourceCandidates(directory, origin, host)) {
			found.add(candidate);
		}
	}
	return [...found];
}

function sourceOrigins(
	directory: string,
	target: string,
	project: ProjectConfig
): string[] {
	const file = normalizePath(path.resolve(directory, target));
	if (!isWithinPath(directory, file)) {
		return [];
	}
	const { declarationDir, outDir, rootDir } = project.compilerOptions;
	const compilerOutput = [declarationDir, outDir].find(
		(dir) => dir && isWithinPath(dir, file)
	);
	const [firstDirectory = "", ...defaultRemainder] = path
		.relative(directory, file)
		.split(path.sep);
	const remainder = compilerOutput
		? path.relative(compilerOutput, file).split(path.sep)
		: defaultRemainder;
	const inEmittedDirectory =
		compilerOutput !== undefined || EMITTED_DIRS.has(firstDirectory);
	if (!inEmittedDirectory) {
		return [file];
	}
	if (compilerOutput && rootDir) {
		return [path.resolve(rootDir, ...remainder)];
	}
	return ["src", "source"].map((sourceDir) =>
		path.resolve(directory, sourceDir, ...remainder)
	);
}

function existingSourceCandidates(
	directory: string,
	origin: string,
	host: ts.ModuleResolutionHost
): string[] {
	if (!isWithinPath(directory, origin)) {
		return [];
	}
	const extension = path.extname(origin);
	if (extension === ".json") {
		return host.fileExists(origin) ? [origin] : [];
	}
	if (extension && !EXTENSIONS.has(extension)) {
		return [];
	}
	if (EXTENSIONS.has(extension) && host.fileExists(origin)) {
		return [origin];
	}
	return matchingSourceVariant(
		origin,
		expandEntrypointCandidates(
			directory,
			path.relative(directory, origin),
			undefined
		).filter(
			(candidate) =>
				isWithinPath(directory, candidate) &&
				EXTENSIONS.has(path.extname(candidate)) &&
				host.fileExists(candidate)
		)
	);
}

function wildcardOrigins(origin: string): string[] {
	const extension = path.extname(origin);
	if (!EXTENSIONS.has(extension)) {
		return [origin];
	}
	const stem = DECLARATION_EXTENSION.test(origin)
		? origin.replace(DECLARATION_EXTENSION, "")
		: origin.slice(0, -extension.length);
	const modules = COMMONJS_EXTENSION.test(origin) ? ".cts" : ".mts";
	const variants = PACKAGE_SOURCE_EXTENSIONS.filter(
		(ext) =>
			!MODULE_VARIANTS.has(ext) ||
			(MODULE_VARIANTS.has(extension) && ext === modules)
	).map((ext) => stem + ext);
	return [...new Set([origin, ...variants])];
}

function hasOneStar(value: string): boolean {
	const first = value.indexOf("*");
	return first >= 0 && first === value.lastIndexOf("*");
}

function selectTarget(
	manifest: PackageExportManifest,
	subpath: string,
	conditions: string[],
	mode: BoundaryResolutionMode,
	reach: PackageBoundaryReach
): string | null {
	const active = new Set(
		conditions.filter(
			(condition) =>
				!["import", "require", "module", "main"].includes(condition) &&
				(reach === "type-only" || !isTypeExportCondition(condition))
		)
	);
	active.add("default");
	active.add(mode);
	if (!active.has("browser")) {
		active.add("node");
	}
	if (reach === "type-only") {
		active.add("types");
	}
	if (!manifest.hasExports && subpath !== ".") {
		return subpath;
	}
	return (
		matchPackageExportSubpath(manifest.targets, subpath).find((candidate) =>
			candidate.conditions.every((condition) => active.has(condition))
		)?.target ?? null
	);
}

interface Visit {
	file: string;
	reach: PackageBoundaryReach;
	mode: BoundaryResolutionMode;
	via?: { step: PackageBoundaryStep; previous: Visit };
}

function evidence(
	visit: Visit,
	lastStep: PackageBoundaryStep
): PackageBoundaryStep[] {
	const steps = [lastStep];
	for (let via = visit.via; via; via = via.previous.via) {
		steps.push(via.step);
	}
	return steps.reverse();
}

/** Trace package exports through authored workspace modules without executing them. */
export async function analyzePackageBoundary(
	directory: string,
	options: PackageBoundaryOptions = {}
): Promise<PackageBoundaryReport> {
	const rootDir = normalizePath(path.resolve(directory));
	const host = options.overlay ?? ts.sys;
	const readFile = (file: string) => host.readFile(file);
	const [manifest, workspace] = await Promise.all([
		options.manifest ?? loadPackageExportManifest(rootDir, readFile),
		options.workspace ?? discoverWorkspace(rootDir),
	]);
	const workspaceManifests = await mapConcurrent(
		(workspace?.packages ?? []).filter(
			(pkg) => normalizePath(pkg.path) !== rootDir
		),
		async (pkg) => loadPackageExportManifest(pkg.path, readFile),
		{ concurrency: 4 }
	);
	const byName = new Map<string, PackageExportManifest>();
	for (const candidate of [...workspaceManifests, manifest]) {
		if (candidate.name) {
			byName.set(candidate.name, candidate);
		}
	}
	const issues = new Map<string, PackageBoundaryIssue>();
	const addIssue = (issue: PackageBoundaryIssue) =>
		issues.set(JSON.stringify(issue), issue);
	const manifestPath = path.join(rootDir, "package.json");
	for (const message of manifest.issues) {
		addIssue({ file: manifestPath, message });
	}
	const restricted = new Set(manifest.restrictedDependencies);
	const projectLoader = createProjectLoader();
	const projects = new Map<string, ProjectConfig>();
	const resolutions = new Map<
		ProjectConfig,
		ReturnType<typeof createResolutionContext>
	>();
	const discoveredFiles = new Map<string, string[]>();
	const sourceFiles = new Map<
		string,
		ReturnType<typeof scanPackageBoundaryReferences> | null
	>();
	const workspaceDirectories = [
		...new Set([
			rootDir,
			...(workspace?.packages ?? []).map((pkg) => normalizePath(pkg.path)),
		]),
	].sort((a, b) => b.length - a.length);
	const rootForFile = (file: string) =>
		workspaceDirectories.find((dir) => isWithinPath(dir, file)) ?? rootDir;
	const projectForRoot = (dir: string): ProjectConfig => {
		const known = projects.get(dir);
		if (known) {
			return known;
		}
		const config =
			options.project && dir === rootDir
				? options.project.tsconfigPath
				: projectLoader.resolve(undefined, dir);
		let project = defaultProject(dir);
		try {
			if (options.project && dir === rootDir) {
				project = options.project;
			} else if (config) {
				project = projectLoader.load(config);
			}
		} catch {
			addIssue({
				file: config ?? dir,
				message: "Could not load TypeScript configuration",
			});
		}
		projects.set(dir, project);
		resolutions.set(project, createResolutionContext(project, host));
		return project;
	};
	const referencesFor = (file: string, project: ProjectConfig) => {
		if (!sourceFiles.has(file)) {
			const text = readFile(file);
			sourceFiles.set(
				file,
				text === undefined || !EXTENSIONS.has(path.extname(file))
					? null
					: parseReferences(file, text, project)
			);
		}
		return sourceFiles.get(file) ?? null;
	};
	const entries = expandTargets().map(traceEntry);
	return {
		directory: rootDir,
		name: manifest.name,
		restrictedDependencies: [...restricted],
		status: issues.size === 0 ? "complete" : "incomplete",
		entries,
		issues: [...issues.values()],
	};

	function expandTargets(): PackageExportTarget[] {
		const expanded = new Map<string, PackageExportTarget>();
		const add = (row: PackageExportTarget) =>
			expanded.set(JSON.stringify(row), row);
		for (const row of manifest.targets) {
			if (!row.subpath.includes("*") || row.target === null) {
				add(row);
				continue;
			}
			const captures = wildcardCaptures(row.subpath, row.target);
			if (captures.length === 0) {
				add(row);
				continue;
			}
			for (const capture of captures) {
				const candidate = {
					...row,
					subpath: row.subpath.replace("*", () => capture),
					target: row.target.replace("*", () => capture),
				};
				const selected = matchPackageExportSubpath(
					manifest.targets,
					candidate.subpath
				);
				if (
					selected.some(
						(target) =>
							target.target === candidate.target &&
							JSON.stringify(target.conditions) ===
								JSON.stringify(candidate.conditions)
					)
				) {
					add(candidate);
				}
			}
		}
		return [...expanded.values()];
	}

	function wildcardCaptures(subpath: string, target: string): string[] {
		if (!(hasOneStar(subpath) && hasOneStar(target))) {
			return [];
		}
		const candidates = new Set<string>();
		for (const origin of sourceOrigins(
			rootDir,
			target,
			projectForRoot(rootDir)
		)) {
			const prefix = origin.slice(0, origin.indexOf("*"));
			const directory = path.dirname(`${prefix}candidate`);
			if (!isWithinPath(rootDir, directory)) {
				continue;
			}
			const spellings = wildcardOrigins(origin);
			for (const file of listSourceMatches(directory)) {
				if (
					DECLARATION_EXTENSION.test(file) &&
					!DECLARATION_EXTENSION.test(origin)
				) {
					continue;
				}
				for (const spelling of spellings) {
					const capture = matchPackageExportWildcard(spelling, file);
					if (capture !== undefined) {
						candidates.add(capture);
					}
				}
			}
		}
		return [...candidates].sort();
	}

	function listSourceMatches(directory: string): string[] {
		const prior = discoveredFiles.get(directory);
		if (prior) {
			return prior;
		}
		const found = [
			...new Set(
				[
					...ts.sys.readDirectory(
						directory,
						[...PACKAGE_SOURCE_EXTENSIONS, ".json"],
						SOURCE_DISCOVERY_EXCLUSIONS
					),
					...(options.overlayFiles ?? []).filter((file) =>
						isWithinPath(directory, file)
					),
				].map(normalizePath)
			),
		].filter((file) => host.fileExists(file));
		discoveredFiles.set(directory, found);
		return found;
	}

	function traceEntry(target: PackageExportTarget): PackageBoundaryEntry {
		const entry: PackageBoundaryEntry = {
			...target,
			sourceFile: null,
			findings: [],
		};
		if (target.target === null) {
			return entry;
		}
		const candidates = sourceCandidates(
			rootDir,
			target.target,
			projectForRoot(rootDir),
			host
		);
		const [file] = candidates;
		if (!file || candidates.length > 1 || target.subpath.includes("*")) {
			addIssue({
				file: manifestPath,
				specifier: target.subpath,
				message: `Could not uniquely map ${target.target} to an authored source entrypoint`,
			});
			return entry;
		}
		entry.sourceFile = file;
		if (file.endsWith(".json")) {
			return entry;
		}
		const typeEntry =
			target.conditions.some(isTypeExportCondition) ||
			DECLARATION_EXTENSION.test(target.target) ||
			DECLARATION_EXTENSION.test(file);
		const mode =
			target.conditions.includes("require") ||
			COMMONJS_EXTENSION.test(target.target)
				? "require"
				: "import";
		entry.findings = traceGraph(
			{ file, reach: typeEntry ? "type-only" : "eager", mode },
			target.conditions
		);
		return entry;
	}

	function parseReferences(file: string, text: string, project: ProjectConfig) {
		const source = createSourceFileFromText(file, text);
		if (
			"parseDiagnostics" in source &&
			Array.isArray(source.parseDiagnostics) &&
			source.parseDiagnostics.length > 0
		) {
			addIssue({ file, message: "Source module contains syntax errors" });
		}
		return scanPackageBoundaryReferences(
			source,
			project.compilerOptions.verbatimModuleSyntax ?? false
		);
	}

	function traceGraph(
		root: Visit,
		conditions: string[]
	): PackageBoundaryFinding[] {
		const pending = [root];
		const visited = new Set([
			JSON.stringify([root.file, root.reach, root.mode]),
		]);
		const findings = new Map<string, PackageBoundaryFinding>();
		// The array iterator also visits modules appended during the walk.
		for (const visit of pending) {
			if (visit.file.endsWith(".json")) {
				continue;
			}
			const project = projectForRoot(rootForFile(visit.file));
			const references = referencesFor(visit.file, project);
			if (!references) {
				addIssue({
					file: visit.file,
					message: "Could not read an authored TypeScript or JavaScript module",
				});
				continue;
			}
			const projectedTypes =
				visit.reach === "type-only" && !DECLARATION_EXTENSION.test(visit.file);
			for (const reference of references) {
				if (projectedTypes && reference.reach === "lazy") {
					continue;
				}
				if (reference.specifier === null) {
					addIssue({
						file: visit.file,
						line: reference.line,
						message: "Non-literal module specifier cannot be traced",
					});
					continue;
				}
				const step = {
					file: visit.file,
					specifier: reference.specifier,
					line: reference.line,
				};
				const reach = combineReach(visit.reach, reference.reach);
				const mode = reference.mode ?? visit.mode;
				const outcome = follow(step, project, conditions, mode, reach);
				if (outcome?.kind === "restricted") {
					// A value dependency in an implementation does not establish that
					// its generated declaration exposes a dependency on that package.
					if (projectedTypes && reference.reach !== "type-only") {
						continue;
					}
					const key = JSON.stringify([outcome.name, reach]);
					if (!findings.has(key)) {
						findings.set(key, {
							dependency: outcome.name,
							reach,
							path: evidence(visit, step),
						});
					}
				}
				if (outcome?.kind === "source") {
					const nextMode = sourceModuleMode(outcome.file, mode);
					const nextReach = DECLARATION_EXTENSION.test(outcome.file)
						? "type-only"
						: reach;
					const key = JSON.stringify([outcome.file, nextReach, nextMode]);
					if (!visited.has(key)) {
						visited.add(key);
						pending.push({
							file: outcome.file,
							reach: nextReach,
							mode: nextMode,
							via: { step, previous: visit },
						});
					}
				}
			}
		}
		return [...findings.values()];
	}

	function follow(
		step: PackageBoundaryStep,
		project: ProjectConfig,
		conditions: string[],
		mode: BoundaryResolutionMode,
		reach: PackageBoundaryReach
	):
		| { kind: "restricted"; name: string }
		| { kind: "source"; file: string }
		| undefined {
		const resolved = resolveModuleSpecifier(
			step.specifier,
			step.file,
			project,
			resolutions.get(project)
		);
		const name = packageNameFromSpecifier(step.specifier);
		const local = name ? byName.get(name) : undefined;
		const file =
			resolved.kind === "resolved" ? normalizePath(resolved.path) : null;
		const alias = matchPathAlias(step.specifier, project);
		if (file && !NODE_MODULES_DIR.test(file) && (!local || alias)) {
			if (EXTENSIONS.has(path.extname(file))) {
				return { kind: "source", file };
			}
			if (file.endsWith(".json")) {
				return undefined;
			}
			addIssue({
				...step,
				message: "Resolved module uses an unsupported source format",
			});
			return undefined;
		}
		if (name && restricted.has(name)) {
			return { kind: "restricted", name };
		}
		if (name && local) {
			const suffix = step.specifier.slice(name.length);
			const target = selectTarget(
				local,
				suffix ? `.${suffix}` : ".",
				conditions,
				mode,
				reach
			);
			const candidates = target
				? sourceCandidates(
						local.directory,
						target,
						projectForRoot(local.directory),
						host
					)
				: [];
			if (candidates.length === 1 && candidates[0]) {
				return { kind: "source", file: candidates[0] };
			}
			addIssue({
				...step,
				message:
					"Could not resolve this workspace package export to one source module",
			});
			return undefined;
		}
		if (
			resolved.kind === "unresolvable" ||
			(resolved.kind === "external" && alias !== null) ||
			(resolved.kind === "external" &&
				!(name && DEPENDENCY_NAME.test(name)) &&
				!step.specifier.startsWith("node:"))
		) {
			addIssue({ ...step, message: "Could not resolve this module specifier" });
		}
		return undefined;
	}
}
