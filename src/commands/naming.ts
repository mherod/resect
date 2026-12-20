import path from "node:path";
import ts from "typescript";
import { logger } from "../cli-logger.ts";
import { hasDefaultModifier, hasExportModifier } from "../core/ast-utils.ts";
import { TS_JS_VUE_EXTENSIONS } from "../core/constants.ts";
import { isFrameworkConventionFile } from "../core/framework-conventions.ts";
import {
	createFrameworkGeneratedArtifactClassifier,
	generatedArtifactWarning,
} from "../core/generated-artifacts.ts";
import { checkRollbackSafeWorktree, rollbackMoves } from "../core/git.ts";
import {
	type DependencyGraph,
	mergeDependencyGraphs,
	withGraphSourceFile,
} from "../core/graph.ts";
import {
	createNonSourceClassifier,
	nonSourceWarning,
} from "../core/non-source-files.ts";
import { isWithinPath, toRelativePath } from "../core/path-utils.ts";
import {
	type createSourceGraphClassifiers,
	prepareSourceGraphs,
} from "../core/prepared-source-graphs.ts";
import type { ProjectGraphContext } from "../core/project-context.ts";
import { isTestFile } from "../core/test-files.ts";
import type {
	DetectedFilenameCasing,
	FilenameCasing,
	NamingAnalysisOptions,
	NamingOptions,
	NamingReport,
	NamingViolation,
	PrimaryExportKind,
} from "../types/naming.ts";
import type { ProjectConfig } from "../types.ts";
import {
	createProjectReportBuilder,
	requireProjectGraphContext,
} from "./command-context.ts";
import { MoveSession } from "./move-session.ts";
import { FILENAME_CASING_STYLES } from "./option-domains.ts";

const NAMING_SCHEMA_VERSION = "1" as const;
const DEFAULT_MIN_SIBLINGS = 3;
const DEFAULT_MAJORITY_THRESHOLD = 0.6;
const CASING_STYLES = [
	FILENAME_CASING_STYLES[1],
	FILENAME_CASING_STYLES[2],
	FILENAME_CASING_STYLES[0],
	FILENAME_CASING_STYLES[3],
] as const satisfies readonly FilenameCasing[];

export const TARGET_CASE_THRESHOLD_WARNING =
	"--majority-threshold is ignored when --case is set.";

const CAMEL_CASE_PATTERN = /^[a-z][A-Za-z0-9]*$/;
const PASCAL_CASE_PATTERN = /^[A-Z][A-Za-z0-9]*$/;
const KEBAB_CASE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const SNAKE_CASE_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;
const LOWER_TO_UPPER_BOUNDARY = /([a-z0-9])([A-Z])/g;
const ACRONYM_BOUNDARY = /([A-Z]+)([A-Z][a-z])/g;
const NON_WORD_SEPARATOR = /[^A-Za-z0-9]+/g;
type ConcreteExportKind = Exclude<PrimaryExportKind, "mixed" | "unknown">;

interface ExportCandidate {
	name: string;
	kind: ConcreteExportKind;
	exportType: "default" | "named";
	line: number;
}

interface PrimaryExport {
	name: string | null;
	kind: PrimaryExportKind;
	line: number;
}

interface FileNamingInfo {
	file: string;
	stem: string;
	extension: string;
	currentCasing: DetectedFilenameCasing;
	primaryExport: PrimaryExport;
}

interface NamingAnalysis {
	violations: NamingViolation[];
	totalFiles: number;
	totalDirectories: number;
}

interface Majority {
	casing: FilenameCasing;
	count: number;
	percent: number;
	/** Size of the discriminating sample `percent` was computed over (#203). */
	sampleSize: number;
}

function stripSourceExtension(filePath: string): {
	stem: string;
	extension: string;
} {
	const basename = path.basename(filePath);
	if (basename.endsWith(".d.ts")) {
		return {
			stem: basename.slice(0, -".d.ts".length),
			extension: ".d.ts",
		};
	}
	const extension = path.extname(basename);
	return {
		stem: basename.slice(0, -extension.length),
		extension,
	};
}

