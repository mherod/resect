/**
 * Analysis, discovery and dependency adapters for register-analysis.ts.
 * The worker imports these functions without starting a server.
 */

import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AnalyzeFileOptions,
	analysisReportToJson,
	analyzeWithContext,
} from "../commands/analyze.ts";
import { analyzeAudit, auditReportToJson } from "../commands/audit.ts";
import { analyzeBarrels, barrelReportToJson } from "../commands/barrel.ts";
import { executeDeps } from "../commands/deps.ts";
import {
	type DiscoverOptions,
	discoverProjectReport,
} from "../commands/discover.ts";
import {
	type FindOptions,
	findInProject,
	findReportToJson,
} from "../commands/find.ts";
import type { SimilarOptions } from "../commands/similar.ts";
import { findUnusedExports } from "../commands/unused.ts";
import { resolveFileGraphContext } from "../core/project-context.ts";
import { analyzeSimilarity } from "../core/similarity.ts";
import { discoverWorkspace } from "../core/workspace.ts";
import {
	type ReadOnlyWorkerJob,
	runIsolatedReadOnlyTool,
	shouldIsolateReadOnlyTool,
} from "./isolated-read-only.ts";
import {
	errorText,
	jsonText,
	tsconfigNotFound,
	WORKTREE_BLOCKED_MESSAGE,
	withErrorHandling,
} from "./shared.ts";

export async function findTool(
	query: string,
	project: string,
	type: "file" | "export" | "all" = "all",
	options: Pick<FindOptions, "workspace" | "onlyRelatedTo"> = {}
): Promise<CallToolResult> {
	const job: ReadOnlyWorkerJob = {
		kind: "find",
		args: [query, project, type, options],
	};
	if (await shouldIsolateReadOnlyTool(job)) {
		return runIsolatedReadOnlyTool(job);
	}
	return withErrorHandling(async () =>
		jsonText(
			findReportToJson(
				query,
				await findInProject({ query, project, type, ...options })
			)
		)
	);
}

export async function analyzeTool(
	file: string,
	options: AnalyzeFileOptions & { project?: string } = {}
): Promise<CallToolResult> {
	const job: ReadOnlyWorkerJob = { kind: "analyze", args: [file, options] };
	if (await shouldIsolateReadOnlyTool(job)) {
		return runIsolatedReadOnlyTool(job);
	}
	const absolutePath = path.resolve(file);
	const context = resolveFileGraphContext({
		project: options.project,
		searchPath: path.dirname(absolutePath),
		targetFile: absolutePath,
		workspace: options.workspace,
		retainProgram: false,
	});
	if (!context) {
		return tsconfigNotFound(absolutePath);
	}
	const { project: projectConfig } = context;
	const result = await analyzeWithContext(
		absolutePath,
		projectConfig,
		await context.buildGraphs(),
		{
			entrypointGlobs: options.entrypointGlobs,
			workspace: options.workspace,
			onlyRelatedTo: options.onlyRelatedTo,
		}
	);
	return jsonText(analysisReportToJson(result, projectConfig.rootDir));
}

export async function discoverTool(
	directory: string,
	options: Pick<DiscoverOptions, "workspace" | "onlyRelatedTo"> = {}
): Promise<CallToolResult> {
	return jsonText(await discoverProjectReport({ directory, ...options }));
}

export async function workspaceTool(
	directory: string
): Promise<CallToolResult> {
	const absoluteDir = path.resolve(directory);
	const ws = await discoverWorkspace(absoluteDir);
	if (!ws) {
		return errorText(`No workspace found in ${absoluteDir}`);
	}
	return jsonText(ws);
}

