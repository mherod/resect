import path from "node:path";
import ts from "typescript";
import { logger } from "../cli-logger.ts";
import {
	checkRollbackSafeWorktree,
	rollbackFiles,
	type WorktreeGuardOutcome,
} from "../core/git.ts";
import {
	type DependencyGraph,
	mergeDependencyGraphs,
	withGraphSourceFile,
} from "../core/graph.ts";
import { runMutation } from "../core/mutation-pipeline.ts";
import { isWithinPath, toRelativePath } from "../core/path-utils.ts";
import {
	type ProjectGraphContext,
	prepareWorkspaceReport,
	type WorkspaceReportContext,
} from "../core/project-context.ts";
import { normalizePath } from "../core/resolver.ts";
import { scanExports } from "../core/scanner.ts";
import {
	createSourceFileFromText,
	withSourceFile,
} from "../core/source-file.ts";
import {
	applyTextChanges,
	deduplicateChanges,
	type TextChange,
} from "../core/text-changes.ts";
import { comparePaths } from "../core/workspace-coverage.ts";
import { applyVerifiedWorkspaceChanges } from "../core/workspace-mutation.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ModuleReference } from "../types/graph.ts";
import type {
	MockCleanupApplyResult,
	MockCleanupOptions,
	MockCleanupReport,
	MockCleanupSkipped,
	MockOrphan,
} from "../types/mock-cleanup.ts";
import type { ProjectConfig } from "../types.ts";
import {
	createWorkspaceReportBuilder,
	requireProjectGraphContext,
	showWorkspaceCoverage,
} from "./command-context.ts";
import { workspaceMockEvidence } from "./mock-workspace-analysis.ts";

const MOCK_CLEANUP_SCHEMA_VERSION = "1" as const;

interface MockCleanupFindings {
	orphans: MockOrphan[];
	skipped: MockCleanupSkipped[];
	totalMocks: number;
}

type BuildReportOptions = Pick<
	MockCleanupOptions,
	"project" | "workspace" | "directory"
>;

function isMockReference(ref: ModuleReference): boolean {
	return ref.type === "jest-mock";
}

function exportNamesForTarget(
	graph: DependencyGraph,
	targetFile: string
): Set<string> {
	const collect = (sourceFile: Parameters<typeof scanExports>[0]) =>
		new Set(scanExports(sourceFile).map((exp) => exp.name));
	const graphExports = withGraphSourceFile(
		graph,
		targetFile,
		collect,
		undefined
	);
	if (graphExports) {
		return graphExports;
	}
	return withSourceFile(targetFile, collect, new Set<string>());
}

