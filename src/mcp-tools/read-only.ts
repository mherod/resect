/**
 * Read-only resect MCP tool implementations.
 *
 * These functions return data and never mutate the worktree by default; the
 * ones that can apply fixes (`deps`, `tidy`, `naming`, `test-relocation`,
 * `mock-cleanup`) default to `dryRun: true` and go through `checkWorktree`
 * before writing. Registrations live in `src/mcp-server.ts`; this module must
 * not import it (#185).
 */

import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AnalyzeFileOptions,
	analysisReportToJson,
	analyze,
} from "../commands/analyze.ts";
import { analyzeAudit, auditReportToJson } from "../commands/audit.ts";
import { analyzeBarrels, barrelReportToJson } from "../commands/barrel.ts";
import { executeDeps } from "../commands/deps.ts";
import {
	type DiscoverOptions,
	discoverProjectReport,
} from "../commands/discover.ts";
import {
	executeExtractComponent,
	previewExtractComponent,
} from "../commands/extract-component.ts";
import {
	type FindOptions,
	findInProject,
	findReportToJson,
} from "../commands/find.ts";
import {
	applyMockCleanup,
	buildMockCleanupReport,
} from "../commands/mock-cleanup.ts";
import { buildNamingReport } from "../commands/naming.ts";
import type { PreferStrategy } from "../commands/option-domains.ts";
import { buildOrganiseReport } from "../commands/organise.ts";
import type { SimilarOptions } from "../commands/similar.ts";
import {
	applyRelocations,
	buildTestRelocationReport,
} from "../commands/test-relocation.ts";
import {
	applyTidyFixes,
	buildTidyReport,
	previewTidyFixes,
} from "../commands/tidy.ts";
import { findUnusedExports } from "../commands/unused.ts";
import { checkRollbackSafeWorktree } from "../core/git.ts";
import { loadProject, resolveTsConfig } from "../core/project.ts";
import { analyzeSimilarity } from "../core/similarity.ts";
import { serializeStructuredEdits } from "../core/text-changes.ts";
import { discoverWorkspace } from "../core/workspace.ts";
import type { FilenameCasing, NamingOptions } from "../types/naming.ts";
import type { TidyFixCategory, TidyReport } from "../types/tidy.ts";
import {
	type ReadOnlyWorkerJob,
	runIsolatedReadOnlyTool,
	shouldIsolateReadOnlyTool,
} from "./isolated-read-only.ts";
import {
	checkWorktree,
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
	const tsconfigPath = resolveTsConfig(
		options.project,
		path.dirname(absolutePath)
	);
	if (!tsconfigPath) {
		return tsconfigNotFound(absolutePath);
	}
	const projectConfig = loadProject(tsconfigPath, absolutePath);
	const result = await analyze(absolutePath, projectConfig, {
		entrypointGlobs: options.entrypointGlobs,
		workspace: options.workspace,
		onlyRelatedTo: options.onlyRelatedTo,
	});
	return jsonText(analysisReportToJson(result, projectConfig.rootDir));
}

