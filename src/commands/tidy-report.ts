import { TS_JS_VUE_EXTENSIONS } from "../core/constants.ts";
import { type DependencyGraph, getRetainedSourceFile } from "../core/graph.ts";
import { isWithinPath, toRelativePath } from "../core/path-utils.ts";
import {
	collectFunctions,
	collectFunctionsFromFiles,
	findSimilarGroups,
	type SimilarityFilterOptions,
} from "../core/similarity.ts";
import { formatUnifiedDiff } from "../core/text-changes.ts";
import type { FunctionInfo } from "../types/similar.ts";

import type {
	TidyAuditFinding,
	TidyOptions,
	TidyReport,
	TidySimilarFinding,
	TidySimilarMember,
	TidyUnusedFinding,
} from "../types/tidy.ts";
import { buildAuditReport, type FileMetrics } from "./audit.ts";
import { AUDIT_OPTION_DEFAULTS } from "./command-descriptor.ts";
import { TidyRun, type TidySnapshot } from "./tidy-context.ts";
import { findUnusedExportsWithContext } from "./unused.ts";

const TIDY_SCHEMA_VERSION = "1-experimental" as const;
const DEFAULT_SIMILARITY_THRESHOLD = 0.8;

function firstScopedFile(
	files: string[],
	scopeDir: string
): string | undefined {
	return files.find((file) => isWithinPath(scopeDir, file));
}

function graphFiles(graph: DependencyGraph, directory: string): string[] {
	return Array.from(graph.imports.keys()).filter(
		(file) => TS_JS_VUE_EXTENSIONS.test(file) && isWithinPath(directory, file)
	);
}

async function mapUnusedFindings({
	selection,
	scanDirectory,
	reportDirectory,
	scopeDir,
	classifiers,
}: TidySnapshot): Promise<{
	findings: TidyUnusedFinding[];
	totalFiles: number;
}> {
	const report = await findUnusedExportsWithContext(
		scanDirectory,
		selection,
		undefined,
		classifiers
	);
	return {
		totalFiles: report.totalFiles,
		findings: report.unused
			.filter((finding) => isWithinPath(scopeDir, finding.file))
			.map((finding) => ({
				kind: "unused",
				sourceFile: toRelativePath(reportDirectory, finding.file),
				name: finding.name,
				line: finding.line,
				exportKind: finding.type,
				isType: finding.isType,
				internalUsage: finding.internalUsage,
				internalRefCount: finding.internalRefCount,
			})),
	};
}

/** Reassemble mixed program and worker results in the graph's original file order. */
export async function collectTidyFunctions(
	graph: DependencyGraph,
	files: string[]
) {
	const byFile = new Map<string, FunctionInfo[]>();
	const remaining: string[] = [];
	for (const file of files) {
		const source = file.endsWith(".vue")
			? undefined
			: getRetainedSourceFile(graph, file);
		if (!source) {
			remaining.push(file);
			continue;
		}
		try {
			byFile.set(file, collectFunctions(source, file));
		} catch {
			// Match the declaration collector's unreadable-file policy.
			byFile.set(file, []);
		}
	}
	if (remaining.length === files.length) {
		return collectFunctionsFromFiles(files);
	}
	if (remaining.length) {
		const fallback = await collectFunctionsFromFiles(remaining);
		for (const info of fallback.functions) {
			const records = byFile.get(info.file) ?? [];
			records.push(info);
			byFile.set(info.file, records);
		}
	}
	return {
		functions: files.flatMap((file) => byFile.get(file) ?? []),
		totalFiles: files.length,
	};
}