function collectMockCleanupFindings(
	graph: DependencyGraph | ReturnType<typeof workspaceMockEvidence>,
	options: { directory?: string } = {}
): MockCleanupFindings {
	const scanDir = options.directory ? path.resolve(options.directory) : null;
	const exportsCache = new Map<string, Set<string>>();
	const orphans: MockOrphan[] = [];
	const evidence = "names" in graph ? graph : undefined;
	const skipped: MockCleanupSkipped[] = [...(evidence?.skipped ?? [])];
	let totalMocks = 0;

	for (const [mockFile, refs] of graph.imports) {
		if (scanDir && !isWithinPath(scanDir, mockFile)) {
			continue;
		}

		for (const ref of refs) {
			if (!isMockReference(ref)) {
				continue;
			}
			totalMocks++;

			if (ref.mockFactorySkip) {
				skipped.push({
					type: "mock-cleanup-skipped",
					mockFile: ref.sourceFile,
					specifier: ref.specifier,
					targetFile: ref.resolvedPath,
					reason: ref.mockFactorySkip.reason,
					message: ref.mockFactorySkip.message,
					factoryNode: ref.mockFactorySkip.factoryNode,
				});
				continue;
			}

			if (!ref.factoryEntries) {
				continue;
			}

			const targetFile = normalizePath(ref.resolvedPath);
			const exports =
				exportsCache.get(targetFile) ??
				("names" in graph
					? graph.names(targetFile)
					: exportNamesForTarget(graph, targetFile));
			exportsCache.set(targetFile, exports);

			for (const entry of ref.factoryEntries) {
				if (
					exports.has(entry.key) ||
					(evidence && entry.key === "__esModule")
				) {
					continue;
				}
				orphans.push({
					mockFile: ref.sourceFile,
					specifier: ref.specifier,
					targetFile: ref.resolvedPath,
					orphanKey: entry.key,
					valueNodeKind: entry.valueNodeKind,
					keyNode: entry.keyNode,
					propertyNode: entry.propertyNode,
					factoryNode: entry.factoryNode,
					factoryEntries: ref.factoryEntries,
				});
			}
		}
	}

	if (evidence) {
		orphans.sort(
			(a, b) =>
				comparePaths(a.mockFile, b.mockFile) ||
				a.keyNode.start - b.keyNode.start ||
				comparePaths(a.orphanKey, b.orphanKey)
		);
		skipped.sort(
			(a, b) =>
				comparePaths(a.mockFile, b.mockFile) ||
				(a.factoryNode?.start ?? 0) - (b.factoryNode?.start ?? 0) ||
				comparePaths(a.specifier, b.specifier)
		);
		return { orphans, skipped, totalMocks: evidence.totalMocks };
	}
	orphans.sort(
		(a, b) =>
			a.mockFile.localeCompare(b.mockFile) ||
			a.keyNode.line - b.keyNode.line ||
			a.orphanKey.localeCompare(b.orphanKey)
	);
	skipped.sort(
		(a, b) =>
			a.mockFile.localeCompare(b.mockFile) ||
			(a.factoryNode?.line ?? 0) - (b.factoryNode?.line ?? 0)
	);

	return { orphans, skipped, totalMocks };
}

export function findMockOrphans(graph: DependencyGraph): MockOrphan[] {
	return collectMockCleanupFindings(graph).orphans;
}

export const buildMockCleanupReport = createWorkspaceReportBuilder(
	buildMockCleanupReportWithContext
);

/** Internal composition seam; the caller owns project and graph preparation. */
export function buildMockCleanupReportWithContext(
	options: BuildReportOptions,
	context: ProjectGraphContext | WorkspaceReportContext
): MockCleanupReport {
	return prepareMockReport(options, context).report;
}

function prepareMockReport(
	options: BuildReportOptions,
	context: ProjectGraphContext | WorkspaceReportContext
) {
	const workspace = "coverage" in context ? context : undefined;
	const reportDirectory =
		workspace?.coverage.reportRoot ?? path.resolve(options.directory);
	let evidence: ReturnType<typeof workspaceMockEvidence> | undefined;
	if (workspace) {
		try {
			evidence = workspaceMockEvidence(workspace);
		} catch (error) {
			workspace.coverage.outcome = "failure";
			workspace.coverage.errors.push(String(error));
		}
	}
	const graph =
		evidence ??
		mergeDependencyGraphs(
			workspace ? [] : context.graphs.map(({ graph: item }) => item)
		);
	const findings = collectMockCleanupFindings(graph, {
		directory: reportDirectory,
	});
	const filesWithOrphans = new Set(
		findings.orphans.map((orphan) => orphan.mockFile)
	).size;

	const report: MockCleanupReport = {
		schemaVersion: MOCK_CLEANUP_SCHEMA_VERSION,
		...(workspace && {
			coverage: workspace.coverage,
			unknown: evidence?.unknown ?? [],
			workspaceSnapshot: evidence?.workspaceSnapshot,
		}),
		directory:
			workspace?.coverage.reportRoot ??
			toRelativePath(process.cwd(), reportDirectory),
		generatedAt: new Date().toISOString(),
		orphans: findings.orphans,
		skipped: findings.skipped,
		summary: {
			totalMocks: findings.totalMocks,
			totalOrphans: findings.orphans.length,
			totalSkipped: findings.skipped.length,
			filesWithOrphans,
			filesTouched: 0,
		},
	};
	return { report, evidence };
}