/**
 * A stem with no word boundary — `graph`, `deps`, `tidy` — is simultaneously
 * valid kebab-case, camelCase and snake_case. It expresses no convention, so it
 * is evidence for none.
 *
 * `CAMEL_CASE_PATTERN` matches such a stem, which used to make every one count
 * as camelCase (#203). In `src/types/` that manufactured an "88% camelCase"
 * majority out of 14 single-word files and indicted the directory's only two
 * multi-word files — both kebab-case, matching the 58 kebab / 0 camelCase
 * convention of `src/` as a whole.
 */
const NON_DISCRIMINATING_STEM_PATTERN = /^[a-z0-9]+$/;

/** Whether a file's stem can distinguish one casing convention from another. */
function discriminatesCasing(file: FileNamingInfo): boolean {
	return !NON_DISCRIMINATING_STEM_PATTERN.test(file.stem);
}

function detectFilenameCasing(name: string): DetectedFilenameCasing {
	if (KEBAB_CASE_PATTERN.test(name)) {
		return "kebab-case";
	}
	if (SNAKE_CASE_PATTERN.test(name)) {
		return "snake_case";
	}
	if (PASCAL_CASE_PATTERN.test(name)) {
		return "PascalCase";
	}
	if (CAMEL_CASE_PATTERN.test(name)) {
		return "camelCase";
	}
	return "unknown";
}

function splitNameTokens(name: string): string[] {
	const spaced = name
		.replace(ACRONYM_BOUNDARY, "$1 $2")
		.replace(LOWER_TO_UPPER_BOUNDARY, "$1 $2")
		.replace(NON_WORD_SEPARATOR, " ");
	return spaced
		.split(" ")
		.map((token) => token.trim().toLowerCase())
		.filter((token) => token.length > 0);
}

function capitalize(token: string): string {
	return `${token.charAt(0).toUpperCase()}${token.slice(1)}`;
}

function toCasing(name: string, casing: FilenameCasing): string {
	const tokens = splitNameTokens(name);
	if (tokens.length === 0) {
		return name;
	}
	if (casing === "kebab-case") {
		return tokens.join("-");
	}
	if (casing === "snake_case") {
		return tokens.join("_");
	}
	const [first = "", ...rest] = tokens;
	const pascalTail = rest.map(capitalize).join("");
	if (casing === "camelCase") {
		return `${first}${pascalTail}`;
	}
	return tokens.map(capitalize).join("");
}

function canonicalName(name: string): string {
	const tokens = splitNameTokens(name);
	return tokens.length > 0 ? tokens.join("") : name.toLowerCase();
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
	const { line } = sourceFile.getLineAndCharacterOfPosition(
		node.getStart(sourceFile)
	);
	return line + 1;
}

function collectDeclarationKinds(
	sourceFile: ts.SourceFile
): Map<string, ConcreteExportKind> {
	const declarations = new Map<string, ConcreteExportKind>();
	for (const statement of sourceFile.statements) {
		if (ts.isVariableStatement(statement)) {
			for (const declaration of statement.declarationList.declarations) {
				if (ts.isIdentifier(declaration.name)) {
					declarations.set(declaration.name.text, "variable");
				}
			}
			continue;
		}
		if (ts.isFunctionDeclaration(statement) && statement.name) {
			declarations.set(statement.name.text, "function");
			continue;
		}
		if (ts.isClassDeclaration(statement) && statement.name) {
			declarations.set(statement.name.text, "class");
			continue;
		}
		if (ts.isTypeAliasDeclaration(statement)) {
			declarations.set(statement.name.text, "type");
			continue;
		}
		if (ts.isInterfaceDeclaration(statement)) {
			declarations.set(statement.name.text, "interface");
			continue;
		}
		if (ts.isEnumDeclaration(statement)) {
			declarations.set(statement.name.text, "enum");
		}
	}
	return declarations;
}

