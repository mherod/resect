import path from "node:path";
import type { ModuleReference } from "../types/graph.ts";
import type { ProjectConfig } from "../types.ts";
import { removeExtension } from "./constants.ts";
import {
	createFrameworkGeneratedArtifactClassifier,
	excludeClassifiedFiles,
	type FrameworkGeneratedArtifact,
	type FrameworkGeneratedArtifactClassifier,
} from "./generated-artifacts.ts";
import { type DependencyGraph, mergeDependencyGraphs } from "./graph.ts";
import {
	createNonSourceClassifier,
	type NonSourceClassifier,
	type NonSourceFile,
} from "./non-source-files.ts";
import { isWithinPath } from "./path-utils.ts";
import type { ProjectGraphResult } from "./project-context.ts";
import { normalizePath } from "./resolver.ts";

interface CompilerGeneratedFile {
	file: string;
	outDir: string;
	sourceFile?: string;
	tsconfigPath: string;
}

interface CompilerOutputProjectGraph {
	graph: DependencyGraph;
	project: ProjectConfig;
}

interface CompilerOutputBoundary {
	outDir?: string;
	project: ProjectConfig;
	sourceFiles: Set<string>;
	sourceFilesByStem: Map<string, string[]>;
}

const moduleStem = (file: string): string =>
	removeExtension(file.endsWith(".map") ? file.slice(0, -4) : file);

const projectBoundary = (project: ProjectConfig): CompilerOutputBoundary => {
	const outDir = project.compilerOptions.outDir
		? normalizePath(
				path.resolve(project.rootDir, project.compilerOptions.outDir)
			)
		: undefined;
	const sourceRoot = normalizePath(
		project.compilerOptions.rootDir
			? path.resolve(project.rootDir, project.compilerOptions.rootDir)
			: project.rootDir
	);
	const sourceFiles = new Set(project.files.map(normalizePath));
	const sourceFilesByStem = new Map<string, string[]>();
	for (const file of sourceFiles) {
		if (outDir && isWithinPath(outDir, file)) {
			continue;
		}
		const stem = moduleStem(normalizePath(path.relative(sourceRoot, file)));
		const matches = sourceFilesByStem.get(stem) ?? [];
		matches.push(file);
		sourceFilesByStem.set(stem, matches);
	}
	return {
		outDir,
		project,
		sourceFiles,
		sourceFilesByStem,
	};
};

const sourceFileForGenerated = (
	file: string,
	boundary: CompilerOutputBoundary
): string | undefined => {
	if (!boundary.outDir) {
		return undefined;
	}
	const relativeOutput = normalizePath(path.relative(boundary.outDir, file));
	const candidates = boundary.sourceFilesByStem.get(moduleStem(relativeOutput));
	return candidates?.length === 1 ? candidates[0] : undefined;
};

const generatedFileMetadata = (
	file: string,
	boundaries: CompilerOutputBoundary[]
): CompilerGeneratedFile | undefined => {
	const authoredOwner = boundaries.find(
		(boundary) =>
			boundary.sourceFiles.has(file) &&
			!(boundary.outDir && isWithinPath(boundary.outDir, file))
	);
	if (authoredOwner) {
		return undefined;
	}
	const boundary = boundaries
		.filter(
			(candidate) => candidate.outDir && isWithinPath(candidate.outDir, file)
		)
		.sort((a, b) => (b.outDir?.length ?? 0) - (a.outDir?.length ?? 0))
		.at(0);
	if (!boundary?.outDir) {
		return undefined;
	}
	return {
		file,
		outDir: boundary.outDir,
		sourceFile: sourceFileForGenerated(file, boundary),
		tsconfigPath: boundary.project.tsconfigPath,
	};
};

const projectCompilerOutputGraph = (
	input: CompilerOutputProjectGraph,
	boundaries: CompilerOutputBoundary[]
): { excluded: CompilerGeneratedFile[]; graph: DependencyGraph } => {
	const excludedByFile = new Map<string, CompilerGeneratedFile>();
	const imports = new Map<string, ModuleReference[]>();
	const importedBy = new Map<string, ModuleReference[]>();

	for (const [file, refs] of input.graph.imports) {
		const normalizedFile = normalizePath(file);
		const generatedSource = generatedFileMetadata(normalizedFile, boundaries);
		if (generatedSource) {
			excludedByFile.set(normalizedFile, generatedSource);
			continue;
		}

		const projectedRefs: ModuleReference[] = [];
		for (const ref of refs) {
			const normalizedTarget = normalizePath(ref.resolvedPath);
			const generatedTarget = generatedFileMetadata(
				normalizedTarget,
				boundaries
			);
			if (generatedTarget) {
				excludedByFile.set(normalizedTarget, generatedTarget);
				if (!generatedTarget.sourceFile) {
					continue;
				}
				projectedRefs.push({
					...ref,
					resolvedPath: generatedTarget.sourceFile,
				});
				continue;
			}
			projectedRefs.push(ref);
		}
		imports.set(normalizedFile, projectedRefs);
	}

	for (const [file] of input.graph.importedBy) {
		const normalizedFile = normalizePath(file);
		const generatedTarget = generatedFileMetadata(normalizedFile, boundaries);
		if (generatedTarget) {
			excludedByFile.set(normalizedFile, generatedTarget);
		}
	}

	for (const refs of imports.values()) {
		for (const ref of refs) {
			const target = normalizePath(ref.resolvedPath);
			const existing = importedBy.get(target) ?? [];
			existing.push(ref);
			importedBy.set(target, existing);
		}
	}

	return {
		excluded: [...excludedByFile.values()].sort((a, b) =>
			a.file.localeCompare(b.file)
		),
		graph: {
			...input.graph,
			imports,
			importedBy,
			skippedFiles: input.graph.skippedFiles.filter(
				(file) => !generatedFileMetadata(normalizePath(file), boundaries)
			),
			barrelFiles: new Set(
				[...input.graph.barrelFiles].filter(
					(file) => !generatedFileMetadata(normalizePath(file), boundaries)
				)
			),
		},
	};
};