function groupOrphansByFile(orphans: MockOrphan[]): Map<string, MockOrphan[]> {
	const byMockFile = new Map<string, MockOrphan[]>();
	for (const orphan of orphans) {
		if (!byMockFile.has(orphan.mockFile)) {
			byMockFile.set(orphan.mockFile, []);
		}
		byMockFile.get(orphan.mockFile)?.push(orphan);
	}
	return byMockFile;
}

function groupOrphansByFactory(
	orphans: MockOrphan[]
): Map<string, MockOrphan[]> {
	const groups = new Map<string, MockOrphan[]>();
	for (const orphan of orphans) {
		const key = `${orphan.factoryNode.start}:${orphan.factoryNode.end}`;
		const factoryOrphans = groups.get(key) ?? [];
		factoryOrphans.push(orphan);
		groups.set(key, factoryOrphans);
	}
	return groups;
}

function lineIndentAt(text: string, position: number): string {
	const lineStart = text.lastIndexOf("\n", Math.max(0, position - 1)) + 1;
	const lineEnd = text.indexOf("\n", lineStart);
	const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
	return line.match(/^\s*/)?.[0] ?? "";
}

function formatFactoryContent(
	sourceText: string,
	factoryOrphans: MockOrphan[]
): string {
	const [first] = factoryOrphans;
	if (!first) {
		return "";
	}
	const orphanKeys = new Set(factoryOrphans.map((orphan) => orphan.orphanKey));
	const remaining = first.factoryEntries.filter(
		(entry) => !orphanKeys.has(entry.key)
	);
	const firstRemaining = remaining[0];
	if (!firstRemaining) {
		return "";
	}

	const propertyTexts = remaining.map((entry) =>
		sourceText.slice(entry.propertyNode.start, entry.propertyNode.end)
	);
	const factoryText = sourceText.slice(
		first.factoryNode.start,
		first.factoryNode.end
	);
	if (!factoryText.includes("\n")) {
		return ` ${propertyTexts.join(", ")} `;
	}

	const propertyIndent = lineIndentAt(
		sourceText,
		firstRemaining.propertyNode.start
	);
	const closingIndent = lineIndentAt(sourceText, first.factoryNode.end - 1);
	return `\n${propertyTexts
		.map((text) => `${propertyIndent}${text}`)
		.join(",\n")}\n${closingIndent}`;
}

function buildRemovalChanges(sourceText: string, orphans: MockOrphan[]) {
	return [...groupOrphansByFactory(orphans).values()].map((factoryOrphans) => {
		const [first] = factoryOrphans;
		if (!first) {
			throw new Error("Invariant violation: empty mock-cleanup factory group");
		}
		return {
			start: first.factoryNode.start + 1,
			end: first.factoryNode.end - 1,
			newText: formatFactoryContent(sourceText, factoryOrphans),
		};
	});
}

/**
 * Compute per-file text changes that remove orphan mock keys, without writing
 * them. This is the reuse seam for the `tidy --fix=mock-cleanup` category: it
 * exposes the same orphan detection + removal-change computation that
 * `applyMockCleanup` uses, so the tidy orchestrator can feed the changes into
 * its shared plan/verify/rollback flow instead of re-implementing detection.
 */
export async function computeMockCleanupChanges(
	directory: string,
	project?: string
): Promise<{ file: string; orphanKeys: string[]; changes: TextChange[] }[]> {
	return planMockCleanupChanges(
		await buildMockCleanupReport({ directory, project })
	);
}

/** Use tidy's local graph; cross-package cleanup has its own opt-in verification contract. */
export async function computeMockCleanupFromGraph(
	directory: string,
	graph: DependencyGraph
) {
	return planMockCleanupChanges(
		collectMockCleanupFindings(graph, { directory })
	);
}

