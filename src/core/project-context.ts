import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { ProgressCallback } from "../types/progress.ts";
import type { WorkspaceCoverage } from "../types/workspace-coverage.ts";
import type { ProjectConfig } from "../types.ts";
import { mapConcurrent } from "./concurrency.ts";
import {
	buildDependencyGraph,
	buildProjectGraphs,
	type DependencyGraph,
	type GraphBuildOptions,
	mergeDependencyGraphs,
} from "./graph.ts";
import { dedupeTsconfigResults, isWithinPath } from "./path-utils.ts";
import {
	createProjectLoader,
	type ProjectLoader,
	type ProjectLoaderDependencies,
} from "./project.ts";
import { discoverProject } from "./tsconfig-discovery.ts";
import { discoverWorkspace, type WorkspaceInfo } from "./workspace.ts";
import {
	finishCoverage,
	initialCoverage,
	packageOwner,
	reportDirectory,
	selectReportConfigs,
} from "./workspace-coverage.ts";

export type ProjectGraphMode = "none" | "project" | "project-configs";
export type ProjectWorkspaceMode = "none" | "discover" | "projects";
export type WorkspaceProjectErrorMode = "skip" | "throw";
export type ProjectGraphResult = Awaited<
	ReturnType<typeof buildProjectGraphs>
>[number];

export interface ProjectContextOptions {
	/** Explicit tsconfig file or project directory. */
	project?: string;
	/** Starting path for nearest-config resolution when project is omitted. */
	searchPath: string;
	/** Select the owning config for this file before building graphs. */
	targetFile?: string;
	/** Defaults to no graphs; all-config mode includes sibling configs. */
	graph?: ProjectGraphMode;
	retainProgram?: boolean;
	/** All-config discovery starts at the resolved config unless overridden. */
	projectConfigsFrom?: "resolved" | "owning";
	/** Defaults to none; projects loads siblings without implying graph builds. */
	workspace?: ProjectWorkspaceMode;
	workspaceStart?: string;
	/** Takes precedence over workspaceStart and the explicit project path. */
	workspaceFromProjectRoot?: boolean;
	mergeWorkspaceGraphs?: boolean;
	workspaceProjectErrors?: WorkspaceProjectErrorMode;
	onProgress?: ProgressCallback;
}

export interface ResolvedProjectContext {
	tsconfigPath: string;
	project: ProjectConfig;
}

interface AssembledProjectContext {
	graph?: DependencyGraph;
	graphs: ProjectGraphResult[];
	workspace?: WorkspaceInfo;
	extraProjects: ProjectConfig[];
}

export interface ProjectContext
	extends ResolvedProjectContext,
		AssembledProjectContext {
	/** Return the exact configuration used to construct this graph. */
	projectForGraph: (tsconfigPath: string) => ProjectConfig;
}

export interface ProjectContextDependencies extends ProjectLoaderDependencies {
	buildDependencyGraph: typeof buildDependencyGraph;
	discoverWorkspace: typeof discoverWorkspace;
}

export interface ProjectGraphContextOptions extends GraphBuildOptions {
	tsconfigPath: string;
	/** Omitted when workspace expansion is disabled. */
	workspaceStart?: string;
}

export interface ProjectGraphContext {
	graphs: ProjectGraphResult[];
	/** Null when expansion is disabled or discovery finds no workspace packages. */
	workspaceRoot: string | null;
}

export interface ResolveProjectGraphContextOptions extends GraphBuildOptions {
	project?: string;
	searchPath: string;
	workspace?: boolean;
}

/** Primary configs are kept separate from the expanded report scope for local planners. */
export interface ProjectGraphSelection extends ProjectGraphContext {
	baseGraphs: ProjectGraphResult[];
	/** Undefined means unrequested. A null workspace is a completed negative lookup. */
	workspace?: WorkspaceInfo | null;
	workspaceStart?: string;
}

/** Reuse only directories traversed during the original lookup, including a known absence. */
export function selectedWorkspaceForDirectory(
	selection: ProjectGraphSelection,
	directory: string
): WorkspaceInfo | null | undefined {
	const { workspaceStart, workspace } = selection;
	if (!(workspaceStart && isWithinPath(directory, workspaceStart))) {
		return undefined;
	}
	if (workspace && !isWithinPath(workspace.root, directory)) {
		return undefined;
	}
	return workspace;
}

