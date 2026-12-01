import path from "node:path";
import { logger } from "../cli-logger.ts";
import {
	analyzePackageBoundary,
	type PackageBoundaryFinding,
	type PackageBoundaryReport,
} from "../core/package-boundary.ts";
import { loadPackageExportManifest } from "../core/package-export-targets.ts";
import {
	checkPackageRuntime,
	type PackageRuntimeReport,
} from "../core/package-runtime-check.ts";
import type { ProjectConfig } from "../types.ts";
import { setupCommandContext } from "./command-context.ts";
import type { DescriptorInputOptions } from "./command-descriptor.ts";
import { MoveSession } from "./move-session.ts";
import {
	buildMoveGraph,
	moveWorkspaceBoundaryError,
	setupMoveContext,
} from "./move-workspace.ts";
import type { PACKAGE_AUDIT_OPTIONS } from "./package-audit-descriptors.ts";

export interface PackageAuditOptions
	extends DescriptorInputOptions<typeof PACKAGE_AUDIT_OPTIONS> {
	directory: string;
}

export interface PackageAuditFinding extends PackageBoundaryFinding {
	subpath: string;
	conditions: string[];
}

export type PackageAuditMove =
	| { status: "blocked"; errors: string[] }
	| {
			status: "planned";
			boundary: PackageBoundaryReport;
			introduced: PackageAuditFinding[];
			resolved: PackageAuditFinding[];
			warnings: string[];
	  };

export interface PackageAuditReport {
	success: boolean;
	boundary: PackageBoundaryReport;
	move?: PackageAuditMove;
	runtime?: PackageRuntimeReport;
}

export async function auditPackage(
	options: PackageAuditOptions
): Promise<PackageAuditReport> {
	const { directory, project, moveSource, moveTarget } = options;
	if (Boolean(moveSource) !== Boolean(moveTarget)) {
		throw new Error("Supply both move source and move target");
	}
	const manifest = await loadPackageExportManifest(directory);
	const context = project
		? await setupCommandContext({
				project,
				searchPath: manifest.directory,
				workspace: "none",
			})
		: null;
	if (project && !context) {
		throw new Error(`Could not load the project for ${manifest.directory}`);
	}
	const boundary = await analyzePackageBoundary(manifest.directory, {
		manifest,
		project: context?.project,
	});
	const move =
		moveSource && moveTarget
			? await comparePackageMove(
					boundary,
					moveSource,
					moveTarget,
					project,
					context?.project
				)
			: undefined;
	const runtime = options.node
		? await checkPackageRuntime(manifest)
		: undefined;
	const evaluated = move?.status === "planned" ? move.boundary : boundary;
	const success = !(
		manifest.issues.length > 0 ||
		move?.status === "blocked" ||
		runtime?.success === false ||
		(options.strict &&
			(evaluated.status === "incomplete" ||
				(move?.status === "planned" &&
					(boundary.status === "incomplete" || move.warnings.length > 0)) ||
				evaluated.entries.some((entry) =>
					entry.findings.some((finding) => finding.reach !== "type-only")
				)))
	);
	return { success, boundary, move, runtime };
}

async function comparePackageMove(
	before: PackageBoundaryReport,
	source: string,
	target: string,
	project: string | undefined,
	auditProject: ProjectConfig | undefined
): Promise<PackageAuditMove> {
	const absoluteSource = path.resolve(source);
	const absoluteTarget = path.resolve(target);
	const context = await setupMoveContext(absoluteSource, project, true);
	if (!context) {
		return {
			status: "blocked",
			errors: [`Could not load the project for ${source}`],
		};
	}
	const { project: sourceProject, workspace, extraProjects } = context;
	const boundaryError = moveWorkspaceBoundaryError(
		absoluteSource,
		absoluteTarget,
		workspace
	);
	if (boundaryError) {
		return { status: "blocked", errors: [boundaryError] };
	}
	const graph = await buildMoveGraph(sourceProject, extraProjects);
	const session = new MoveSession(
		sourceProject,
		graph,
		true,
		undefined,
		extraProjects
	);
	const result = await session.move(absoluteSource, absoluteTarget, {
		workspace: workspace ?? undefined,
	});
	if (!result.success) {
		return {
			status: "blocked",
			errors: result.errors.map((error) => error.message),
		};
	}
	const boundary = await analyzePackageBoundary(before.directory, {
		overlay: session.resolutionHost,
		overlayFiles: session.plannedFiles,
		project: auditProject,
	});
	const originalFindings = identifyFindings(before);
	const plannedFindings = identifyFindings(boundary);
	const warnings = result.errors.map((error) => error.message);
	return {
		status: "planned",
		boundary,
		warnings,
		introduced:
			before.status === "complete"
				? [...plannedFindings].flatMap(([key, finding]) =>
						originalFindings.has(key) ? [] : [finding]
					)
				: [],
		resolved:
			boundary.status === "complete" && warnings.length === 0
				? [...originalFindings].flatMap(([key, finding]) =>
						plannedFindings.has(key) ? [] : [finding]
					)
				: [],
	};
}

