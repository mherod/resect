import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { type DependencyGraph, getGraphSyntaxFile } from "../core/graph.ts";
import { isWithinPath } from "../core/path-utils.ts";
import { createProgram } from "../core/project.ts";
import type { WorkspaceReportContext } from "../core/project-context.ts";
import { scanMockCalls } from "../core/scanner.ts";
import { hashPlannedContent } from "../core/text-changes.ts";
import { comparePaths } from "../core/workspace-coverage.ts";
import type { ModuleReference } from "../types/graph.ts";
import type {
	MockCleanupSkipped,
	UnknownMockTarget,
} from "../types/mock-cleanup.ts";

type Call = ReturnType<typeof scanMockCalls>[number];
type Exports = Set<string> | string;
interface Candidate {
	file: string;
	call: Call;
	reference?: ModuleReference;
	reason?: string;
}

function fingerprints() {
	const hashes = new Map<string, string>();
	return {
		record(file: string, expected?: string) {
			const content = readFileSync(file, "utf8");
			if (expected !== undefined && content !== expected) {
				throw new Error(`Source changed during analysis: ${file}`);
			}
			const hash = hashPlannedContent(content);
			if (hashes.has(file) && hashes.get(file) !== hash) {
				throw new Error(`Unstable workspace input: ${file}`);
			}
			hashes.set(file, hash);
		},
		snapshot: () =>
			hashPlannedContent(
				JSON.stringify([...hashes].sort(([a], [b]) => comparePaths(a, b)))
			),
		validateInputs: async () => {
			for (const [file, hash] of hashes) {
				if (hashPlannedContent(readFileSync(file, "utf8")) !== hash) {
					throw new Error(`Stale workspace input: ${file}`);
				}
			}
		},
	};
}

function hasParseErrors(source: ts.SourceFile): boolean {
	return (
		"parseDiagnostics" in source &&
		Array.isArray(source.parseDiagnostics) &&
		source.parseDiagnostics.length > 0
	);
}

function knownSources(context: WorkspaceReportContext) {
	const sources = new Map<string, DependencyGraph[]>();
	for (const { graph } of context.graphs) {
		for (const file of graph.imports.keys()) {
			if (!context.scannedSources.has(file)) {
				continue;
			}
			const owners = sources.get(file) ?? [];
			owners.push(graph);
			sources.set(file, owners);
		}
	}
	return sources;
}

function location(site: { line: number; column: number }) {
	return `${site.line}:${site.column}`;
}

function findMocks(
	context: WorkspaceReportContext,
	sources: Map<string, DependencyGraph[]>,
	inputs: ReturnType<typeof fingerprints>
): Candidate[] {
	const candidates: Candidate[] = [];
	for (const file of [...sources.keys()].sort(comparePaths)) {
		const owners = sources.get(file);
		const primary = owners?.[0];
		if (
			!(owners && primary && isWithinPath(context.coverage.reportRoot, file))
		) {
			continue;
		}
		const source = getGraphSyntaxFile(primary, file);
		if (!source) {
			throw new Error(`Unreadable mock source: ${file}`);
		}
		const calls = scanMockCalls(source);
		if (!calls.length) {
			continue;
		}
		inputs.record(file, source.text);
		const references = owners.map(
			(graph) =>
				new Map(
					(graph.imports.get(file) ?? [])
						.filter((ref) => ref.type === "jest-mock")
						.map((ref) => [location(ref), ref])
				)
		);
		for (const call of calls) {
			const matches = references.map((refs) => refs.get(location(call)));
			const reference = matches[0];
			let reason: string | undefined;
			if (hasParseErrors(source)) {
				reason = "Mock source has syntax errors";
			} else if (!context.ownerOf(file) || realpathSync(file) !== file) {
				reason = "Mock file has no unambiguous package owner";
			} else if (
				!reference ||
				matches.some((ref) => ref?.specifier !== call.specifier)
			) {
				reason = "Mock target is unresolved in a selected configuration";
			} else if (
				matches.some((ref) => ref?.resolvedPath !== reference.resolvedPath)
			) {
				reason = "Selected configurations resolve different mock targets";
			}
			candidates.push({ file, call, reference, reason });
		}
	}
	return candidates;
}

/** The ESM symbol table alone cannot prove absence on a dynamic CommonJS object. */
function usesCommonJsExports(node: ts.Node): boolean {
	if (ts.isExportAssignment(node) && node.isExportEquals) {
		return true;
	}
	if (ts.isIdentifier(node) && node.text === "exports") {
		const parent = node.parent;
		if (!(ts.isPropertyAccessExpression(parent) && parent.name === node)) {
			return true;
		}
		return (
			ts.isIdentifier(parent.expression) && parent.expression.text === "module"
		);
	}
	if (
		ts.isElementAccessExpression(node) &&
		ts.isIdentifier(node.expression) &&
		node.expression.text === "module"
	) {
		return true;
	}
	return ts.forEachChild(node, usesCommonJsExports) ?? false;
}

