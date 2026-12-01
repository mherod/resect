import path from "node:path";
import { mapConcurrent } from "../core/concurrency.ts";
import { buildDependencyGraph, mergeDependencyGraphs } from "../core/graph.ts";
import type { MutationPipelineDependencies } from "../core/mutation-pipeline.ts";
import { isWithinPath } from "../core/path-utils.ts";
import { normalizePath } from "../core/resolver.ts";
import { runWithWorkspaceTypecheckGuard } from "../core/verify.ts";
import type { WorkspaceInfo } from "../core/workspace.ts";
import type { ProjectConfig } from "../types.ts";
import { setupCommandContext } from "./command-context.ts";

export async function setupMoveContext(
	source: string,
	project: string | undefined,
	workspaceMode: boolean | undefined,
	setup = setupCommandContext
) {
	return setup({
		project,
		searchPath: path.dirname(source),
		targetFile: source,
		workspace: workspaceMode ? "projects" : "discover",
		workspaceFromProjectRoot: true,
		workspaceProjectErrors: "throw",
	});
}

export async function buildMoveGraph(
	project: ProjectConfig,
	extraProjects: readonly ProjectConfig[],
	buildGraph = buildDependencyGraph
) {
	const baseGraph = await buildGraph(project, { retainProgram: false });
	if (extraProjects.length === 0) {
		return baseGraph;
	}
	const graphs = await mapConcurrent([...extraProjects], async (extra) =>
		buildGraph(extra, { retainProgram: false })
	);
	return mergeDependencyGraphs([baseGraph, ...graphs]);
}

export function moveWorkspaceBoundaryError(
	source: string,
	target: string,
	workspace: WorkspaceInfo | undefined
): string | undefined {
	if (!workspace) {
		return undefined;
	}
	if (!isWithinPath(workspace.root, source)) {
		return `Source file is outside workspace root: ${workspace.root}`;
	}
	if (!isWithinPath(workspace.root, target)) {
		return `Target path is outside workspace root: ${workspace.root}`;
	}
	return undefined;
}

export function moveVerificationDependencies(
	extraProjects: readonly ProjectConfig[]
): Partial<MutationPipelineDependencies> {
	if (extraProjects.length === 0) {
		return {};
	}
	return {
		runWithTypecheckGuard: async (project, apply, options) =>
			runWithWorkspaceTypecheckGuard(
				[project, ...extraProjects],
				apply,
				options
			),
	};
}

/** Rewrite each file using its owning config, including newly moved files. */
export function createMoveProjectLookup(
	project: ProjectConfig,
	extraProjects: readonly ProjectConfig[]
): (file: string) => ProjectConfig {
	if (extraProjects.length === 0) {
		return () => project;
	}
	const scopes = [project, ...extraProjects]
		.map((config) => ({ config, root: path.dirname(config.tsconfigPath) }))
		.sort((left, right) => right.root.length - left.root.length);
	const owners = new Map<string, ProjectConfig>();
	for (const { config } of scopes) {
		for (const file of config.files) {
			const key = normalizePath(file);
			if (!owners.has(key)) {
				owners.set(key, config);
			}
		}
	}
	return (file) =>
		owners.get(normalizePath(file)) ??
		scopes.find(({ root }) => isWithinPath(root, file))?.config ??
		project;
}