async function planMockCleanupChanges(
	report: Pick<MockCleanupReport, "orphans">
) {
	const results: {
		file: string;
		orphanKeys: string[];
		changes: TextChange[];
	}[] = [];
	for (const [file, fileOrphans] of groupOrphansByFile(report.orphans)) {
		const sourceText = await getRuntime().fs.readFile(file);
		const changes = deduplicateChanges(
			buildRemovalChanges(sourceText, fileOrphans)
		);
		const orphanKeys = [
			...new Set(fileOrphans.map((orphan) => orphan.orphanKey)),
		];
		results.push({ file, orphanKeys, changes });
	}
	return results;
}

async function writeMockCleanupChanges(
	orphans: MockOrphan[]
): Promise<string[]> {
	const modifiedFiles: string[] = [];
	const rt = getRuntime();

	for (const [file, fileOrphans] of groupOrphansByFile(orphans)) {
		const sourceText = await rt.fs.readFile(file);
		const sourceFile = createSourceFileFromText(file, sourceText);
		const changes = deduplicateChanges(
			buildRemovalChanges(sourceFile.text, fileOrphans)
		);
		if (changes.length === 0) {
			continue;
		}
		const nextText = applyTextChanges(sourceText, changes);
		if (nextText === sourceText) {
			continue;
		}
		await rt.fs.writeFile(file, nextText);
		modifiedFiles.push(file);
	}

	return modifiedFiles.sort();
}

/** Delete only the property and its following comma, preserving comments and neighbouring text. */
function workspaceRemovalChanges(source: string, orphans: MockOrphan[]) {
	const scanner = ts.createScanner(
		ts.ScriptTarget.Latest,
		true,
		ts.LanguageVariant.Standard,
		source
	);
	const changes: TextChange[] = [];
	let lastEnd = 0;
	for (const {
		propertyNode: { start, end },
	} of orphans) {
		if (start < lastEnd || end > source.length || start >= end) {
			throw new Error("Overlapping or stale mock properties");
		}
		changes.push({ start, end, newText: "" });
		scanner.resetTokenState(end);
		if (scanner.scan() === ts.SyntaxKind.CommaToken) {
			changes.push({
				start: scanner.getTokenStart(),
				end: scanner.getTokenEnd(),
				newText: "",
			});
		}
		lastEnd = end;
	}
	return changes;
}

function comparableReport({ generatedAt: _, ...report }: MockCleanupReport) {
	return JSON.stringify(report);
}

/** A detached preview is evidence, never a source of trusted offsets or write paths. */
export async function applyWorkspaceMockCleanup(
	report: MockCleanupReport,
	options: MockCleanupOptions
): Promise<MockCleanupApplyResult> {
	return runWorkspaceMockCleanup(options, report);
}

export async function runWorkspaceMockCleanup(
	options: MockCleanupOptions,
	expected?: MockCleanupReport
): Promise<MockCleanupApplyResult> {
	const context = await prepareWorkspaceReport(options);
	const prepared = prepareMockReport(options, context);
	const { report, evidence } = prepared;
	const dryRun = options.fix !== true || options.dryRun === true;
	const empty: MockCleanupApplyResult = {
		report,
		dryRun,
		success: false,
		modifiedFiles: [],
		rolledBack: false,
		worktreeDirtyRollbackDisabled: false,
		errors: [],
		checks: [],
		unrestoredFiles: [],
	};
	if (!evidence || report.coverage?.outcome !== "success") {
		return { ...empty, errors: ["Workspace coverage is incomplete"] };
	}
	if (dryRun) {
		return { ...empty, success: true };
	}
	if (options.workspace !== true) {
		return { ...empty, errors: ["Explicit workspace selection is required"] };
	}
	if (options.verify === false) {
		return { ...empty, errors: ["Workspace cleanup requires verification"] };
	}
	if (expected && comparableReport(expected) !== comparableReport(report)) {
		return {
			...empty,
			errors: ["Stale or altered workspace mock cleanup plan"],
		};
	}
	if (evidence.unknown.length) {
		return {
			...empty,
			errors: ["Cannot edit mocks while target exports are unknown"],
		};
	}
	try {
		const changes: { file: string; before: string; after: string }[] = [];
		for (const [file, orphans] of groupOrphansByFile(report.orphans)) {
			const before = await getRuntime().fs.readFile(file);
			const after = applyTextChanges(
				before,
				workspaceRemovalChanges(before, orphans)
			);
			changes.push({ file, before, after });
		}
		const result = await applyVerifiedWorkspaceChanges(context, changes, {
			validateInputs: evidence.validateInputs,
		});
		return {
			...empty,
			...result,
			report: {
				...report,
				summary: {
					...report.summary,
					filesTouched: result.modifiedFiles.length,
				},
			},
		};
	} catch (error) {
		return { ...empty, errors: [String(error)] };
	}
}

