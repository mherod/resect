/** Hygiene adapters for register-hygiene.ts. Writes require explicit opt-in. */

import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	applyMockCleanup,
	buildMockCleanupReportWithContext,
	runWorkspaceMockCleanup,
} from "../commands/mock-cleanup.ts";
import { buildNamingReport } from "../commands/naming.ts";
import type { PreferStrategy } from "../commands/option-domains.ts";
import { buildOrganiseReport } from "../commands/organise.ts";
import {
	applyRelocations,
	buildTestRelocationReportWithContext,
} from "../commands/test-relocation.ts";
import { applyTidyFixes, previewTidyFixes } from "../commands/tidy.ts";
import { buildTidyReportWithContext } from "../commands/tidy-report.ts";
import { checkRollbackSafeWorktree } from "../core/git.ts";
import { resolveProjectGraphContext } from "../core/project-context.ts";
import { serializeStructuredEdits } from "../core/text-changes.ts";
import type { FilenameCasing, NamingOptions } from "../types/naming.ts";
import type { TidyFixCategory, TidyReport } from "../types/tidy.ts";
import {
	checkWorktree,
	errorText,
	jsonText,
	tsconfigNotFound,
	WORKTREE_BLOCKED_MESSAGE,
} from "./shared.ts";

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
	const context = resolveProjectGraphContext({
		project: options.project,
		searchPath: absoluteDir,
		workspace: options.workspace,
	});
	if (!context) {
		return tsconfigNotFound(absoluteDir);
	}
	const project = context.loadProject(absoluteDir);
	const dryRun = options.fix === false || (options.dryRun ?? true);
	const wt = await checkWorktree(project.rootDir, options.force ?? false);
	if (wt.blocked && !dryRun) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const report = await buildTidyReportWithContext(
		{
			directory: absoluteDir,
			project: options.project,
			experimental: options.experimental,
			scope: options.scope,
			workspace: options.workspace,
			fanOutThreshold: options.fanOutThreshold,
			fanInThreshold: options.fanInThreshold,
			exportThreshold: options.exportThreshold,
		},
		await context.buildGraphs()
	);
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
		const { applyNamingFix, applyNamingFixWithContext } = await import(
			"../commands/naming.ts"
		);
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
		const context = resolveProjectGraphContext({
			project: options.project,
			searchPath: absoluteDir,
			workspace: options.workspace,
		});
		if (!context) {
			return tsconfigNotFound(absoluteDir);
		}
		const project = context.loadProject(absoluteDir);
		const wt = await checkWorktree(project.rootDir, options.force ?? false);
		if (wt.blocked) {
			return errorText(WORKTREE_BLOCKED_MESSAGE);
		}
		const result = await applyNamingFixWithContext(
			{
				...reportOptions,
				directory: absoluteDir,
				fix: true,
				force: options.force,
				dryRun: false,
			},
			{ ...(await context.buildGraphs()), project }
		);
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
		workspace?: boolean;
	}
): Promise<CallToolResult> {
	const absoluteDir = path.resolve(directory);
	const report = await buildOrganiseReport({
		directory: absoluteDir,
		project: options.project,
		ignore: options.ignore,
		workspace: options.workspace,
	});
	const result = jsonText(report);
	return report.coverage && report.coverage.outcome !== "success"
		? { ...result, isError: true }
		: result;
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
	const context = resolveProjectGraphContext({
		project: options.project,
		searchPath: absoluteDir,
		workspace: options.workspace,
	});
	if (!context) {
		return tsconfigNotFound(absoluteDir);
	}
	const project = context.loadProject(absoluteDir);
	const dryRun = options.fix === false || (options.dryRun ?? true);
	const guard = await checkRollbackSafeWorktree(project.rootDir, {
		dryRun,
		force: options.force ?? false,
	});
	if (guard.blocked && !dryRun) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const report = buildTestRelocationReportWithContext(
		{
			directory: absoluteDir,
			project: options.project,
			workspace: options.workspace,
			conventionThreshold: options.conventionThreshold,
		},
		await context.buildGraphs()
	);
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
		workspace?: boolean;
		fix?: boolean;
		dryRun?: boolean;
		force?: boolean;
		verify?: boolean;
	}
): Promise<CallToolResult> {
	if (options.workspace) {
		const dryRun = options.fix === false || options.dryRun !== false;
		const result = await runWorkspaceMockCleanup({
			...options,
			directory,
			dryRun,
			fix: !dryRun,
		});
		const force = options.force ?? false;
		const response = jsonText(
			dryRun ? { dryRun, force, report: result.report } : { force, ...result }
		);
		return result.success ? response : { ...response, isError: true };
	}
	const absoluteDir = path.resolve(directory);
	const context = resolveProjectGraphContext({
		project: options.project,
		searchPath: absoluteDir,
	});
	if (!context) {
		return tsconfigNotFound(absoluteDir);
	}
	const project = context.loadProject(absoluteDir);
	const dryRun = options.fix === false || (options.dryRun ?? true);
	const guard = await checkRollbackSafeWorktree(project.rootDir, {
		dryRun,
		force: options.force ?? false,
	});
	if (guard.blocked && !dryRun) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}

	const report = buildMockCleanupReportWithContext(
		{ directory: absoluteDir, project: options.project },
		await context.buildGraphs()
	);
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
