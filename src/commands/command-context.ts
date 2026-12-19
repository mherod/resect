import path from "node:path";
import { logger } from "../cli-logger.ts";
import {
	type ProjectContext,
	type ProjectContextOptions,
	type ProjectGraphContext,
	prepareWorkspaceReport,
	type ResolvedProjectGraphContext,
	type ResolveProjectGraphContextOptions,
	resolveProjectGraphContext,
	setupProjectContext,
	type WorkspaceReportContext,
} from "../core/project-context.ts";
import type { WorkspaceCoverage } from "../types/workspace-coverage.ts";
import type { ProjectConfig } from "../types.ts";
import type { ExtensionPolicy } from "./option-domains.ts";

export type {
	ProjectContext as CommandContext,
	ProjectContextOptions as SetupCommandContextOptions,
	ProjectGraphMode as CommandGraphMode,
	ProjectWorkspaceMode as CommandWorkspaceMode,
	WorkspaceProjectErrorMode,
} from "../core/project-context.ts";

/** Compatibility adapter; command-owned rendering and guards stay in callers. */
export const setupCommandContext = async (
	options: ProjectContextOptions
): Promise<ProjectContext | null> => setupProjectContext(options);

/** Reporting commands share the missing-config error, with caller-owned context. */
export function requireProjectGraphContext(
	options: ResolveProjectGraphContextOptions,
	missingPath = options.searchPath
): ResolvedProjectGraphContext {
	const context = resolveProjectGraphContext(options);
	if (!context) {
		throw new Error(`Could not find tsconfig.json for ${missingPath}`);
	}
	return context;
}

/** Create compatible report entrypoints with one setup path and explicit scope. */
export function createProjectReportBuilder<
	Options extends { directory: string; project?: string },
	Report,
>(
	buildReport: (
		options: Options,
		context: ProjectGraphContext
	) => Report | Promise<Report>,
	workspace?: (options: Options) => boolean | undefined
): (options: Options) => Promise<Report> {
	return async (options) => {
		const directory = path.resolve(options.directory);
		const context = requireProjectGraphContext({
			project: options.project,
			searchPath: directory,
			workspace: workspace?.(options),
		});
		return buildReport({ ...options, directory }, await context.buildGraphs());
	};
}

/** Hygiene reports have stricter membership and coverage requirements than best-effort expansion. */
export function createWorkspaceReportBuilder<
	Options extends { directory: string; project?: string; workspace?: boolean },
	Report,
>(
	build: (
		options: Options,
		context: ProjectGraphContext | WorkspaceReportContext
	) => Report | Promise<Report>
): (options: Options) => Promise<Report> {
	const local = createProjectReportBuilder(build);
	return async (options) => {
		if (!options.workspace) {
			return local(options);
		}
		const prepared = await prepareWorkspaceReport(options);
		return build(
			{ ...options, directory: prepared.coverage.reportRoot },
			prepared
		);
	};
}

/** CLI only. Keep coverage and diagnostic evidence in the JSON payload for machine consumers. */
export function showWorkspaceCoverage(
	coverage: WorkspaceCoverage | undefined,
	json?: boolean
): void {
	if (!coverage) {
		return;
	}
	if (coverage.outcome !== "success") {
		process.exitCode = 1;
	}
	if (json) {
		return;
	}
	logger.info(
		`Workspace coverage ${coverage.outcome} for ${coverage.reportRoot} (${coverage.fallback ?? coverage.workspaceRoot})`
	);
	for (const entry of [...coverage.packages, ...coverage.configs]) {
		if (entry.status !== "scanned") {
			logger.error(`${entry.status} ${entry.path} — ${entry.reason}`);
		}
	}
	for (const error of coverage.errors) {
		logger.error(error);
	}
}

/**
 * Warn when `--extensions=explicit` will emit specifiers the project's own
 * compiler rejects (#175).
 *
 * `explicit` exists for loaders that need fully-specified ESM paths, but a
 * `.ts` specifier is a hard `tsc` error (TS5097) unless
 * `allowImportingTsExtensions` is set. The move/alias verify gate already
 * catches that afterwards and reports the diagnostics; warning up front turns a
 * post-hoc typecheck failure into an actionable message before any file is
 * written. Reads the parsed compiler options, so an `extends` chain that sets
 * the flag is honoured — unlike a raw tsconfig read.
 */
export function warnIfExplicitExtensionsUnsupported(
	project: ProjectConfig,
	extensions: ExtensionPolicy | undefined
): void {
	if (extensions !== "explicit") {
		return;
	}
	if (project.compilerOptions.allowImportingTsExtensions === true) {
		return;
	}
	logger.warn(
		"Warning: --extensions=explicit emits file extensions in rewritten specifiers, but this project does not set 'allowImportingTsExtensions'."
	);
	logger.warn(
		"         tsc will report TS5097 for those imports. Enable the option, or use --extensions=preserve."
	);
}