async function mapSimilarFindings(options: {
	graph: DependencyGraph;
	scanDirectory: string;
	reportDirectory: string;
	scopeDir: string;
}): Promise<{ findings: TidySimilarFinding[]; totalFiles: number }> {
	const files = graphFiles(options.graph, options.scanDirectory);
	const { functions, totalFiles } = await collectTidyFunctions(
		options.graph,
		files
	);
	const filterOptions: SimilarityFilterOptions = {
		threshold: DEFAULT_SIMILARITY_THRESHOLD,
	};
	const groups = findSimilarGroups(functions, filterOptions);
	const findings: TidySimilarFinding[] = [];

	for (let index = 0; index < groups.length; index++) {
		const group = groups[index];
		if (!group) {
			continue;
		}
		const scopedSource = firstScopedFile(
			group.functions.map((member) => member.file),
			options.scopeDir
		);
		if (!scopedSource) {
			continue;
		}
		const members: TidySimilarMember[] = group.functions.map((member) => ({
			sourceFile: toRelativePath(options.reportDirectory, member.file),
			name: member.name,
			kind: member.kind,
			line: member.line,
		}));
		findings.push({
			kind: "similar",
			sourceFile: toRelativePath(options.reportDirectory, scopedSource),
			groupIndex: index + 1,
			bucket: group.bucket,
			score: group.score,
			members,
		});
	}

	return { findings, totalFiles };
}

function metricFinding(
	kind: "audit-fan-out" | "audit-fan-in" | "audit-export-surface",
	metric: FileMetrics,
	threshold: number,
	value: number,
	reportDirectory: string
): TidyAuditFinding {
	return {
		kind,
		sourceFile: toRelativePath(reportDirectory, metric.file),
		value,
		threshold,
		instability: metric.instability,
	};
}

function mapAuditFindings(options: {
	graph: DependencyGraph;
	reportDirectory: string;
	scopeDir: string;
	fanOutThreshold: number;
	fanInThreshold: number;
	exportThreshold: number;
}): { findings: TidyAuditFinding[]; totalFiles: number } {
	const report = buildAuditReport(options.graph, {
		fanOutThreshold: options.fanOutThreshold,
		fanInThreshold: options.fanInThreshold,
		exportThreshold: options.exportThreshold,
	});
	const findings: TidyAuditFinding[] = [];

	for (const cycle of report.cycles) {
		const scopedSource = firstScopedFile(cycle.files, options.scopeDir);
		if (!scopedSource) {
			continue;
		}
		findings.push({
			kind: "audit-cycle",
			sourceFile: toRelativePath(options.reportDirectory, scopedSource),
			files: cycle.files.map((file) =>
				toRelativePath(options.reportDirectory, file)
			),
		});
	}

	for (const metric of report.highFanOut) {
		if (isWithinPath(options.scopeDir, metric.file)) {
			findings.push(
				metricFinding(
					"audit-fan-out",
					metric,
					options.fanOutThreshold,
					metric.fanOut,
					options.reportDirectory
				)
			);
		}
	}

	for (const metric of report.highFanIn) {
		if (isWithinPath(options.scopeDir, metric.file)) {
			findings.push(
				metricFinding(
					"audit-fan-in",
					metric,
					options.fanInThreshold,
					metric.fanIn,
					options.reportDirectory
				)
			);
		}
	}

	for (const metric of report.largeExportSurface) {
		if (isWithinPath(options.scopeDir, metric.file)) {
			findings.push(
				metricFinding(
					"audit-export-surface",
					metric,
					options.exportThreshold,
					metric.exportCount,
					options.reportDirectory
				)
			);
		}
	}

	return { findings, totalFiles: report.totalFiles };
}

export async function buildTidyReport(
	options: TidyOptions
): Promise<TidyReport> {
	const run = new TidyRun(options);
	return buildTidyReportWithContext(options, await run.sources());
}