export async function extractComponentTool(
	file: string,
	selector: string,
	newFile: string,
	options: {
		project?: string;
		dryRun?: boolean;
		force?: boolean;
		journal?: boolean;
	} = {}
): Promise<CallToolResult> {
	const absolutePath = path.resolve(file);
	// Default to a preview so callers always see the plan before any write.
	const dryRun = options.dryRun ?? true;
	const {
		report,
		classification,
		classificationError,
		generatedModule,
		writes,
	} = previewExtractComponent({
		file: absolutePath,
		selector,
		newFile,
		project: options.project,
	});

	if (dryRun) {
		return jsonText({
			...report,
			dryRun: true,
			classification,
			classificationError,
			generatedModule,
			writes,
		});
	}

	// Mutate: write the new module + rewrite the call site, with the
	// dirty-worktree guard, conflict detection, and tsc verify/rollback.
	const result = await executeExtractComponent({
		file: absolutePath,
		selector,
		newFile,
		project: options.project,
		dryRun: false,
		force: options.force,
		journal: options.journal,
	});
	return jsonText({
		...report,
		dryRun: false,
		classification,
		classificationError,
		result,
	});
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

async function tidyResponse(
	payload: { report: TidyReport; [key: string]: unknown },
	out?: string
): Promise<CallToolResult> {
	if (out) {
		await Bun.write(
			path.resolve(out),
			`${JSON.stringify(payload.report, null, 2)}\n`
		);
	}
	return jsonText(payload);
}

export async function tidyTool(
	directory: string,
	options: {
		project?: string;
		experimental?: boolean;
		scope?: string;
		workspace?: boolean;
		fix?: boolean;
		out?: string;
		dryRun?: boolean;
		force?: boolean;
		journal?: boolean;
		fixCategories?: TidyFixCategory[];
		aliasPrefer?: PreferStrategy;
		maxChanges?: number;
		fanOutThreshold?: number;
		fanInThreshold?: number;
		exportThreshold?: number;
	}
): Promise<CallToolResult> {
	if (!options.experimental) {
		return errorText(
			"`tidy` is experimental in resect 1.x. Set experimental=true to opt in."
		);
	}
	const absoluteDir = path.resolve(directory);
	const tsconfigPath = resolveTsConfig(options.project, absoluteDir);
	if (!tsconfigPath) {
		return tsconfigNotFound(absoluteDir);
	}
	const project = loadProject(tsconfigPath, absoluteDir);
	const dryRun = options.fix === false || (options.dryRun ?? true);
	const wt = await checkWorktree(project.rootDir, options.force ?? false);
	if (wt.blocked && !dryRun) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const report = await buildTidyReport({
		directory: absoluteDir,
		project: options.project,
		experimental: options.experimental,
		scope: options.scope,
		workspace: options.workspace,
		fanOutThreshold: options.fanOutThreshold,
		fanInThreshold: options.fanInThreshold,
		exportThreshold: options.exportThreshold,
	});
	if (options.fix === false) {
		return tidyResponse(
			{
				dryRun: true,
				force: options.force ?? false,
				success: true,
				errors: [],
				edits: [],
				report,
			},
			options.out
		);
	}
	if (dryRun) {
		const result = await previewTidyFixes(
			report,
			{
				directory: absoluteDir,
				project: options.project,
				experimental: options.experimental,
				scope: options.scope,
				workspace: options.workspace,
				fix: true,
				dryRun: true,
				fixCategories: options.fixCategories,
				aliasPrefer: options.aliasPrefer,
				maxChanges: options.maxChanges,
				fanOutThreshold: options.fanOutThreshold,
				fanInThreshold: options.fanInThreshold,
				exportThreshold: options.exportThreshold,
			},
			{ project, reportDirectory: absoluteDir }
		);
		return tidyResponse(
			{
				dryRun,
				force: options.force ?? false,
				success: result.success,
				errors: result.errors,
				edits: serializeStructuredEdits(result.report.edits),
				report: result.report,
			},
			options.out
		);
	}
	const result = await applyTidyFixes(
		report,
		{
			directory: absoluteDir,
			project: options.project,
			experimental: options.experimental,
			scope: options.scope,
			workspace: options.workspace,
			fix: true,
			fixCategories: options.fixCategories,
			aliasPrefer: options.aliasPrefer,
			force: options.force,
			journal: options.journal,
			maxChanges: options.maxChanges,
			fanOutThreshold: options.fanOutThreshold,
			fanInThreshold: options.fanInThreshold,
			exportThreshold: options.exportThreshold,
		},
		{ project, reportDirectory: absoluteDir }
	);
	return tidyResponse(
		{
			dryRun,
			force: options.force ?? false,
			worktreeDirty: wt.dirty,
			rollbackDisabled: result.worktreeDirtyRollbackDisabled,
			success: result.success,
			errors: result.errors,
			edits: serializeStructuredEdits(result.report.edits),
			report: result.report,
		},
		options.out
	);
}

export async function namingTool(
	directory: string,
	options: {
		project?: string;
		workspace?: boolean;
		minSiblings?: number;
		majorityThreshold?: number;
		case?: FilenameCasing;
		includeTests?: boolean;
		fix?: boolean;
		dryRun?: boolean;
		force?: boolean;
		includeIgnored?: boolean;
	}
): Promise<CallToolResult> {
	const reportOptions: NamingOptions = {
		directory,
		project: options.project,
		workspace: options.workspace,
		minSiblings: options.minSiblings,
		majorityThreshold: options.majorityThreshold,
		case: options.case,
		includeTests: options.includeTests,
		includeIgnored: options.includeIgnored,
	};
	if (options.fix) {
		const { applyNamingFix } = await import("../commands/naming.ts");
		if (options.dryRun ?? true) {
			const result = await applyNamingFix({
				...reportOptions,
				fix: true,
				dryRun: true,
			});
			// Keep the published top-level report fields while adding the fix plan.
			return jsonText({ ...result.report, ...result });
		}
		const absoluteDir = path.resolve(directory);
		const tsconfigPath = resolveTsConfig(options.project, absoluteDir);
		if (!tsconfigPath) {
			return tsconfigNotFound(absoluteDir);
		}
		const project = loadProject(tsconfigPath, absoluteDir);
		const wt = await checkWorktree(project.rootDir, options.force ?? false);
		if (wt.blocked) {
			return errorText(WORKTREE_BLOCKED_MESSAGE);
		}
		const result = await applyNamingFix({
			...reportOptions,
			directory: absoluteDir,
			fix: true,
			force: options.force,
			dryRun: false,
		});
		return jsonText(result);
	}
	const report = await buildNamingReport(reportOptions);
	return jsonText(report);
}

export async function organiseTool(
	directory: string,
	options: {
		project?: string;
		ignore?: string;
	}
): Promise<CallToolResult> {
	const absoluteDir = path.resolve(directory);
	const report = await buildOrganiseReport({
		directory: absoluteDir,
		project: options.project,
		ignore: options.ignore,
	});
	return jsonText(report);
}

export async function testRelocationTool(
	directory: string,
	options: {
		project?: string;
		workspace?: boolean;
		fix?: boolean;
		dryRun?: boolean;
		force?: boolean;
		verbose?: boolean;
		conventionThreshold?: number;
	}
): Promise<CallToolResult> {
	const absoluteDir = path.resolve(directory);
	const tsconfigPath = resolveTsConfig(options.project, absoluteDir);
	if (!tsconfigPath) {
		return tsconfigNotFound(absoluteDir);
	}
	const project = loadProject(tsconfigPath, absoluteDir);
	const dryRun = options.fix === false || (options.dryRun ?? true);
	const guard = await checkRollbackSafeWorktree(project.rootDir, {
		dryRun,
		force: options.force ?? false,
	});
	if (guard.blocked && !dryRun) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const report = await buildTestRelocationReport({
		directory: absoluteDir,
		project: options.project,
		workspace: options.workspace,
		conventionThreshold: options.conventionThreshold,
	});
	if (dryRun) {
		return jsonText({ dryRun, force: options.force ?? false, report });
	}
	const result = await applyRelocations(
		report,
		{
			project,
			reportDirectory: absoluteDir,
			dryRun,
			force: options.force,
			verbose: options.verbose,
		},
		guard
	);
	return jsonText({
		force: options.force ?? false,
		worktreeDirty: guard.dirty,
		...result,
	});
}

export async function mockCleanupTool(
	directory: string,
	options: {
		project?: string;
		fix?: boolean;
		dryRun?: boolean;
		force?: boolean;
		verify?: boolean;
	}
): Promise<CallToolResult> {
	const absoluteDir = path.resolve(directory);
	const tsconfigPath = resolveTsConfig(options.project, absoluteDir);
	if (!tsconfigPath) {
		return tsconfigNotFound(absoluteDir);
	}
	const project = loadProject(tsconfigPath, absoluteDir);
	const dryRun = options.fix === false || (options.dryRun ?? true);
	const guard = await checkRollbackSafeWorktree(project.rootDir, {
		dryRun,
		force: options.force ?? false,
	});
	if (guard.blocked && !dryRun) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}

	const report = await buildMockCleanupReport({
		directory: absoluteDir,
		project: options.project,
	});
	if (dryRun) {
		return jsonText({ dryRun, force: options.force ?? false, report });
	}

	const result = await applyMockCleanup(
		report,
		{
			project,
			reportDirectory: absoluteDir,
			dryRun,
			force: options.force,
			verify: options.verify ?? true,
		},
		guard
	);
	return jsonText({
		force: options.force ?? false,
		worktreeDirty: guard.dirty,
		...result,
		modifiedFiles: result.modifiedFiles.map((file) =>
			path.relative(project.rootDir, file)
		),
	});
}