function candidateFromExportedDeclaration(
	sourceFile: ts.SourceFile,
	statement: ts.Statement
): ExportCandidate[] {
	if (!hasExportModifier(statement)) {
		return [];
	}
	const exportType = hasDefaultModifier(statement) ? "default" : "named";
	const line = lineOf(sourceFile, statement);
	if (ts.isVariableStatement(statement)) {
		return statement.declarationList.declarations
			.filter((declaration) => ts.isIdentifier(declaration.name))
			.map((declaration) => ({
				name: (declaration.name as ts.Identifier).text,
				kind: "variable" as const,
				exportType,
				line,
			}));
	}
	if (ts.isFunctionDeclaration(statement)) {
		return [
			{
				name: statement.name?.text ?? "default",
				kind: "function",
				exportType,
				line,
			},
		];
	}
	if (ts.isClassDeclaration(statement)) {
		return [
			{
				name: statement.name?.text ?? "default",
				kind: "class",
				exportType,
				line,
			},
		];
	}
	if (ts.isTypeAliasDeclaration(statement)) {
		return [{ name: statement.name.text, kind: "type", exportType, line }];
	}
	if (ts.isInterfaceDeclaration(statement)) {
		return [{ name: statement.name.text, kind: "interface", exportType, line }];
	}
	if (ts.isEnumDeclaration(statement)) {
		return [{ name: statement.name.text, kind: "enum", exportType, line }];
	}
	return [];
}

function kindFromDefaultExpression(
	expression: ts.Expression,
	declarations: Map<string, ConcreteExportKind>
): ConcreteExportKind {
	if (ts.isIdentifier(expression)) {
		return declarations.get(expression.text) ?? "variable";
	}
	if (ts.isClassExpression(expression)) {
		return "class";
	}
	if (ts.isFunctionExpression(expression) || ts.isArrowFunction(expression)) {
		return "function";
	}
	return "variable";
}

function candidateFromExportAssignment(
	sourceFile: ts.SourceFile,
	statement: ts.ExportAssignment,
	declarations: Map<string, ConcreteExportKind>
): ExportCandidate | null {
	if (statement.isExportEquals) {
		return null;
	}
	const expression = statement.expression;
	return {
		name: ts.isIdentifier(expression) ? expression.text : "default",
		kind: kindFromDefaultExpression(expression, declarations),
		exportType: "default",
		line: lineOf(sourceFile, statement),
	};
}

function candidatesFromExportDeclaration(
	sourceFile: ts.SourceFile,
	statement: ts.ExportDeclaration,
	declarations: Map<string, ConcreteExportKind>
): ExportCandidate[] {
	if (
		statement.moduleSpecifier ||
		!statement.exportClause ||
		!ts.isNamedExports(statement.exportClause)
	) {
		return [];
	}
	const line = lineOf(sourceFile, statement);
	return statement.exportClause.elements.map((element) => {
		const localName = element.propertyName?.text ?? element.name.text;
		const exportedName = element.name.text;
		const isDefault = exportedName === "default";
		const fallbackKind: ConcreteExportKind =
			element.isTypeOnly || statement.isTypeOnly ? "type" : "variable";
		return {
			name: exportedName,
			kind: declarations.get(localName) ?? fallbackKind,
			exportType: isDefault ? "default" : "named",
			line,
		};
	});
}

function collectExportCandidates(sourceFile: ts.SourceFile): ExportCandidate[] {
	const declarations = collectDeclarationKinds(sourceFile);
	const candidates: ExportCandidate[] = [];
	for (const statement of sourceFile.statements) {
		candidates.push(...candidateFromExportedDeclaration(sourceFile, statement));
		if (ts.isExportAssignment(statement)) {
			const candidate = candidateFromExportAssignment(
				sourceFile,
				statement,
				declarations
			);
			if (candidate) {
				candidates.push(candidate);
			}
			continue;
		}
		if (ts.isExportDeclaration(statement)) {
			candidates.push(
				...candidatesFromExportDeclaration(sourceFile, statement, declarations)
			);
		}
	}
	return candidates.sort(
		(a, b) => a.line - b.line || a.name.localeCompare(b.name)
	);
}