function ensureModule(
	program: ts.Program,
	source: ts.SourceFile,
	selected: Set<string>,
	inputs: ReturnType<typeof fingerprints>,
	visited: Set<string>
) {
	if (visited.has(source.fileName)) {
		return;
	}
	visited.add(source.fileName);
	if (
		!selected.has(source.fileName) ||
		source.isDeclarationFile ||
		!ts.isExternalModule(source) ||
		hasParseErrors(source)
	) {
		throw new Error(
			`No reliable module export information for ${source.fileName}`
		);
	}
	inputs.record(source.fileName, source.text);
	const checker = program.getTypeChecker();
	for (const statement of source.statements) {
		if (usesCommonJsExports(statement)) {
			throw new Error("Dynamic CommonJS exports are not supported");
		}
		if (!(ts.isExportDeclaration(statement) && statement.moduleSpecifier)) {
			continue;
		}
		const target = checker
			.getSymbolAtLocation(statement.moduleSpecifier)
			?.declarations?.find(ts.isSourceFile);
		if (!target) {
			throw new Error(`Unresolved re-export in ${source.fileName}`);
		}
		ensureModule(program, target, selected, inputs, visited);
	}
}

function targetNames(
	program: ts.Program,
	target: string,
	selected: Set<string>,
	inputs: ReturnType<typeof fingerprints>
): Exports {
	try {
		const source = program.getSourceFile(target);
		if (!source || realpathSync(target) !== target) {
			return "Target is missing or aliased";
		}
		ensureModule(program, source, selected, inputs, new Set());
		const checker = program.getTypeChecker();
		const symbol = checker.getSymbolAtLocation(source);
		if (!symbol) {
			return "Target has no module symbol";
		}
		return new Set(
			checker.getExportsOfModule(symbol).map((item) => item.getName())
		);
	} catch (error) {
		return String(error);
	}
}

/** Keep a checker only for the current configuration. Only names and input hashes escape. */
function resolveExports(
	context: WorkspaceReportContext,
	candidates: Candidate[],
	selected: Set<string>,
	inputs: ReturnType<typeof fingerprints>
) {
	const targets = new Set<string>();
	for (const candidate of candidates) {
		if (!candidate.reason && candidate.reference) {
			targets.add(candidate.reference.resolvedPath);
		}
	}
	const receipts = new Map<string, Exports>();
	const projects = new Map(
		context.projects.map((project) => [project.tsconfigPath, project])
	);
	for (const { graph, tsconfigPath } of context.graphs) {
		const project = projects.get(tsconfigPath);
		const files = [...targets].filter((file) => graph.imports.has(file));
		if (!(project && files.length)) {
			continue;
		}
		try {
			const program = createProgram(project, files);
			for (const file of files) {
				const previous = receipts.get(file);
				if (typeof previous === "string") {
					continue;
				}
				const result = targetNames(program, file, selected, inputs);
				if (
					previous &&
					typeof result !== "string" &&
					(result.size !== previous.size ||
						[...result].some((name) => !previous.has(name)))
				) {
					receipts.set(
						file,
						"Selected configurations disagree on target exports"
					);
				} else {
					receipts.set(file, result);
				}
			}
		} catch (error) {
			for (const file of files) {
				receipts.set(file, String(error));
			}
		}
	}
	return receipts;
}

export function workspaceMockEvidence(context: WorkspaceReportContext) {
	const inputs = fingerprints();
	const sources = knownSources(context);
	const candidates = findMocks(context, sources, inputs);
	const exports = resolveExports(
		context,
		candidates,
		new Set(sources.keys()),
		inputs
	);
	const unknown: UnknownMockTarget[] = [];
	const skipped: MockCleanupSkipped[] = [];
	const imports = new Map<string, ModuleReference[]>();
	for (const { file, call, reference, reason } of candidates) {
		const names = reference && exports.get(reference.resolvedPath);
		if (reason || !reference || !names || typeof names === "string") {
			unknown.push({
				mockFile: file,
				specifier: call.specifier,
				line: call.line,
				column: call.column,
				reason:
					reason ??
					(typeof names === "string"
						? names
						: "Target is outside the scanned configurations"),
			});
			if (call.skip) {
				skipped.push({
					type: "mock-cleanup-skipped",
					mockFile: file,
					specifier: call.specifier,
					targetFile: reference?.resolvedPath ?? "",
					...call.skip,
				});
			}
			continue;
		}
		const group = imports.get(file) ?? [];
		// Use the freshly parsed factory ranges. Resolution comes from all owning graphs.
		group.push({
			...reference,
			mockFactorySkip: call.skip,
			factoryEntries: call.entries,
		});
		imports.set(file, group);
	}
	for (const config of context.coverage.configs) {
		if (config.status === "scanned") {
			inputs.record(config.path);
		}
	}
	for (const pkg of context.coverage.packages) {
		if (pkg.status === "scanned" && existsSync(pkg.manifest)) {
			inputs.record(pkg.manifest);
		}
	}
	if (context.workspaceRoot) {
		for (const name of ["package.json", "pnpm-workspace.yaml"]) {
			const file = path.join(context.workspaceRoot, name);
			if (existsSync(file)) {
				inputs.record(file);
			}
		}
	}
	return {
		imports,
		skipped,
		unknown,
		totalMocks: candidates.length,
		workspaceSnapshot: inputs.snapshot(),
		validateInputs: inputs.validateInputs,
		names(target: string) {
			const names = exports.get(target);
			if (!(names instanceof Set)) {
				throw new Error(`Missing export evidence for ${target}`);
			}
			return names;
		},
	};
}
