import path from "node:path";
import { logger } from "../cli-logger.ts";
import { findAllReferences, mergeDependencyGraphs } from "../core/graph.ts";
import type { ProjectGraphContext } from "../core/project-context.ts";
import { normalizePath } from "../core/resolver.ts";
import { requireProjectGraphContext } from "./command-context.ts";
import type { DescriptorInputOptions } from "./command-descriptor.ts";
import type { AFFECTED_OPTION_DESCRIPTORS } from "./query-descriptors.ts";

export interface AffectedOptions
	extends DescriptorInputOptions<typeof AFFECTED_OPTION_DESCRIPTORS> {
	files: string[];
}

/**
 * Find all files affected by changes to a set of files.
 * Recursively walks the dependency graph to trace the transitive blast radius of the changed files.
 */
export async function affected(options: AffectedOptions): Promise<string[]> {
	const { files, project: projectArg, workspace: workspaceArg } = options;

	if (files.length === 0) {
		return [];
	}

	const absoluteFiles = files.map((f) => path.resolve(f));
	const firstFile = absoluteFiles[0];
	if (!firstFile) {
		return [];
	}
	const firstFileDir = path.dirname(firstFile);

	const context = requireProjectGraphContext(
		{ searchPath: firstFileDir, project: projectArg, workspace: workspaceArg },
		files[0]
	);
	return affectedWithContext(options, await context.buildGraphs());
}

/** Internal composition seam for an already prepared usage graph set. */
export function affectedWithContext(
	options: AffectedOptions,
	{ graphs }: ProjectGraphContext
): string[] {
	if (options.files.length === 0) {
		return [];
	}
	const firstGraph = graphs[0]?.graph;
	if (!firstGraph) {
		throw new Error("Could not build dependency graph");
	}
	const graph =
		graphs.length > 1
			? mergeDependencyGraphs(graphs.map(({ graph: item }) => item))
			: firstGraph;
	const absoluteFiles = options.files.map((file) => path.resolve(file));

	const affectedSet = new Set<string>();
	const queue: string[] = [];

	for (const file of absoluteFiles) {
		const normalized = normalizePath(file);
		// Note: The changed files themselves are affected.
		affectedSet.add(normalized);
		queue.push(normalized);
	}

	while (queue.length > 0) {
		const current = queue.shift();
		if (!current) {
			continue;
		}
		const references = findAllReferences(current, graph);
		for (const ref of references) {
			const normalizedRef = normalizePath(ref.sourceFile);
			if (!affectedSet.has(normalizedRef)) {
				affectedSet.add(normalizedRef);
				queue.push(normalizedRef);
			}
		}
	}

	// Format all paths relative to the current working directory.
	// Sort for deterministic output.
	return [...affectedSet].map((f) => path.relative(process.cwd(), f)).sort();
}

export async function affectedCommand(options: AffectedOptions): Promise<void> {
	try {
		const result = await affected(options);
		if (options.json) {
			logger.info(JSON.stringify(result, null, 2));
		} else {
			for (const file of result) {
				logger.info(file);
			}
		}
	} catch (error) {
		logger.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
}