function summarizePrimary(candidates: ExportCandidate[]): PrimaryExport {
	if (candidates.length === 0) {
		return { name: null, kind: "unknown", line: 0 };
	}
	const kinds = new Set(candidates.map((candidate) => candidate.kind));
	const [first] = candidates;
	return {
		name: first?.name ?? null,
		kind: kinds.size === 1 ? (first?.kind ?? "unknown") : "mixed",
		line: first?.line ?? 0,
	};
}

function selectPrimaryExport(
	sourceFile: ts.SourceFile,
	filePath: string
): PrimaryExport {
	const candidates = collectExportCandidates(sourceFile);
	const defaults = candidates.filter(
		(candidate) => candidate.exportType === "default"
	);
	if (defaults.length > 0) {
		return summarizePrimary(defaults);
	}

	const { stem } = stripSourceExtension(filePath);
	const basenameKey = canonicalName(stem);
	const basenameMatches = candidates.filter(
		(candidate) => canonicalName(candidate.name) === basenameKey
	);
	if (basenameMatches.length > 0) {
		return summarizePrimary(basenameMatches);
	}

	const firstLine = candidates[0]?.line;
	if (firstLine === undefined) {
		return summarizePrimary([]);
	}
	return summarizePrimary(
		candidates.filter((candidate) => candidate.line === firstLine)
	);
}

function isCasingJustified(
	casing: DetectedFilenameCasing,
	kind: PrimaryExportKind
): boolean {
	if (casing === "PascalCase") {
		return kind === "class" || kind === "interface";
	}
	if (casing === "camelCase") {
		return kind === "function" || kind === "variable" || kind === "type";
	}
	return false;
}

function getCandidateFiles(
	graph: DependencyGraph,
	options: NamingAnalysisOptions
): string[] {
	const directory = options.directory ? path.resolve(options.directory) : null;
	const files = Array.from(graph.imports.keys()).filter((file) => {
		if (!TS_JS_VUE_EXTENSIONS.test(file)) {
			return false;
		}
		if (directory && !isWithinPath(directory, file)) {
			return false;
		}
		if (options.nonSourceFiles?.has(file)) {
			return false;
		}
		return (options.includeTests ?? false) || !isTestFile(file);
	});
	return [...new Set(files)].sort();
}

function getFileNamingInfo(
	graph: DependencyGraph,
	file: string
): FileNamingInfo | null {
	return withGraphSourceFile(
		graph,
		file,
		(sourceFile): FileNamingInfo => {
			const { stem, extension } = stripSourceExtension(file);
			return {
				file,
				stem,
				extension,
				currentCasing: detectFilenameCasing(stem),
				primaryExport: selectPrimaryExport(sourceFile, file),
			};
		},
		null
	);
}

function groupByFileDirectory<T extends { file: string }>(
	items: T[]
): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const directory = path.dirname(item.file);
		const existing = groups.get(directory) ?? [];
		existing.push(item);
		groups.set(directory, existing);
	}
	return groups;
}

function findMajority(files: FileNamingInfo[]): Majority | null {
	const counts = new Map<FilenameCasing, number>(
		CASING_STYLES.map((style) => [style, 0])
	);
	for (const file of files) {
		if (file.currentCasing !== "unknown") {
			counts.set(file.currentCasing, (counts.get(file.currentCasing) ?? 0) + 1);
		}
	}
	const ranked = CASING_STYLES.map((casing) => ({
		casing,
		count: counts.get(casing) ?? 0,
	})).sort((a, b) => b.count - a.count || a.casing.localeCompare(b.casing));
	const [top, second] = ranked;
	if (!(top && top.count > 0) || top.count === second?.count) {
		return null;
	}
	return {
		casing: top.casing,
		count: top.count,
		percent: top.count / files.length,
		sampleSize: files.length,
	};
}

