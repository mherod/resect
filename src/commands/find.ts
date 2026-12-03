import path from "node:path";
import { logger } from "../cli-logger.ts";
import { mapConcurrent } from "../core/concurrency.ts";
import {
	createExportIndexLookup,
	prepareExportIndexLookup,
} from "../core/export-index.ts";
import { projectWorkspaceSearchDirectory } from "../core/project-context.ts";
import { matchesRelatedPath } from "../core/similarity.ts";
import {
	discoverProject,
	discoverProjectInput,
} from "../core/tsconfig-discovery.ts";
import {
	discoverWorkspace,
	filterToWorkspaceBoundary,
} from "../core/workspace.ts";
import type { ExportInfo } from "../types/analysis.ts";
import type { RegistryOptions } from "./command-descriptor.ts";
import type { FIND_OPTION_DESCRIPTORS } from "./query-descriptors.ts";

export interface FindOptions
	extends RegistryOptions<typeof FIND_OPTION_DESCRIPTORS> {
	query: string;
}

export interface FindResult {
	files: FileMatch[];
	exports: ExportMatch[];
}

export interface FileMatch {
	path: string;
	relativePath: string;
	filename: string;
}

export interface ExportMatch {
	file: string;
	relativePath: string;
	export: ExportInfo;
}

/**
 * Serialize a search result to the stable JSON report shape (#141).
 *
 * Shared by the CLI `--json` branch and the MCP `find` tool so both surfaces
 * emit one model rather than maintaining separate payloads.
 */
export function findReportToJson(
	query: string,
	result: FindResult
): {
	query: string;
	files: string[];
	exports: Array<{
		name: string;
		file: string;
		line: number;
		isType: boolean;
		kind: ExportInfo["type"];
		from?: string;
	}>;
} {
	return {
		query,
		files: result.files.map((file) => file.relativePath),
		exports: result.exports.map((match) => ({
			name: match.export.name,
			file: match.relativePath,
			line: match.export.line,
			isType: match.export.isType,
			kind: match.export.type,
			...(match.export.from === undefined ? {} : { from: match.export.from }),
		})),
	};
}

export interface FindProjectScope {
	baseDir: string;
	fileOwnership: Map<string, unknown>;
}

/** Resolve the same directory, named-config, or workspace scope on every surface. */
export async function resolveFindScope(
	project: string,
	workspace = false
): Promise<FindProjectScope> {
	if (!workspace) {
		const scope = discoverProjectInput(project);
		if (scope.kind === "missing-config") {
			throw new Error(`tsconfig not found: ${scope.path}`);
		}
		if (scope.kind === "invalid-config") {
			throw new Error(`Invalid tsconfig: ${scope.path}: ${scope.reason}`);
		}
		if (scope.discovery.configs.length === 0) {
			throw new Error(`No tsconfig.json files found in ${scope.path}`);
		}
		return {
			baseDir: scope.kind === "config" ? path.dirname(scope.path) : scope.path,
			fileOwnership: scope.discovery.fileOwnership,
		};
	}
	const baseDir = projectWorkspaceSearchDirectory(project, process.cwd());
	const ws = await discoverWorkspace(baseDir);
	if (!ws || ws.packages.length === 0) {
		throw new Error("No workspace packages found.");
	}
	if (filterToWorkspaceBoundary([baseDir], ws.root).length === 0) {
		throw new Error(`Project path is outside workspace root: ${ws.root}`);
	}
	const discoveries = await mapConcurrent(
		ws.packages,
		async (pkg) => discoverProject(pkg.path),
		{ onError: () => ({ fileOwnership: new Map() }) }
	);
	const fileOwnership = new Map<string, unknown>();
	for (const discovery of discoveries) {
		for (const [file, owner] of discovery.fileOwnership) {
			if (filterToWorkspaceBoundary([file], ws.root).length > 0) {
				fileOwnership.set(file, owner);
			}
		}
	}
	return { baseDir, fileOwnership };
}

/** Data-returning CLI/MCP/library search with shared scope and filters. */
export async function findInProject(options: FindOptions): Promise<FindResult> {
	const scope = await resolveFindScope(options.project, options.workspace);
	const { onlyRelatedTo } = options;
	const files = onlyRelatedTo
		? new Map(
				[...scope.fileOwnership].filter(([file]) =>
					matchesRelatedPath(file, onlyRelatedTo)
				)
			)
		: scope.fileOwnership;
	return searchAsync(
		options.query,
		files,
		scope.baseDir,
		options.type ?? "all"
	);
}