function identifyFindings(
	report: PackageBoundaryReport
): Map<string, PackageAuditFinding> {
	const findings = new Map<string, PackageAuditFinding>();
	for (const {
		subpath,
		conditions,
		findings: entryFindings,
	} of report.entries) {
		for (const finding of entryFindings) {
			const key = JSON.stringify([
				subpath,
				conditions,
				finding.dependency,
				finding.reach,
			]);
			const previous = findings.get(key);
			if (!previous || finding.path.length < previous.path.length) {
				findings.set(key, { subpath, conditions, ...finding });
			}
		}
	}
	return findings;
}

export async function packageAuditCommand(
	options: PackageAuditOptions
): Promise<void> {
	try {
		const report = await auditPackage(options);
		if (options.json) {
			logger.json(report);
		} else {
			printPackageAudit(report);
		}
		if (!report.success) {
			process.exitCode = 1;
		}
	} catch (error) {
		logger.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}

function printPackageAudit({
	boundary,
	move,
	runtime,
}: PackageAuditReport): void {
	const findings = [...identifyFindings(boundary).values()];
	logger.info(`Package ${boundary.name ?? boundary.directory}`);
	logger.info(
		`Static coverage: ${boundary.status} (${boundary.entries.length} export targets)`
	);
	for (const finding of findings) {
		logger.info(formatFinding(finding, boundary.directory));
	}
	for (const issue of boundary.issues) {
		logger.warn(issue.message);
	}
	if (move?.status === "blocked") {
		for (const error of move.errors) {
			logger.error(`Move blocked: ${error}`);
		}
	}
	if (move?.status === "planned") {
		logger.info(`Planned coverage: ${move.boundary.status}`);
		for (const warning of move.warnings) {
			logger.warn(`Move plan: ${warning}`);
		}
		for (const issue of move.boundary.issues) {
			logger.warn(issue.message);
		}
		for (const finding of move.introduced) {
			logger.info(`Introduced: ${formatFinding(finding, boundary.directory)}`);
		}
		for (const finding of move.resolved) {
			logger.info(`Resolved: ${formatFinding(finding, boundary.directory)}`);
		}
	}
	if (runtime) {
		printRuntimeChecks(runtime);
	}
}

function formatFinding(
	finding: PackageAuditFinding,
	directory: string
): string {
	const condition = finding.conditions.join(" → ") || "unconditional";
	const trace = finding.path.map(
		({ file, line, specifier }) =>
			`${path.relative(directory, file)}:${line} → ${specifier}`
	);
	return `${finding.subpath} [${condition}] ${finding.reach}: ${trace.join(" → ")}`;
}

function printRuntimeChecks(report: PackageRuntimeReport): void {
	const appliedChecks = report.checks.filter(
		(check) => check.status !== "skipped"
	);
	const status = report.success
		? `${appliedChecks.length} passed`
		: "failed or incomplete";
	logger.info(`Node checks for the current build: ${status}`);
	for (const check of report.checks) {
		const condition = check.conditions.join(" → ") || "unconditional";
		const detail = check.reason ?? check.resolved ?? check.target;
		const mode = check.mode ? ` ${check.mode}` : "";
		const message = `  ${check.subpath} [${condition}]${mode}: ${check.status}`;
		logger.info(detail ? `${message} (${detail})` : message);
	}
	for (const issue of report.issues) {
		logger.warn(issue);
	}
}