function isNextAppRouterConvention(file: FileNamingInfo): boolean {
	return isFrameworkConventionFile(file.file, file.stem);
}

/**
 * A leading underscore is a deliberate marker, not a casing choice — the
 * `__test-helpers` / `__fixtures__` / `__tests__` convention marks test-support
 * files that tooling matches by prefix. This repository's own
 * `package.json#files` excludes them by exactly that prefix, so renaming one to
 * satisfy a casing majority would break the pattern that keeps it unpublished.
 *
 * Surfaced while fixing #203: narrowing the convention sample to discriminating
 * stems promoted `__test-helpers.ts` into a 96%-kebab majority and advised
 * renaming it to `test-helpers.ts`.
 */
function isDeliberatelyPrefixed(file: FileNamingInfo): boolean {
	return file.stem.startsWith("_");
}

function round2(value: number): number {
	return Math.round(value * 100) / 100;
}

function toViolation(
	file: FileNamingInfo,
	majority: Majority
): NamingViolation {
	const suggestedName = `${toCasing(file.stem, majority.casing)}${
		file.extension
	}`;
	const siblingMajorityPercent = round2(majority.percent);
	const confidence = round2(Math.max(0, (majority.percent - 0.5) * 2));
	return {
		file: file.file,
		currentCasing: file.currentCasing,
		suggestedName,
		primaryExportKind: file.primaryExport.kind,
		siblingCasingMajority: majority.casing,
		siblingMajorityPercent,
		siblingMajorityCount: majority.count,
		siblingCount: 0,
		confidence,
		// The denominator is load bearing: "100% of 2" is far weaker evidence
		// than "100% of 30", and stating only a percentage hid that the sample
		// could be composed of names expressing no convention at all (#203).
		reason: `${Math.round(majority.percent * 100)}% of ${
			majority.sampleSize
		} sibling files with a distinguishable convention use ${
			majority.casing
		}; ${file.currentCasing} is not justified by a ${
			file.primaryExport.kind
		} primary export`,
	};
}

function toTargetViolation(
	file: FileNamingInfo,
	targetCasing: FilenameCasing,
	siblings: FileNamingInfo[]
): NamingViolation {
	const matchingCount = siblings.filter(
		(sibling) => toCasing(sibling.stem, targetCasing) === sibling.stem
	).length;
	const matchingPercent = round2(matchingCount / siblings.length);
	return {
		file: file.file,
		currentCasing: file.currentCasing,
		suggestedName: `${toCasing(file.stem, targetCasing)}${file.extension}`,
		primaryExportKind: file.primaryExport.kind,
		siblingCasingMajority: targetCasing,
		siblingMajorityPercent: matchingPercent,
		siblingMajorityCount: matchingCount,
		siblingCount: siblings.length,
		confidence: 1,
		reason: `Filename does not match the required ${targetCasing} casing`,
	};
}

function analyzeNaming(
	graph: DependencyGraph,
	options: NamingAnalysisOptions = {}
): NamingAnalysis {
	const minSiblings = options.minSiblings ?? DEFAULT_MIN_SIBLINGS;
	const majorityThreshold =
		options.majorityThreshold ?? DEFAULT_MAJORITY_THRESHOLD;
	const files = getCandidateFiles(graph, options)
		.map((file) => getFileNamingInfo(graph, file))
		.filter((info): info is FileNamingInfo => info !== null);
	const groups = groupByFileDirectory(files);
	const violations: NamingViolation[] = [];

	for (const group of groups.values()) {
		const namingCandidates = group.filter(
			(file) =>
				!(isNextAppRouterConvention(file) || isDeliberatelyPrefixed(file))
		);
		if (options.case) {
			for (const file of namingCandidates) {
				if (toCasing(file.stem, options.case) === file.stem) {
					continue;
				}
				violations.push(
					toTargetViolation(file, options.case, namingCandidates)
				);
			}
			continue;
		}
		// Infer the convention only from stems that can express one (#203). A
		// single-word stem conforms to every convention, so it neither votes for
		// a majority nor can be indicted by one.
		const discriminating = namingCandidates.filter(discriminatesCasing);
		if (discriminating.length < minSiblings) {
			continue;
		}
		const majority = findMajority(discriminating);
		if (!majority || majority.percent < majorityThreshold) {
			continue;
		}
		for (const file of discriminating) {
			if (
				file.currentCasing === majority.casing ||
				isCasingJustified(file.currentCasing, file.primaryExport.kind)
			) {
				continue;
			}
			const violation = toViolation(file, majority);
			if (path.basename(file.file) === violation.suggestedName) {
				continue;
			}
			violations.push({
				...violation,
				siblingCount: discriminating.length,
			});
		}
	}

	return {
		violations: violations.sort((a, b) => a.file.localeCompare(b.file)),
		totalFiles: files.length,
		totalDirectories: groups.size,
	};
}