export async function applyMockCleanup(
	report: MockCleanupReport,
	options: {
		project: ProjectConfig;
		reportDirectory: string;
		dryRun: boolean;
		force?: boolean;
		verify?: boolean;
	},
	/** Pre-computed guard from the caller (both callers check it before this point). */
	guard: WorktreeGuardOutcome
): Promise<MockCleanupApplyResult> {
	if (report.coverage || report.workspaceSnapshot) {
		throw new Error(
			"Workspace reports require applyWorkspaceMockCleanup with fresh verification"
		);
	}
	if (report.orphans.length === 0 || options.dryRun) {
		return {
			dryRun: options.dryRun,
			success: true,
			report,
			modifiedFiles: [],
			rolledBack: false,
			worktreeDirtyRollbackDisabled: guard.worktreeDirtyRollbackDisabled,
			errors: [],
		};
	}

	const outcome = await runMutation<string[]>(
		{
			apply: async () => writeMockCleanupChanges(report.orphans),
			dryRun: false,
			force: options.force ?? false,
			guardDir: options.reportDirectory,
			journalEnabled: false,
			operation: "mock-cleanup",
			project: options.project,
			rollbackStrategy: async (modifiedFiles) =>
				rollbackFiles(
					options.reportDirectory,
					modifiedFiles ?? [...groupOrphansByFile(report.orphans).keys()]
				).then(() => true),
			verify: options.verify === false ? "none" : "rollback",
		},
		{ checkRollbackSafeWorktree: async () => Promise.resolve(guard) }
	);

	const modifiedFiles = outcome.result ?? [];
	const delta = outcome.delta;

	if (delta && !delta.success) {
		return {
			dryRun: false,
			success: false,
			report,
			modifiedFiles,
			rolledBack: outcome.rolledBack,
			worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
			errors: delta.verificationIncomplete
				? [
						mockCleanupVerificationFailure(
							delta.verificationException ?? "did not complete",
							outcome.rolledBack
						),
					]
				: delta.newErrors,
			typecheck: {
				errorsBefore: delta.errorsBefore,
				errorsAfter: delta.errorsAfter,
				newErrors: delta.newErrors,
				verificationIncomplete: delta.verificationIncomplete,
			},
		};
	}

	return {
		dryRun: false,
		success: true,
		report: {
			...report,
			summary: { ...report.summary, filesTouched: modifiedFiles.length },
		},
		modifiedFiles,
		rolledBack: false,
		worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
		errors: [],
		...(delta
			? {
					typecheck: {
						errorsBefore: delta.errorsBefore,
						errorsAfter: delta.errorsAfter,
						newErrors: delta.newErrors,
						verificationIncomplete: delta.verificationIncomplete,
					},
				}
			: {}),
	};
}

function mockCleanupVerificationFailure(
	reason: string,
	rollbackEnabled: boolean
): string {
	return rollbackEnabled
		? `Type checking ${reason} after mock cleanup; changes were rolled back`
		: `Type checking ${reason} after mock cleanup; changes remain applied because rollback was disabled (--force on dirty tree)`;
}