export async function depsTool(
	directory: string,
	options: {
		fix?: boolean;
		dryRun?: boolean;
		force?: boolean;
		strict?: boolean;
	}
): Promise<CallToolResult> {
	const absoluteDir = path.resolve(directory);
	const workspace = await discoverWorkspace(absoluteDir);
	if (!workspace) {
		return errorText(`No workspace found in ${absoluteDir}`);
	}
	const dryRun = options.dryRun ?? true;
	const force = options.force ?? false;

	// `executeDeps` owns the guard and reports `worktreeBlocked` rather than
	// exiting (#228), so this wrapper no longer needs its own gate — nor the
	// force-coercion that used to be required to stop the data layer from
	// calling `process.exit` inside the server. Passing `force` straight through
	// means an unforced dirty worktree is now genuinely refused instead of being
	// silently forced past.
	const result = await executeDeps({
		directory: absoluteDir,
		fix: options.fix,
		dryRun,
		force,
		strict: options.strict,
	});
	if (result.worktreeBlocked) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const response = jsonText({
		...result,
		worktreeDirty: result.worktreeDirty ?? false,
	});
	if (options.strict && !result.success) {
		response.isError = true;
	}
	return response;
}

export async function auditTool(
	directory: string,
	options: {
		project?: string;
		fanOutThreshold?: number;
		fanInThreshold?: number;
		exportThreshold?: number;
		includeIgnored?: boolean;
		workspace?: boolean;
	}
): Promise<CallToolResult> {
	const job: ReadOnlyWorkerJob = { kind: "audit", args: [directory, options] };
	if (await shouldIsolateReadOnlyTool(job)) {
		return runIsolatedReadOnlyTool(job);
	}
	const absoluteDir = path.resolve(directory);
	const analysis = await analyzeAudit({
		directory: absoluteDir,
		project: options.project,
		workspace: options.workspace,
		fanOutThreshold: options.fanOutThreshold,
		fanInThreshold: options.fanInThreshold,
		exportThreshold: options.exportThreshold,
		includeIgnored: options.includeIgnored,
		json: true,
	});
	if (!analysis) {
		return tsconfigNotFound(absoluteDir);
	}
	const { report, thresholds } = analysis;
	return jsonText({
		...auditReportToJson(report, absoluteDir),
		thresholds,
		coverageIncomplete: report.skippedFiles.length > 0,
	});
}

export async function barrelTool(
	directory: string,
	options: {
		project?: string;
		workspace?: boolean;
		includeIgnored?: boolean;
	}
): Promise<CallToolResult> {
	const { report, baseDir } = await analyzeBarrels({
		directory,
		project: options.project,
		workspace: options.workspace,
		includeIgnored: options.includeIgnored,
	});
	return jsonText(barrelReportToJson(report, baseDir));
}