function relativizeViolation(
	violation: NamingViolation,
	baseDir: string
): NamingViolation {
	return {
		...violation,
		file: toRelativePath(baseDir, violation.file),
	};
}

export function findNamingViolations(
	graph: DependencyGraph,
	options: NamingAnalysisOptions = {}
): NamingViolation[] {
	return analyzeNaming(graph, options).violations;
}

export const buildNamingReport = createProjectReportBuilder(
	buildNamingReportWithContext,
	(options) => options.workspace
);

/** Internal composition seam; keeps naming's source policies on prepared graphs. */
export async function buildNamingReportWithContext(
	options: NamingOptions,
	{ graphs }: ProjectGraphContext,
	prepared?: {
		graph: DependencyGraph;
		classifiers: Awaited<ReturnType<typeof createSourceGraphClassifiers>>;
	}
): Promise<NamingReport> {
	const reportDirectory = path.resolve(options.directory);
	const frameworkClassifier =
		prepared?.classifiers.framework ??
		(await createFrameworkGeneratedArtifactClassifier(
			graphs.map(({ tsconfigPath: configPath }) => configPath)
		));
	const preparedGraph = prepareSourceGraphs(
		{
			graph:
				prepared?.graph ??
				mergeDependencyGraphs(graphs.map(({ graph: itemGraph }) => itemGraph)),
			nonSourceCoverage: "classified",
		},
		{ framework: frameworkClassifier }
	);
	const graph = preparedGraph.graph;
	const minSiblings = options.minSiblings ?? DEFAULT_MIN_SIBLINGS;
	const majorityThreshold =
		options.majorityThreshold ?? DEFAULT_MAJORITY_THRESHOLD;
	// A gitignored build directory is not a naming convention anyone maintains,
	// and its filenames would otherwise vote in the sibling majority (#202).
	const nonSourceClassifier = options.includeIgnored
		? undefined
		: (prepared?.classifiers.nonSource ??
			(await createNonSourceClassifier(
				[...graph.imports.keys()],
				reportDirectory
			)));
	const analysis = analyzeNaming(graph, {
		directory: reportDirectory,
		minSiblings,
		majorityThreshold,
		case: options.case,
		includeTests: options.includeTests,
		nonSourceFiles: new Set(
			(nonSourceClassifier?.excluded ?? []).map(({ file }) => file)
		),
	});
	const warnings: string[] =
		options.case && options.majorityThreshold !== undefined
			? [TARGET_CASE_THRESHOLD_WARNING]
			: [];
	if (preparedGraph.excludedFrameworkGeneratedFiles.length > 0) {
		warnings.push(
			generatedArtifactWarning(
				preparedGraph.excludedFrameworkGeneratedFiles.length
			)
		);
	}
	if (nonSourceClassifier && nonSourceClassifier.excluded.length > 0) {
		warnings.push(nonSourceWarning(nonSourceClassifier.excluded));
	}

	return {
		schemaVersion: NAMING_SCHEMA_VERSION,
		directory: toRelativePath(process.cwd(), reportDirectory),
		generatedAt: new Date().toISOString(),
		warnings,
		excludedGeneratedFiles: preparedGraph.excludedFrameworkGeneratedFiles.map(
			({ file }) => toRelativePath(reportDirectory, file)
		),
		findings: analysis.violations.map((violation) =>
			relativizeViolation(violation, reportDirectory)
		),
		summary: {
			totalFindings: analysis.violations.length,
			filesTouched: 0,
			totalFiles: analysis.totalFiles,
			excludedGeneratedFileCount:
				preparedGraph.excludedFrameworkGeneratedFiles.length,
			totalDirectories: analysis.totalDirectories,
			minSiblings,
			majorityThreshold,
			case: options.case,
			includeTests: options.includeTests ?? false,
		},
	};
}

