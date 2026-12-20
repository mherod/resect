import path from "node:path";
import { type DependencyGraph, mergeDependencyGraphs } from "../core/graph.ts";
import { createSourceGraphClassifiers } from "../core/prepared-source-graphs.ts";
import type {
	ProjectGraphSelection,
	ResolvedProjectGraphContext,
} from "../core/project-context.ts";
import { filterToWorkspaceBoundary } from "../core/workspace.ts";
import type { TidyOptions } from "../types/tidy.ts";
import type { ProjectConfig } from "../types.ts";
import { requireProjectGraphContext } from "./command-context.ts";

export interface TidyProjectContext {
	project: ProjectConfig;
	reportDirectory: string;
}

function tidyScanDirectory(
	reportDirectory: string,
	workspaceRoot: string | null
): string {
	if (workspaceRoot === null) {
		return reportDirectory;
	}
	// tidy mutates, so a request from outside the workspace it just widened to
	// is refused rather than silently rescoped.
	if (
		filterToWorkspaceBoundary([reportDirectory], workspaceRoot).length === 0
	) {
		throw new Error(`Directory is outside workspace root: ${workspaceRoot}`);
	}

	return workspaceRoot;
}

export interface TidySnapshot extends TidyProjectContext {
	selection: ProjectGraphSelection;
	graph: DependencyGraph;
	/** The original project's configs, before adding workspace consumers. */
	localGraph: DependencyGraph;
	/** The graph for the config that owns the edit target, when available. */
	primaryGraph?: DependencyGraph;
	classifiers: Awaited<ReturnType<typeof createSourceGraphClassifiers>>;
	scanDirectory: string;
	scopeDir: string;
	targetDirectory: string;
}

async function prepareSources(
	options: TidyOptions,
	{ project, reportDirectory }: TidyProjectContext,
	context: ResolvedProjectGraphContext
): Promise<TidySnapshot> {
	const selection = await context.buildGraphs();
	const { graphs, workspaceRoot, baseGraphs } = selection;
	const scanDirectory = tidyScanDirectory(reportDirectory, workspaceRoot);
	const scope = options.scope ? path.resolve(options.scope) : undefined;
	const graph = mergeDependencyGraphs(graphs.map((pair) => pair.graph));
	const classifiers = await createSourceGraphClassifiers(
		{ pairs: graphs },
		{
			directory: scanDirectory,
			frameworkConfigs: graphs.map((pair) => pair.tsconfigPath),
		}
	);
	const primaryGraph = baseGraphs.find(
		(pair) => pair.tsconfigPath === project.tsconfigPath
	)?.graph;
	// Widen the report without silently widening local edits. Merge only when a planner requests it.
	let localGraph: DependencyGraph | undefined;
	return {
		project,
		reportDirectory,
		selection,
		graph,
		primaryGraph,
		classifiers,
		scanDirectory,
		scopeDir: scope ?? scanDirectory,
		targetDirectory: scope ?? reportDirectory,
		get localGraph() {
			if (baseGraphs === graphs) {
				return graph;
			}
			localGraph ??= mergeDependencyGraphs(
				baseGraphs.map((pair) => pair.graph)
			);
			return localGraph;
		},
	};
}

/** A report stays serializable. Only its current caller can share the lazy sources with planning. */
export class TidyRun implements TidyProjectContext {
	readonly project: ProjectConfig;
	readonly reportDirectory: string;
	private readonly context: ResolvedProjectGraphContext;
	private readonly options: TidyOptions;
	private prepared?: Promise<TidySnapshot>;
	constructor(
		options: TidyOptions,
		provided?: TidyProjectContext,
		context?: ResolvedProjectGraphContext
	) {
		this.options = options;
		this.reportDirectory =
			provided?.reportDirectory ?? path.resolve(options.directory);
		this.context =
			context ??
			requireProjectGraphContext({
				project: options.project ?? provided?.project.tsconfigPath,
				searchPath: this.reportDirectory,
				workspace: options.workspace,
				onProgress: options.onProgress,
			});
		this.project =
			provided?.project ?? this.context.loadProject(this.reportDirectory);
	}
	async sources(): Promise<TidySnapshot> {
		this.prepared ??= prepareSources(this.options, this, this.context);
		return this.prepared;
	}
}

export function resolveTidyProjectContext(
	options: TidyOptions,
	provided?: TidyProjectContext
): TidyRun {
	return provided instanceof TidyRun
		? provided
		: new TidyRun(options, provided);
}