export async function unusedTool(
	directory: string,
	options: {
		project?: string;
		ignore?: string;
		entrypointGlobs?: string | string[];
		workspace?: boolean;
		includeIgnored?: boolean;
	}
): Promise<CallToolResult> {
	const job: ReadOnlyWorkerJob = { kind: "unused", args: [directory, options] };
	if (await shouldIsolateReadOnlyTool(job)) {
		return runIsolatedReadOnlyTool(job);
	}
	const absoluteDir = path.resolve(directory);
	const report = await findUnusedExports(directory, {
		project: options.project,
		ignore: options.ignore,
		entrypointGlobs: options.entrypointGlobs,
		workspace: options.workspace,
		includeIgnored: options.includeIgnored,
	});
	const selfContainedOrphans = report.orphanFiles.filter(
		(o) => o.selfContained
	);
	const falsePositiveHint =
		selfContainedOrphans.length > 0 && !options.entrypointGlobs
			? `${selfContainedOrphans.length} orphan file(s) import nothing from the project — likely convention entrypoints dispatched by filename. Use entrypoint-globs to exclude them.`
			: null;
	return jsonText({
		schemaVersion: report.schemaVersion,
		totalExports: report.totalExports,
		totalFiles: report.totalFiles,
		unusedCount: report.unused.length,
		orphanFileCount: report.orphanFiles.length,
		deadCount: report.deadCount,
		internalOnlyCount: report.internalOnlyCount,
		scannedConfigs: report.scannedConfigs.map((c) =>
			path.relative(absoluteDir, c)
		),
		scannedFileCount: report.scannedFileCount,
		skippedFileCount: report.skippedFileCount,
		skippedFiles: report.skippedFiles.map((file) =>
			path.relative(absoluteDir, file)
		),
		coverageIncomplete: report.coverageIncomplete,
		warnings: report.warnings,
		excludedGeneratedFileCount: report.excludedGeneratedFileCount,
		excludedGeneratedFiles: report.excludedGeneratedFiles.map((file) =>
			path.relative(absoluteDir, file)
		),
		excludedEntrypointFileCount: report.excludedEntrypointFileCount,
		excludedEntrypointFiles: report.excludedEntrypointFiles.map((file) =>
			path.relative(absoluteDir, file)
		),
		publicApiExportCount: report.publicApiExportCount,
		publicApiExports: report.publicApiExports.map((exp) => ({
			name: exp.name,
			file: path.relative(absoluteDir, exp.file),
			line: exp.line,
			isType: exp.isType,
			kind: exp.type,
		})),
		unknownExternalUsageExportCount: report.unknownExternalUsageExportCount,
		unknownExternalUsageExports: report.unknownExternalUsageExports.map(
			(exp) => ({
				name: exp.name,
				file: path.relative(absoluteDir, exp.file),
				line: exp.line,
				isType: exp.isType,
				kind: exp.type,
			})
		),
		orphanFiles: report.orphanFiles.map((orphan) => ({
			file: path.relative(absoluteDir, orphan.file),
			exportNames: orphan.exportNames,
			externalImporterCount: orphan.externalImporterCount,
			noExternalUsage: orphan.noExternalUsage,
			selfContained: orphan.selfContained,
		})),
		unused: report.unused.map((u) => ({
			name: u.name,
			file: path.relative(absoluteDir, u.file),
			line: u.line,
			isType: u.isType,
			kind: u.type,
			internalUsage: u.internalUsage,
			internalRefCount: u.internalRefCount,
		})),
		transitivelyDeadCount: report.transitivelyDeadCount,
		transitivelyDeadExports: report.transitivelyDeadExports.map((exp) => ({
			name: exp.name,
			file: path.relative(absoluteDir, exp.file),
			line: exp.line,
			isType: exp.isType,
			kind: exp.type,
			deadImporters: exp.deadImporters.map((file) =>
				path.relative(absoluteDir, file)
			),
			chain: exp.chain.map((file) => path.relative(absoluteDir, file)),
		})),
		...(falsePositiveHint === null ? undefined : { falsePositiveHint }),
	});
}

export async function similarTool(
	directory: string,
	options: Omit<SimilarOptions, "directory" | "json" | "format">
): Promise<CallToolResult> {
	const job: ReadOnlyWorkerJob = {
		kind: "similar",
		args: [directory, options],
	};
	if (await shouldIsolateReadOnlyTool(job)) {
		return runIsolatedReadOnlyTool(job);
	}
	const absoluteDir = path.resolve(directory);
	const rawReport = await analyzeSimilarity({
		directory: absoluteDir,
		threshold: options.threshold ?? 0.8,
		project: options.project,
		workspace: options.workspace,
		onlyRelatedTo: options.onlyRelatedTo,
		skipDirectives: options.skipDirectives,
		skipWrappers: options.skipWrappers,
		nameThreshold: options.nameThreshold,
		sameNameOnly: options.sameNameOnly,
		skipSameFile: options.skipSameFile,
		minLines: options.minLines,
		kinds: options.kinds,
		includeIgnored: options.includeIgnored,
	});
	// Mirrors similarCommand's post-hoc bucket filter (CLI: similar.ts:60-65).
	const report = options.bucket
		? {
				...rawReport,
				groups: rawReport.groups.filter((g) => g.bucket === options.bucket),
			}
		: rawReport;
	const maxGroups = options.maxGroups ?? 10;
	const groups =
		maxGroups > 0 ? report.groups.slice(0, maxGroups) : report.groups;
	const response = jsonText({
		totalDeclarations: report.totalFunctions,
		totalFiles: report.totalFiles,
		totalGroups: report.groups.length,
		shown: groups.length,
		warnings: report.warnings ?? [],
		groups: groups.map((g) => ({
			bucket: g.bucket,
			score: g.score,
			members: g.functions.map((fn) => ({
				name: fn.name,
				kind: fn.kind,
				file: path.relative(absoluteDir, fn.file),
				line: fn.line,
			})),
		})),
	});
	if (options.strict && report.groups.length > 0) {
		response.isError = true;
	}
	return response;
}