/** One invocation owns selection, optional mutation config, and report graphs. */
export interface ResolvedProjectGraphContext {
	tsconfigPath: string;
	loadProject: (targetFile?: string) => ProjectConfig;
	buildGraphs: () => Promise<ProjectGraphSelection>;
}

/** Explicit config paths must start workspace discovery at their directory. */
export function projectWorkspaceSearchDirectory(
	project: string | undefined,
	searchPath: string
): string {
	if (!project) {
		return searchPath;
	}
	const resolved = path.resolve(project);
	return resolved.endsWith(".json") ? path.dirname(resolved) : resolved;
}

export function resolveProjectGraphContext(
	options: ResolveProjectGraphContextOptions,
	dependencies: Partial<ProjectContextDependencies> = {}
): ResolvedProjectGraphContext | null {
	const loader = createProjectLoader(dependencies);
	const tsconfigPath = loader.resolve(options.project, options.searchPath);
	if (!tsconfigPath) {
		return null;
	}
	return {
		tsconfigPath,
		loadProject: (targetFile) => loader.load(tsconfigPath, targetFile),
		buildGraphs: deferredGraphs(
			loader,
			{
				...options,
				tsconfigPath,
				workspaceStart: options.workspace
					? projectWorkspaceSearchDirectory(options.project, options.searchPath)
					: undefined,
			},
			dependencies
		),
	};
}

/** File commands scope report graphs to the owning configuration, even when a solution selected it. */
export function resolveFileGraphContext(
	options: ResolveProjectGraphContextOptions & { targetFile: string },
	dependencies: Partial<ProjectContextDependencies> = {}
) {
	const loader = createProjectLoader(dependencies);
	const resolved = resolveProjectContext(options, loader);
	if (!resolved) {
		return null;
	}
	return {
		...resolved,
		buildGraphs: deferredGraphs(
			loader,
			{
				...options,
				tsconfigPath: resolved.project.tsconfigPath,
				workspaceStart: options.workspace
					? resolved.project.rootDir
					: undefined,
			},
			dependencies
		),
	};
}

function deferredGraphs(
	loader: ProjectLoader,
	options: ProjectGraphContextOptions,
	dependencies: Partial<ProjectContextDependencies>
) {
	const request = createSetupRequest(loader, options, dependencies);
	let graphs: Promise<ProjectGraphSelection> | undefined;
	return async () => {
		graphs ??= assembleProjectGraphContext(options, request);
		return graphs;
	};
}

/** Resolve/load remains synchronous for consumers that do not need graphs. */
export function resolveProjectContext(
	options: Pick<ProjectContextOptions, "project" | "searchPath" | "targetFile">,
	loader: ProjectLoader = createProjectLoader()
): ResolvedProjectContext | null {
	const tsconfigPath = loader.resolve(options.project, options.searchPath);
	return tsconfigPath
		? { tsconfigPath, project: loader.load(tsconfigPath, options.targetFile) }
		: null;
}

interface WorkspacePolicy {
	mode: Exclude<ProjectWorkspaceMode, "none"> | "project-configs";
	start: string;
	errors: WorkspaceProjectErrorMode;
}

interface AssemblyOptions {
	tsconfigPath: string;
	project?: ProjectConfig;
	projectConfigsFrom?: "resolved" | "owning";
	graph: ProjectGraphMode;
	mergeGraph: boolean;
	mergeWorkspaceGraphs?: boolean;
	workspace?: WorkspacePolicy;
}