export function formatNamingReport(report: NamingReport): string {
	const rule = report.summary.case
		? `target casing ${report.summary.case}`
		: `min siblings ${report.summary.minSiblings}, majority threshold ${report.summary.majorityThreshold}`;
	const lines = [
		`Naming Report (${report.directory})`,
		`Summary: ${report.summary.totalFindings} finding(s), ${report.summary.filesTouched} files touched`,
		`Rules: ${rule}`,
		"",
	];
	if (report.warnings.length > 0) {
		lines.push("Warnings:");
		for (const warning of report.warnings) {
			lines.push(`  - ${warning}`);
		}
		lines.push("");
	}
	const groups = groupByFileDirectory(report.findings);
	if (report.findings.length === 0) {
		lines.push("No naming convention outliers found.");
		return `${lines.join("\n")}\n`;
	}

	for (const [directory, violations] of groups) {
		lines.push(`${directory}`);
		for (const violation of violations) {
			lines.push(
				`  - ${path.basename(violation.file)} -> ${violation.suggestedName} (${violation.currentCasing}, ${violation.primaryExportKind}; sibling majority ${violation.siblingCasingMajority} ${Math.round(
					violation.siblingMajorityPercent * 100
				)}%)`
			);
		}
		lines.push("");
	}
	return `${lines.join("\n")}\n`;
}

export interface NamingFixResult {
	dryRun: boolean;
	success: boolean;
	report: NamingReport;
	renames: Array<{ from: string; to: string }>;
	rolledBack: boolean;
	worktreeDirtyRollbackDisabled: boolean;
	errors: string[];
}

export async function applyNamingFix(
	options: NamingOptions
): Promise<NamingFixResult> {
	const reportDirectory = path.resolve(options.directory);
	const context = requireProjectGraphContext({
		project: options.project,
		searchPath: reportDirectory,
		workspace: options.workspace,
	});
	const project = context.loadProject(reportDirectory);
	return applyNamingFixWithContext(options, {
		...(await context.buildGraphs()),
		project,
	});
}