export async function buildTidyReportWithContext(
	options: TidyOptions,
	snapshot: TidySnapshot
): Promise<TidyReport> {
	const { reportDirectory, scopeDir, graph } = snapshot;
	const [unused, similar] = await Promise.all([
		mapUnusedFindings(snapshot),
		mapSimilarFindings(snapshot),
	]);
	const audit = mapAuditFindings({
		graph,
		reportDirectory,
		scopeDir,
		fanOutThreshold:
			options.fanOutThreshold ?? AUDIT_OPTION_DEFAULTS.fanOutThreshold,
		fanInThreshold:
			options.fanInThreshold ?? AUDIT_OPTION_DEFAULTS.fanInThreshold,
		exportThreshold:
			options.exportThreshold ?? AUDIT_OPTION_DEFAULTS.exportThreshold,
	});
	const categories = {
		unused: unused.findings.length,
		similar: similar.findings.length,
		audit: audit.findings.length,
	};

	return {
		schemaVersion: TIDY_SCHEMA_VERSION,
		directory: toRelativePath(process.cwd(), reportDirectory),
		scope: options.scope ? toRelativePath(process.cwd(), scopeDir) : null,
		generatedAt: new Date().toISOString(),
		findings: {
			unused: unused.findings,
			similar: similar.findings,
			audit: audit.findings,
		},
		edits: [],
		applied: [],
		typecheckDelta: null,
		summary: {
			totalFindings: categories.unused + categories.similar + categories.audit,
			filesTouched: 0,
			categories,
			scanned: {
				unusedFiles: unused.totalFiles,
				similarFiles: similar.totalFiles,
				auditFiles: audit.totalFiles,
			},
		},
	};
}

function formatScore(score: number): string {
	return `${Math.round(score * 100)}%`;
}

export function formatTidyReport(report: TidyReport): string {
	const lines: string[] = [
		`Tidy Report (${report.directory})`,
		`Schema: ${report.schemaVersion}`,
		`Summary: ${report.summary.totalFindings} finding(s), ${report.summary.filesTouched} files touched`,
	];
	if (report.scope) {
		lines.push(`Scope: ${report.scope}`);
	}
	lines.push("");

	lines.push(`Unused exports (${report.findings.unused.length})`);
	if (report.findings.unused.length === 0) {
		lines.push("  none");
	} else {
		for (const finding of report.findings.unused) {
			const action = finding.internalUsage ? "de-export" : "delete";
			lines.push(
				`  - ${finding.sourceFile}:${finding.line} ${finding.name} (${action})`
			);
		}
	}
	lines.push("");

	lines.push(`Similar declarations (${report.findings.similar.length})`);
	if (report.findings.similar.length === 0) {
		lines.push("  none");
	} else {
		for (const finding of report.findings.similar) {
			lines.push(
				`  - Group ${finding.groupIndex} ${finding.bucket} ${formatScore(finding.score)}`
			);
			for (const member of finding.members) {
				lines.push(
					`    ${member.sourceFile}:${member.line} ${member.name} (${member.kind})`
				);
			}
		}
	}
	lines.push("");

	lines.push(`Module health (${report.findings.audit.length})`);
	if (report.findings.audit.length === 0) {
		lines.push("  none");
	} else {
		for (const finding of report.findings.audit) {
			if (finding.kind === "audit-cycle") {
				lines.push(
					`  - ${finding.sourceFile} cycle: ${finding.files.join(" -> ")}`
				);
				continue;
			}
			lines.push(
				`  - ${finding.sourceFile} ${finding.kind.replace("audit-", "")}: ${finding.value} > ${finding.threshold} (instability ${finding.instability})`
			);
		}
	}
	lines.push("");

	if (report.applied.length > 0) {
		lines.push(`Applied fixes (${report.applied.length})`);
		for (const fix of report.applied) {
			const rollback = fix.wasRolledBack ? " rolled back" : "";
			lines.push(
				`  - ${fix.file} ${fix.category} ${fix.mutationKind} ${fix.target}${rollback}`
			);
		}
		lines.push("");
	}

	if (report.edits.length > 0) {
		lines.push(`Planned edits (${report.edits.length})`);
		lines.push(formatUnifiedDiff(report.edits), "");
	}

	if (report.typecheckDelta) {
		lines.push(
			`Typecheck: ${report.typecheckDelta.errorsBefore} before, ${report.typecheckDelta.errorsAfter} after, ${report.typecheckDelta.newErrors.length} new, ${report.typecheckDelta.fixedCount} fixed`
		);
		if (report.typecheckDelta.verificationIncomplete) {
			lines.push("  verification incomplete");
		}
		lines.push("");
	}

	return `${lines.join("\n")}\n`;
}