/** All transient configuration and graph reuse belongs to this request. */
function createSetupRequest(
	loader: ProjectLoader,
	options: GraphBuildOptions,
	dependencies: Partial<ProjectContextDependencies>
) {
	const graphOptions: GraphBuildOptions = {
		onProgress: options.onProgress,
		retainProgram: options.retainProgram,
	};
	const buildGraph = dependencies.buildDependencyGraph ?? buildDependencyGraph;
	const graphs = new Map<
		string,
		{ project: ProjectConfig; result: Promise<DependencyGraph> }
	>();
	const graphSets = new Map<string, Promise<ProjectGraphResult[]>>();
	const graph = async (project: ProjectConfig): Promise<DependencyGraph> => {
		const key = path.resolve(project.tsconfigPath);
		let entry = graphs.get(key);
		if (!entry) {
			entry = { project, result: buildGraph(project, graphOptions) };
			graphs.set(key, entry);
		}
		return entry.result;
	};
	return {
		loader,
		graphOptions,
		discoverWorkspace: dependencies.discoverWorkspace ?? discoverWorkspace,
		graph,
		projectForGraph: (tsconfigPath: string) => {
			const entry = graphs.get(path.resolve(tsconfigPath));
			if (!entry) {
				throw new Error(`No prepared project for ${tsconfigPath}`);
			}
			return entry.project;
		},
		async graphs(tsconfigPath: string): Promise<ProjectGraphResult[]> {
			const key = path.resolve(tsconfigPath);
			let result = graphSets.get(key);
			if (!result) {
				result = buildProjectGraphs(tsconfigPath, graphOptions, {
					loadProjects: loader.configs,
					buildGraph: graph,
				});
				graphSets.set(key, result);
			}
			return result;
		},
	};
}

type SetupRequest = ReturnType<typeof createSetupRequest>;

async function buildBaseGraphs(
	options: AssemblyOptions,
	request: SetupRequest
): Promise<ProjectGraphResult[]> {
	if (options.graph === "none") {
		return [];
	}
	if (options.graph === "project" && options.project) {
		return [
			{
				tsconfigPath: options.project.tsconfigPath,
				graph: await request.graph(options.project),
			},
		];
	}
	return request.graphs(
		options.projectConfigsFrom === "owning" && options.project
			? options.project.tsconfigPath
			: options.tsconfigPath
	);
}

async function loadWorkspaceProjects(
	workspace: WorkspaceInfo,
	primaryConfigs: Set<string>,
	policy: WorkspacePolicy,
	loader: ProjectLoader
): Promise<ProjectConfig[]> {
	const packages = workspace.packages.filter(
		(pkg) =>
			pkg.tsconfigPath && !primaryConfigs.has(path.resolve(pkg.tsconfigPath))
	);
	const projects = await mapConcurrent(packages, async (pkg) => {
		if (!pkg.tsconfigPath) {
			return null;
		}
		try {
			return loader.load(pkg.tsconfigPath);
		} catch (error) {
			if (policy.errors === "throw") {
				throw error;
			}
			return null;
		}
	});
	return projects.filter(
		(project): project is ProjectConfig => project !== null
	);
}

function workspacePackageRoots(
	workspace: WorkspaceInfo,
	rejectDuplicates = false
) {
	const roots = new Map<string, string>();
	const add = (name: string, root: string) => {
		if (rejectDuplicates && roots.has(name) && roots.get(name) !== root) {
			throw new Error(`Duplicate workspace package name: ${name}`);
		}
		roots.set(name, root);
	};
	for (const pkg of workspace.packages) {
		add(pkg.name, pkg.path);
	}
	if (workspace.rootPackage?.name) {
		add(workspace.rootPackage.name, workspace.root);
	}
	return roots;
}

export interface WorkspaceReportContext extends ProjectGraphContext {
	coverage: WorkspaceCoverage;
	scannedSources: ReadonlySet<string>;
	projects: ProjectConfig[];
	ownerOf: (file: string) => string | undefined;
}

export interface WorkspaceReportOptions {
	directory: string;
	project?: string;
	onProgress?: ProgressCallback;
}