/** Internal apply seam; guards and mutation orchestration remain owned here. */
export async function applyNamingFixWithContext(
	options: NamingOptions,
	context: ProjectGraphContext & { project: ProjectConfig }
): Promise<NamingFixResult> {
	const { runMutation } = await import("../core/mutation-pipeline.ts");

	const reportDirectory = path.resolve(options.directory);
	const { project } = context;
	const report = await buildNamingReportWithContext(options, context);

	const emptyResult: NamingFixResult = {
		dryRun: options.dryRun ?? false,
		success: true,
		report,
		renames: [],
		rolledBack: false,
		worktreeDirtyRollbackDisabled: false,
		errors: [],
	};

	if (report.findings.length === 0) {
		return emptyResult;
	}

	const computedRenames = report.findings.map((v) => {
		const oldAbs = path.resolve(reportDirectory, v.file);
		return {
			from: oldAbs,
			to: path.join(path.dirname(oldAbs), v.suggestedName),
		};
	});

	if (options.dryRun) {
		return { ...emptyResult, dryRun: true, renames: computedRenames };
	}

	const guard = await checkRollbackSafeWorktree(reportDirectory, {
		force: options.force,
		dryRun: false,
	});
	if (guard.blocked) {
		return {
			...emptyResult,
			success: false,
			renames: computedRenames,
			errors: [
				"Error: working tree has uncommitted changes. Commit or stash your changes first, or rerun with --force to proceed anyway.",
			],
		};
	}

	const session = await MoveSession.create(project, false);
	const importerFiles = new Set<string>();
	const attemptedRenames: typeof computedRenames = [];
	const outcome = await runMutation(
		{
			apply: async () => {
				const errors: string[] = [];
				let filesTouched = 0;
				for (const { from: oldAbs, to: newAbs } of computedRenames) {
					const result = await session.move(oldAbs, newAbs, {
						retainApplyResult: (plannedResult) => {
							attemptedRenames.push({ from: oldAbs, to: newAbs });
							for (const ref of plannedResult.updatedReferences) {
								if (ref.file !== oldAbs && ref.file !== newAbs) {
									importerFiles.add(ref.file);
								}
							}
						},
					});
					if (result.success) {
						filesTouched++;
						continue;
					}
					for (const error of result.errors) {
						errors.push(
							`${path.relative(reportDirectory, oldAbs)}: ${error.message}`
						);
					}
				}
				return { errors, filesTouched };
			},
			dryRun: false,
			force: options.force ?? false,
			guardDir: reportDirectory,
			isApplySuccessful: (result) => result.errors.length === 0,
			journalEnabled: false,
			operation: "naming",
			project,
			rollbackRequiresApplySuccess: false,
			rollbackStrategy: async () => {
				await rollbackMoves(project.rootDir, attemptedRenames, importerFiles);
				return true;
			},
			translateBeforeFile: session.translateBeforeFile,
			verify: "rollback",
		},
		{ checkRollbackSafeWorktree: async () => Promise.resolve(guard) }
	);

	const delta = outcome.delta;
	if (delta && !delta.success) {
		const reason =
			delta.verificationException ??
			(delta.verificationIncomplete
				? "type checking did not complete"
				: "type checking introduced new errors");
		const recovery = outcome.worktreeDirtyRollbackDisabled
			? "rollback was disabled (--force on dirty tree)"
			: "automatic rollback could not restore the changed files";
		return {
			dryRun: false,
			success: false,
			report,
			renames: computedRenames,
			rolledBack: outcome.rolledBack,
			worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
			errors: [
				outcome.rolledBack
					? `naming --fix rolled back because ${reason}.`
					: `naming --fix failed because ${reason}; changes remain applied because ${recovery}.`,
				...delta.newErrors,
			],
		};
	}

	const updatedReport: NamingReport = {
		...report,
		summary: {
			...report.summary,
			filesTouched: outcome.result?.filesTouched ?? 0,
		},
	};

	return {
		dryRun: false,
		success: outcome.success,
		report: updatedReport,
		renames: computedRenames,
		rolledBack: false,
		worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
		errors: outcome.result?.errors ?? [],
	};
}

export async function namingCommand(options: NamingOptions): Promise<void> {
	if (options.case && options.majorityThreshold !== undefined) {
		logger.warn(TARGET_CASE_THRESHOLD_WARNING);
	}
	if (options.fix) {
		const result = await applyNamingFix(options);
		if (options.json) {
			process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
		}
		if (!result.success) {
			for (const err of result.errors) {
				logger.error(err);
			}
			process.exitCode = 1;
			return;
		}
		if (!options.json) {
			const summary = result.dryRun
				? `Would rename ${result.renames.length} file(s) (dry run). Re-run without --dry-run to apply.`
				: `Renamed ${result.renames.length} file(s). Run \`git diff --stat\` to review.`;
			process.stdout.write(`${summary}\n`);
		}
		return;
	}

	const report = await buildNamingReport(options);
	const output = options.json
		? `${JSON.stringify(report, null, 2)}\n`
		: formatNamingReport(report);
	process.stdout.write(output);

	if (options.verbose && !options.json) {
		logger.info(`Scanned ${report.summary.totalFiles} files`);
	}
}