export function formatMockCleanupReport(
	report: MockCleanupReport,
	baseDirectory?: string
): string {
	const root = baseDirectory ? path.resolve(baseDirectory) : process.cwd();
	const lines = [
		`Mock Cleanup Report (${report.directory})`,
		`Summary: ${report.summary.totalOrphans} orphan key(s), ${report.summary.totalSkipped} skipped mock(s)`,
		"",
	];

	if (report.unknown?.length) {
		for (const item of report.unknown) {
			lines.push(
				`Unknown target in ${toRelativePath(root, item.mockFile)}:${item.line} — ${item.specifier} (${item.reason})`
			);
		}
	}
	if (report.orphans.length === 0) {
		if (
			!report.coverage ||
			(report.coverage.outcome === "success" && !report.unknown?.length)
		) {
			lines.push("No orphan mock factory keys found.");
		}
	} else {
		lines.push("Orphan mock factory keys:");
		for (const orphan of report.orphans) {
			const file = toRelativePath(root, orphan.mockFile);
			lines.push(
				`  ${file}:${orphan.keyNode.line} ${orphan.orphanKey} -> ${orphan.specifier}`
			);
		}
	}

	if (report.skipped.length > 0) {
		lines.push("", "Skipped mocks:");
		for (const skipped of report.skipped) {
			const file = toRelativePath(root, skipped.mockFile);
			const line = skipped.factoryNode?.line ?? 1;
			lines.push(`  ${file}:${line} ${skipped.specifier} (${skipped.reason})`);
		}
	}

	return `${lines.join("\n")}\n`;
}

export async function mockCleanupCommand(
	options: MockCleanupOptions
): Promise<void> {
	if (options.workspace) {
		const result = await runWorkspaceMockCleanup(options);
		showWorkspaceCoverage(result.report.coverage, options.json);
		writeMockCleanupOutput(
			result.dryRun ? result.report : result,
			options.json,
			result.report.coverage?.reportRoot ?? options.directory
		);
		if (!result.success) {
			process.exitCode = 1;
			if (!options.json) {
				for (const error of result.errors) {
					logger.error(error);
				}
			}
		}
		if (!(options.json || result.dryRun)) {
			for (const file of result.modifiedFiles) {
				logger.info(`Updated ${file}`);
			}
			for (const check of result.checks ?? []) {
				logger.info(
					`${check.phase} ${check.config} — ${check.verificationIncomplete ? "incomplete" : `${check.newErrors.length} new errors`}`
				);
			}
			if (result.rolledBack) {
				logger.info("Restored all changed files.");
			}
		}
		return;
	}
	const reportDirectory = path.resolve(options.directory);
	const shouldApply = options.fix === true && options.dryRun !== true;
	let guard: WorktreeGuardOutcome | undefined;
	if (shouldApply) {
		guard = await checkRollbackSafeWorktree(reportDirectory, {
			force: options.force,
			dryRun: false,
		});
		if (guard.blocked) {
			logger.error(
				"Error: working tree has uncommitted changes. " +
					"Commit or stash your changes first, or rerun with --force to proceed anyway."
			);
			process.exit(1);
		}
	}

	const context = requireProjectGraphContext({
		project: options.project,
		searchPath: reportDirectory,
	});
	const project = shouldApply
		? context.loadProject(reportDirectory)
		: undefined;
	const report = buildMockCleanupReportWithContext(
		options,
		await context.buildGraphs()
	);

	if (!(project && guard)) {
		writeMockCleanupOutput(report, options.json, reportDirectory);
		return;
	}

	const result = await applyMockCleanup(
		report,
		{
			project,
			reportDirectory,
			dryRun: false,
			force: options.force,
			verify: options.verify,
		},
		guard
	);
	writeMockCleanupOutput(result, options.json, reportDirectory);
	exitOnMockCleanupErrors(result.errors, result.success);
}

function writeMockCleanupOutput(
	value: MockCleanupApplyResult | MockCleanupReport,
	json: boolean | undefined,
	reportDirectory: string
): void {
	const output = json
		? `${JSON.stringify(value, null, 2)}\n`
		: formatMockCleanupReport(
				"report" in value ? value.report : value,
				reportDirectory
			);
	process.stdout.write(output);
}

function exitOnMockCleanupErrors(errors: string[], success: boolean): void {
	if (success) {
		return;
	}
	for (const error of errors) {
		logger.error(error);
	}
	process.exit(1);
}