export async function findCommand(options: FindOptions): Promise<void> {
	const baseDir = projectWorkspaceSearchDirectory(
		options.project,
		process.cwd()
	);
	if (!options.json) {
		logger.info(
			`\n🔍 Searching for "${options.query}" ${options.workspace ? "across workspace packages in" : "in"} ${baseDir}\n`
		);
	}
	let result: FindResult;
	try {
		result = await findInProject(options);
	} catch (error) {
		logger.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
	if (options.json) {
		logger.json(findReportToJson(options.query, result));
		return;
	}
	printResults(result, baseDir, options.verbose);
}

const SOURCE_EXTENSION = /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;

/** Async CLI/MCP/library path; the synchronous search API remains available. */
export async function searchAsync(
	query: string,
	fileOwnership: Map<string, unknown>,
	baseDir: string,
	type: "file" | "export" | "all"
): Promise<FindResult> {
	const lookup =
		type === "file"
			? undefined
			: await prepareExportIndexLookup(
					[...fileOwnership.keys()].filter((file) =>
						SOURCE_EXTENSION.test(file)
					)
				);
	return search(query, fileOwnership, baseDir, type, lookup);
}

export function search(
	query: string,
	fileOwnership: Map<string, unknown>,
	baseDir: string,
	type: "file" | "export" | "all",
	lookup?: (file: string) => ExportInfo[]
): FindResult {
	const files: FileMatch[] = [];
	const exports: ExportMatch[] = [];
	const queryLower = query.toLowerCase();
	const allFiles = Array.from(fileOwnership.keys());

	// Search files by name
	if (type === "file" || type === "all") {
		for (const filePath of allFiles) {
			const filename = path.basename(filePath);
			const filenameWithoutExt = filename.replace(/\.[^.]+$/, "");

			if (
				filename.toLowerCase().includes(queryLower) ||
				filenameWithoutExt.toLowerCase() === queryLower
			) {
				files.push({
					path: filePath,
					relativePath: path.relative(baseDir, filePath),
					filename,
				});
			}
		}
	}

	// Search exports by name
	if (type === "export" || type === "all") {
		const getExports = lookup ?? createExportIndexLookup(allFiles);
		for (const filePath of allFiles) {
			// Only scan TypeScript/JavaScript files
			if (!SOURCE_EXTENSION.test(filePath)) {
				continue;
			}

			try {
				const fileExports = getExports(filePath);

				for (const exp of fileExports) {
					if (exp.name.toLowerCase().includes(queryLower)) {
						exports.push({
							file: filePath,
							relativePath: path.relative(baseDir, filePath),
							export: exp,
						});
					}
				}
			} catch {
				// Skip files that can't be parsed
			}
		}
	}

	// Sort results: exact matches first, then alphabetically
	files.sort((a, b) => {
		const aExact =
			a.filename.toLowerCase().replace(/\.[^.]+$/, "") === queryLower;
		const bExact =
			b.filename.toLowerCase().replace(/\.[^.]+$/, "") === queryLower;
		if (aExact && !bExact) {
			return -1;
		}
		if (!aExact && bExact) {
			return 1;
		}
		return a.relativePath.localeCompare(b.relativePath);
	});

	exports.sort((a, b) => {
		const aExact = a.export.name.toLowerCase() === queryLower;
		const bExact = b.export.name.toLowerCase() === queryLower;
		if (aExact && !bExact) {
			return -1;
		}
		if (!aExact && bExact) {
			return 1;
		}
		return a.export.name.localeCompare(b.export.name);
	});

	return { files, exports };
}

function printResults(
	result: FindResult,
	baseDir: string,
	verbose?: boolean
): void {
	const { files, exports } = result;
	const totalResults = files.length + exports.length;

	if (totalResults === 0) {
		logger.info("No matches found.\n");
		return;
	}

	// Files
	if (files.length > 0) {
		logger.info(`📁 Files (${files.length}):`);
		for (const file of files) {
			logger.info(`   ${file.relativePath}`);
		}
		logger.empty();
	}

	// Exports
	if (exports.length > 0) {
		logger.info(`📤 Exports (${exports.length}):`);

		// Group by file for cleaner output
		const byFile = new Map<string, ExportMatch[]>();
		for (const exp of exports) {
			const existing = byFile.get(exp.relativePath) ?? [];
			existing.push(exp);
			byFile.set(exp.relativePath, existing);
		}

		for (const [relativePath, fileExports] of byFile) {
			logger.info(`   ${relativePath}`);
			for (const exp of fileExports) {
				const typeMarker = exp.export.isType ? " (type)" : "";
				const defaultMarker = exp.export.type === "default" ? " [default]" : "";
				logger.info(
					`      • ${exp.export.name}${typeMarker}${defaultMarker} (line ${exp.export.line})`
				);
			}
		}
		logger.empty();
	}

	logger.info(`Found ${totalResults} result(s).\n`);

	const firstFile = files[0];
	if (verbose && firstFile) {
		logger.info("💡 To analyze a file, run:");
		logger.info(`   bun src/cli.ts analyze ${firstFile.path} -p ${baseDir}\n`);
	}
}