/** A workspace report must account for every member, even when no root config exists. */
export async function prepareWorkspaceReport(
	options: WorkspaceReportOptions,
	dependencies: Partial<ProjectContextDependencies> = {}
): Promise<WorkspaceReportContext> {
	const coverage = initialCoverage(options.directory);
	let scannedSources = new Set<string>();
	const graphs: ProjectGraphResult[] = [];
	const projects: ProjectConfig[] = [];
	try {
		coverage.reportRoot = reportDirectory(options.directory);
		const project =
			options.project === undefined ? undefined : realpathSync(options.project);
		const directoryAnchor = project && statSync(project).isDirectory();
		const start = directoryAnchor
			? project
			: reportDirectory(
					projectWorkspaceSearchDirectory(project, coverage.reportRoot)
				);
		const loader = createProjectLoader({
			...dependencies,
			discoverProject: (dir) =>
				(dependencies.discoverProject ?? discoverProject)(dir, {
					freshMembership: true,
				}),
		});
		const resolved = loader.resolve(
			directoryAnchor ? undefined : project,
			start
		);
		const request = createSetupRequest(
			loader,
			{ retainProgram: false, onProgress: options.onProgress },
			dependencies
		);
		const unavailable: string[] = [];
		const workspace = await request.discoverWorkspace(start, {
			onUnavailableManifest: (manifest) => unavailable.push(manifest),
		});
		const entries = selectReportConfigs(
			coverage,
			loader,
			workspace,
			unavailable,
			resolved,
			project !== undefined
		);
		if (workspace) {
			request.graphOptions.workspacePackageRoots = workspacePackageRoots(
				workspace,
				true
			);
		}
		// Keep graph setup bounded, preserving config and progress order across failures.
		for (const { project: config, receipt } of entries) {
			if (!config) {
				continue;
			}
			try {
				const graph = await request.graph(config);
				graphs.push({ tsconfigPath: config.tsconfigPath, graph });
				projects.push(config);
			} catch (error) {
				receipt.status = "failed";
				receipt.reason = String(error);
			}
		}
		scannedSources = finishCoverage(coverage, entries, graphs);
	} catch (error) {
		coverage.errors.push(String(error));
	}
	return {
		coverage,
		scannedSources,
		graphs,
		projects,
		workspaceRoot: coverage.workspaceRoot,
		ownerOf: packageOwner(coverage.packages),
	};
}

async function assembleProjectContext(
	options: AssemblyOptions,
	request: SetupRequest
): Promise<AssembledProjectContext & { baseGraphs: ProjectGraphResult[] }> {
	const policy = options.workspace;
	// Reporting previously built the base configs before workspace discovery;
	// command setup discovers first. Preserve primary failure/progress ordering.
	let workspace =
		policy && policy.mode !== "project-configs"
			? await request.discoverWorkspace(policy.start)
			: null;
	if (workspace && options.mergeWorkspaceGraphs) {
		request.graphOptions.workspacePackageRoots =
			workspacePackageRoots(workspace);
	}
	const baseGraphs = await buildBaseGraphs(options, request);
	let graphs = baseGraphs;
	let graph: DependencyGraph | undefined;
	if (options.mergeGraph && options.graph !== "none") {
		graph =
			options.graph === "project"
				? graphs[0]?.graph
				: mergeDependencyGraphs(graphs.map((result) => result.graph));
	}
	let extraProjects: ProjectConfig[] = [];
	if (policy?.mode === "project-configs") {
		workspace = await request.discoverWorkspace(policy.start);
		if (workspace && workspace.packages.length > 0) {
			const packageGraphs = await mapConcurrent(
				workspace.packages.filter((pkg) => pkg.tsconfigPath),
				async (pkg) =>
					pkg.tsconfigPath ? request.graphs(pkg.tsconfigPath) : [],
				{ onError: (): ProjectGraphResult[] => [] }
			);
			graphs = dedupeTsconfigResults([...graphs, ...packageGraphs.flat()]);
		}
	} else if (policy?.mode === "projects" && workspace) {
		const primaryConfigs = new Set(
			[
				options.tsconfigPath,
				...graphs.map((result) => result.tsconfigPath),
			].map((config) => path.resolve(config))
		);
		if (options.project) {
			primaryConfigs.add(path.resolve(options.project.tsconfigPath));
		}
		extraProjects = await loadWorkspaceProjects(
			workspace,
			primaryConfigs,
			policy,
			request.loader
		);
	}
	if (graph && options.mergeWorkspaceGraphs) {
		const merged = await mergeWorkspaceProjectGraphs(
			graph,
			graphs,
			extraProjects,
			policy?.errors ?? "skip",
			request
		);
		graph = merged.graph;
		graphs = merged.graphs;
	}
	return {
		graph,
		graphs,
		baseGraphs,
		workspace: workspace ?? undefined,
		extraProjects,
	};
}