interface SourceGraphSet {
	/** A graph the caller already merged, if its policy filters after merging. */
	graph?: DependencyGraph;
	pairs?: readonly ProjectGraphResult[];
}

interface SourceGraphClassifiers {
	nonSource?: NonSourceClassifier;
	framework?: FrameworkGeneratedArtifactClassifier;
}

/** Scope the filesystem probes to the caller's already-built graph set. */
export async function createSourceGraphClassifiers(
	{ graph, pairs = [] }: SourceGraphSet,
	options: {
		directory: string;
		includeIgnored?: boolean;
		nonSourceProject?: ProjectConfig;
		frameworkConfigs?: readonly string[];
	}
): Promise<SourceGraphClassifiers> {
	const framework = options.frameworkConfigs
		? await createFrameworkGeneratedArtifactClassifier(options.frameworkConfigs)
		: undefined;
	const nonSource = options.includeIgnored
		? undefined
		: await createNonSourceClassifier(
				graph
					? [...graph.imports.keys()]
					: pairs.flatMap((pair) => [...pair.graph.imports.keys()]),
				options.directory,
				options.nonSourceProject
			);
	return { nonSource, framework };
}

interface SourceGraphPreparation extends SourceGraphSet {
	/** Audit can map compiler output to an unambiguous authored counterpart. */
	compilerProjects?: readonly CompilerOutputProjectGraph[];
	/** Audit reports files removed after compiler projection. Other callers report Git's full classification. */
	nonSourceCoverage: "pruned" | "classified";
}

interface PreparedSourceGraphs {
	graph?: DependencyGraph;
	sourcePairs: readonly ProjectGraphResult[];
	skippedFiles: string[];
	excludedCompilerGeneratedFiles: CompilerGeneratedFile[];
	excludedFrameworkGeneratedFiles: FrameworkGeneratedArtifact[];
	excludedNonSourceFiles: readonly NonSourceFile[];
}

function sortByFile<T extends { file: string }>(files: Map<string, T>): T[] {
	return [...files.values()].sort((a, b) => a.file.localeCompare(b.file));
}

export function prepareSourceGraphs(
	input: SourceGraphPreparation & { graph: DependencyGraph },
	classifiers: SourceGraphClassifiers
): PreparedSourceGraphs & { graph: DependencyGraph };
export function prepareSourceGraphs(
	input: SourceGraphPreparation,
	classifiers: SourceGraphClassifiers
): PreparedSourceGraphs;
/** Prepare invocation-local source views without loading projects or rebuilding graphs. */
export function prepareSourceGraphs(
	input: SourceGraphPreparation,
	{ nonSource, framework }: SourceGraphClassifiers
): PreparedSourceGraphs {
	const compilerProjects = input.compilerProjects ?? [];
	const compilerExclusions = new Map<string, CompilerGeneratedFile>();
	const frameworkExclusions = new Map<string, FrameworkGeneratedArtifact>();
	const nonSourceExclusions = new Map<string, NonSourceFile>();
	const filter = (graph: DependencyGraph): DependencyGraph => {
		let sourceGraph = graph;
		if (nonSource) {
			const result = excludeClassifiedFiles(sourceGraph, nonSource);
			for (const file of result.excludedFiles) {
				nonSourceExclusions.set(file.file, file);
			}
			sourceGraph = result.graph;
		}
		if (framework) {
			const result = excludeClassifiedFiles(sourceGraph, framework);
			for (const file of result.excludedFiles) {
				frameworkExclusions.set(file.file, file);
			}
			sourceGraph = result.graph;
		}
		return sourceGraph;
	};

	let graph = input.graph;
	if (compilerProjects.length > 0) {
		const boundaries = compilerProjects.map(({ project }) =>
			projectBoundary(project)
		);
		const projected = compilerProjects.map((item) => {
			const result = projectCompilerOutputGraph(item, boundaries);
			for (const file of result.excluded) {
				compilerExclusions.set(file.file, file);
			}
			return result.graph;
		});
		graph = mergeDependencyGraphs(projected);
	}
	if (graph) {
		graph = filter(graph);
	}

	const pairs = input.pairs ?? [];
	const sourcePairs =
		nonSource || framework
			? pairs.map((pair) => {
					const sourceGraph = filter(pair.graph);
					return sourceGraph === pair.graph
						? pair
						: { ...pair, graph: sourceGraph };
				})
			: pairs;
	// Unused filters each config before merging so coverage still describes every input.
	graph ??=
		sourcePairs.length > 1
			? mergeDependencyGraphs(sourcePairs.map((pair) => pair.graph))
			: sourcePairs[0]?.graph;

	return {
		graph,
		sourcePairs,
		skippedFiles: graph?.skippedFiles ?? [],
		excludedCompilerGeneratedFiles: sortByFile(compilerExclusions),
		excludedFrameworkGeneratedFiles: sortByFile(frameworkExclusions),
		excludedNonSourceFiles:
			input.nonSourceCoverage === "pruned"
				? sortByFile(nonSourceExclusions)
				: (nonSource?.excluded ?? []),
	};
}