async function mergeWorkspaceProjectGraphs(
	baseGraph: DependencyGraph,
	baseGraphs: ProjectGraphResult[],
	projects: ProjectConfig[],
	errorMode: WorkspaceProjectErrorMode,
	request: SetupRequest
): Promise<{ graph: DependencyGraph; graphs: ProjectGraphResult[] }> {
	const build = async (
		project: ProjectConfig
	): Promise<ProjectGraphResult> => ({
		tsconfigPath: project.tsconfigPath,
		graph: await request.graph(project),
	});
	const results =
		errorMode === "throw"
			? await mapConcurrent(projects, build)
			: await mapConcurrent(projects, build, { onError: () => null });
	const available = results.filter(
		(result): result is ProjectGraphResult => result !== null
	);
	return {
		graph: mergeDependencyGraphs([
			baseGraph,
			...available.map((result) => result.graph),
		]),
		graphs: [...baseGraphs, ...available],
	};
}

function commandWorkspacePolicy(
	options: ProjectContextOptions,
	resolved: ResolvedProjectContext
): WorkspacePolicy | undefined {
	if (!options.workspace || options.workspace === "none") {
		return undefined;
	}
	let start = options.project
		? path.resolve(options.project)
		: path.dirname(resolved.tsconfigPath);
	if (options.workspaceFromProjectRoot) {
		start = resolved.project.rootDir;
	} else if (options.workspaceStart) {
		start = path.resolve(options.workspaceStart);
	}
	return {
		mode: options.workspace,
		start,
		errors: options.workspaceProjectErrors ?? "skip",
	};
}

/** Project selection, graph modes and workspace policy have one setup owner. */
export async function setupProjectContext(
	options: ProjectContextOptions,
	dependencies: Partial<ProjectContextDependencies> = {}
): Promise<ProjectContext | null> {
	const loader = createProjectLoader(dependencies);
	const resolved = resolveProjectContext(options, loader);
	if (!resolved) {
		return null;
	}
	const request = createSetupRequest(loader, options, dependencies);
	const { baseGraphs: _, ...assembled } = await assembleProjectContext(
		{
			tsconfigPath: resolved.tsconfigPath,
			projectConfigsFrom: options.projectConfigsFrom,
			project: resolved.project,
			graph: options.graph ?? "none",
			mergeGraph: true,
			mergeWorkspaceGraphs: options.mergeWorkspaceGraphs,
			workspace: commandWorkspacePolicy(options, resolved),
		},
		request
	);
	return {
		...resolved,
		...assembled,
		projectForGraph: request.projectForGraph,
	};
}

/** Config-set reporting deliberately does not require loading the selected config. */
export async function buildProjectGraphContext(
	options: ProjectGraphContextOptions,
	dependencies: Partial<ProjectContextDependencies> = {}
): Promise<ProjectGraphContext> {
	const request = createSetupRequest(
		createProjectLoader(dependencies),
		options,
		dependencies
	);
	const { graphs, workspaceRoot } = await assembleProjectGraphContext(
		options,
		request
	);
	return { graphs, workspaceRoot };
}

async function assembleProjectGraphContext(
	options: ProjectGraphContextOptions,
	request: SetupRequest
): Promise<ProjectGraphSelection> {
	const context = await assembleProjectContext(
		{
			tsconfigPath: options.tsconfigPath,
			graph: "project-configs",
			mergeGraph: false,
			workspace:
				options.workspaceStart === undefined
					? undefined
					: {
							mode: "project-configs",
							start: options.workspaceStart,
							errors: "skip",
						},
		},
		request
	);
	return {
		graphs: context.graphs,
		baseGraphs: context.baseGraphs,
		workspaceStart: options.workspaceStart,
		workspace:
			options.workspaceStart === undefined
				? undefined
				: (context.workspace ?? null),
		workspaceRoot:
			context.workspace && context.workspace.packages.length > 0
				? context.workspace.root
				: null,
	};
}
