import ts from "typescript";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import { isAnalysisWorkerContext } from "./analysis-context.ts";
import { hasModifier } from "./ast-utils.ts";
import { TS_JS_EXTENSIONS } from "./constants.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import { loadProjectDirect } from "./project.ts";
import { MUTATION_SYNTAX_BATCH_SIZE } from "./project-scale.ts";
import {
	createResolutionContext,
	matchesConfiguredPathAlias,
	normalizePath,
	type ResolutionContext,
	resolveModuleSpecifier,
} from "./resolver.ts";
import { getModuleUsage, type ModuleUsage } from "./scanner.ts";
import { createFileScopeLanguageService } from "./source-file.ts";
import { detachText, hashPlannedContent } from "./text-changes.ts";

export interface PropagationRefusal extends RenameRefusal {
	file: string;
}

export interface ModuleNameBinding {
	imported: string;
	local: string;
	explicitAlias: boolean;
	start: number;
	end: number;
	localStart: number;
}

export interface PropagationModuleUsage {
	file: string;
	target: string;
	type: ModuleUsage["type"];
	specifier: string;
	line: number;
	bindings: ModuleNameBinding[];
	nested: boolean;
}

export interface PropagationExport {
	name: string;
	local: string;
	start: number;
	end: number;
	explicitAlias: boolean;
	kind: "declaration" | "local" | "reexport" | "namespace" | "default";
}

export interface PropagationSource {
	file: string;
	hash: string;
	declarations: { name: string; position: number; imported: boolean }[];
	exports: PropagationExport[];
	usages: PropagationModuleUsage[];
	resolutions: PropagationResolution[];
	ambient: boolean;
}

export interface PropagationResolution {
	file: string;
	specifier: string;
	kind: "resolved" | "external" | "asset";
	target?: string;
}

export interface PropagationInventory {
	sources: Map<string, PropagationSource>;
	consumers: Map<string, PropagationModuleUsage[]>;
	resolutions: PropagationResolution[];
	configSnapshot: string;
	errors: PropagationRefusal[];
}

export interface PropagationScope {
	tsconfigPath: string;
	configSnapshot: string;
	resolutions: PropagationInventory["resolutions"];
}

export interface PropagationInput {
	file: string;
	expectedHash: string;
}

/** Reload through the configuration owner to detect changed membership or
 * inherited compiler settings before applying a complete-coverage plan. */
export function propagationConfigSnapshot(current: ProjectConfig): string {
	return JSON.stringify({
		files: current.files.map(normalizePath).sort(),
		options: current.compilerOptions,
	});
}

/** Check every coverage input before the first write, not only changed files.
 * Re-resolve edges rather than treating journal-created directories as stale. */
export async function validatePropagationInputs(
	inputs: PropagationInput[],
	scope: PropagationScope
): Promise<PropagationRefusal | undefined> {
	const stale = (file: string, message: string): PropagationRefusal => ({
		file,
		code: "StaleSource",
		message,
	});
	for (const input of inputs) {
		try {
			if (
				hashPlannedContent(await getRuntime().fs.readFile(input.file)) !==
				input.expectedHash
			) {
				return stale(
					input.file,
					"Source changed after propagation planning; re-run against the current project."
				);
			}
		} catch (error) {
			return stale(
				input.file,
				`A source required by the plan is unavailable: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}
	let current: ProjectConfig;
	try {
		current = loadProjectDirect(scope.tsconfigPath);
		if (propagationConfigSnapshot(current) !== scope.configSnapshot) {
			return stale(
				scope.tsconfigPath,
				"Project membership or compiler settings changed after propagation planning."
			);
		}
	} catch (error) {
		return stale(
			scope.tsconfigPath,
			`Project configuration changed after planning: ${error instanceof Error ? error.message : String(error)}`
		);
	}
	const context = createResolutionContext(current);
	for (const probe of scope.resolutions) {
		const resolved = resolveModuleSpecifier(
			probe.specifier,
			probe.file,
			current,
			context
		);
		const target =
			resolved.kind === "resolved" || resolved.kind === "asset"
				? normalizePath(resolved.path)
				: undefined;
		if (resolved.kind !== probe.kind || target !== probe.target) {
			return stale(
				probe.file,
				`Module "${probe.specifier}" resolves differently after propagation planning.`
			);
		}
	}
	return undefined;
}

function bindingIdentifiers(name: ts.BindingName): ts.Identifier[] {
	if (ts.isIdentifier(name)) {
		return [name];
	}
	return name.elements.flatMap((element) =>
		ts.isOmittedExpression(element) ? [] : bindingIdentifiers(element.name)
	);
}

function statementBindings(statement: ts.Statement): ts.Identifier[] {
	if (ts.isVariableStatement(statement)) {
		return statement.declarationList.declarations.flatMap((declaration) =>
			bindingIdentifiers(declaration.name)
		);
	}
	if (ts.isImportDeclaration(statement)) {
		const clause = statement.importClause;
		const names = clause?.name ? [clause.name] : [];
		const bindings = clause?.namedBindings;
		if (bindings) {
			names.push(
				...(ts.isNamespaceImport(bindings)
					? [bindings.name]
					: bindings.elements.map((element) => element.name))
			);
		}
		return names;
	}
	if (
		ts.isFunctionDeclaration(statement) ||
		ts.isClassDeclaration(statement) ||
		ts.isTypeAliasDeclaration(statement) ||
		ts.isInterfaceDeclaration(statement) ||
		ts.isEnumDeclaration(statement) ||
		ts.isImportEqualsDeclaration(statement) ||
		ts.isModuleDeclaration(statement)
	) {
		return statement.name && ts.isIdentifier(statement.name)
			? [statement.name]
			: [];
	}
	return [];
}

function scanSurface(source: ts.SourceFile, result: PropagationSource): void {
	for (const statement of source.statements) {
		const names = statementBindings(statement);
		for (const name of names) {
			result.declarations.push({
				name: detachText(name.text),
				position: name.getStart(source),
				imported:
					ts.isImportDeclaration(statement) ||
					ts.isImportEqualsDeclaration(statement),
			});
			if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
				const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
				result.exports.push({
					name: isDefault ? "default" : detachText(name.text),
					local: detachText(name.text),
					start: name.getStart(source),
					end: name.getEnd(),
					explicitAlias: false,
					kind: isDefault ? "default" : "declaration",
				});
			}
		}
		if (ts.isExportDeclaration(statement) && statement.exportClause) {
			if (ts.isNamedExports(statement.exportClause)) {
				for (const element of statement.exportClause.elements) {
					result.exports.push({
						name: detachText(element.name.text),
						local: detachText((element.propertyName ?? element.name).text),
						start: element.name.getStart(source),
						end: element.name.getEnd(),
						explicitAlias: element.propertyName !== undefined,
						kind: statement.moduleSpecifier ? "reexport" : "local",
					});
				}
			} else {
				const name = statement.exportClause.name;
				result.exports.push({
					name: detachText(name.text),
					local: detachText(name.text),
					start: name.getStart(source),
					end: name.getEnd(),
					explicitAlias: true,
					kind: "namespace",
				});
			}
		}
		if (ts.isExportAssignment(statement)) {
			result.exports.push({
				name: "default",
				local: "default",
				start: statement.getStart(source),
				end: statement.getEnd(),
				explicitAlias: false,
				kind: "default",
			});
		}
	}
}

function usageBindings(
	node: ts.Node,
	source: ts.SourceFile
): ModuleNameBinding[] {
	let elements: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] = [];
	if (ts.isImportDeclaration(node)) {
		const bindings = node.importClause?.namedBindings;
		if (bindings && ts.isNamedImports(bindings)) {
			elements = bindings.elements;
		}
	} else if (
		ts.isExportDeclaration(node) &&
		node.exportClause &&
		ts.isNamedExports(node.exportClause)
	) {
		elements = node.exportClause.elements;
	}
	return elements.map((element) => {
		const original = element.propertyName ?? element.name;
		return {
			imported: detachText(original.text),
			local: detachText(element.name.text),
			explicitAlias: element.propertyName !== undefined,
			start: original.getStart(source),
			end: original.getEnd(),
			localStart: element.name.getStart(source),
		};
	});
}

function scanUsages(
	source: ts.SourceFile,
	project: ProjectConfig,
	context: ResolutionContext,
	result: PropagationSource
): PropagationRefusal | undefined {
	const visited = new Set<ts.Node>();
	const scanJSDoc = /\.(?:[cm]?js|jsx)$/u.test(source.fileName);
	const visit = (node: ts.Node): PropagationRefusal | undefined => {
		if (visited.has(node)) {
			return undefined;
		}
		visited.add(node);
		const usage = getModuleUsage(node);
		if (usage) {
			const line =
				source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
			const fail = (message: string): PropagationRefusal => ({
				file: result.file,
				code: "IncompleteCoverage",
				message: `Line ${line}: ${message}`,
			});
			if (usage.specifier) {
				const specifier = detachText(usage.specifier.text);
				const resolved = resolveModuleSpecifier(
					specifier,
					result.file,
					project,
					context
				);
				if (
					resolved.kind === "unresolvable" ||
					(resolved.kind === "external" &&
						matchesConfiguredPathAlias(specifier, project))
				) {
					return fail(
						`cannot resolve local or configured-alias module "${specifier}".`
					);
				}
				result.resolutions.push({
					file: result.file,
					specifier,
					kind: resolved.kind,
					target:
						resolved.kind === "resolved" || resolved.kind === "asset"
							? normalizePath(resolved.path)
							: undefined,
				});
				if (resolved.kind === "resolved") {
					result.usages.push({
						file: result.file,
						target: normalizePath(resolved.path),
						type: usage.type,
						specifier,
						line,
						bindings: usageBindings(node, source),
						nested:
							(ts.isImportDeclaration(node) ||
								ts.isExportDeclaration(node) ||
								ts.isImportEqualsDeclaration(node)) &&
							!ts.isSourceFile(node.parent),
					});
				}
			} else if (usage.type !== "require-resolve") {
				return fail(
					`computed ${usage.type} prevents complete module coverage.`
				);
			}
		}
		const childError = ts.forEachChild(node, visit);
		if (childError) {
			return childError;
		}
		// JSDoc type imports participate in JavaScript semantics but are not
		// ordinary forEachChild descendants. Inherited tags may repeat nodes.
		const comments = scanJSDoc ? ts.getJSDocCommentsAndTags(node) : [];
		for (const comment of comments) {
			const commentError = visit(comment);
			if (commentError) {
				return commentError;
			}
		}
		return undefined;
	};
	return visit(source);
}

async function scanPropagationSource(
	file: string,
	project: ProjectConfig,
	context: ResolutionContext
): Promise<PropagationSource | PropagationRefusal> {
	try {
		const content = await getRuntime().fs.readFile(file);
		const result: PropagationSource = {
			file,
			hash: hashPlannedContent(content),
			declarations: [],
			exports: [],
			usages: [],
			resolutions: [],
			ambient: false,
		};
		if (file.endsWith(".json") && project.compilerOptions.resolveJsonModule) {
			return result;
		}
		if (!TS_JS_EXTENSIONS.test(file)) {
			return {
				file,
				code: "IncompleteCoverage",
				message:
					"A selected project file is not supported TypeScript or JavaScript syntax.",
			};
		}
		const scope = createFileScopeLanguageService(
			file,
			content,
			project.compilerOptions
		);
		try {
			const program = scope.service.getProgram();
			const source = program?.getSourceFile(file);
			if (!(program && source)) {
				return {
					file,
					code: "IncompleteCoverage",
					message:
						"A selected project file could not be loaded for module coverage.",
				};
			}
			const diagnostic = program.getSyntacticDiagnostics(source)[0];
			if (diagnostic) {
				return {
					file,
					code: "InvalidSource",
					message: ts.flattenDiagnosticMessageText(
						diagnostic.messageText,
						"\n"
					),
				};
			}
			result.ambient = source.isDeclarationFile;
			scanSurface(source, result);
			return scanUsages(source, project, context, result) ?? result;
		} finally {
			scope.service.dispose();
		}
	} catch (error) {
		return {
			file,
			code: "IncompleteCoverage",
			message: error instanceof Error ? error.message : String(error),
		};
	}
}

/** A complete, invocation-owned module graph with exact token provenance.
 * Only plain records survive a scan; each file's compiler is disposed first. */
export async function buildPropagationInventory(
	project: ProjectConfig
): Promise<PropagationInventory> {
	const sources = new Map<string, PropagationSource>();
	const consumers = new Map<string, PropagationModuleUsage[]>();
	const errors: PropagationRefusal[] = [];
	const context = createResolutionContext(project);
	const configSnapshot = propagationConfigSnapshot(project);
	try {
		if (
			propagationConfigSnapshot(loadProjectDirect(project.tsconfigPath)) !==
			configSnapshot
		) {
			errors.push({
				file: project.tsconfigPath,
				code: "StaleSource",
				message:
					"The supplied project membership or compiler settings are stale; reload the project before propagation.",
			});
		}
	} catch (error) {
		errors.push({
			file: project.tsconfigPath,
			code: "InvalidScope",
			message: error instanceof Error ? error.message : String(error),
		});
	}
	let parsed = 0;
	for (const file of [...new Set(project.files.map(normalizePath))].sort()) {
		if (errors.length > 0) {
			break;
		}
		if (
			isAnalysisWorkerContext() &&
			typeof Bun !== "undefined" &&
			parsed++ % MUTATION_SYNTAX_BATCH_SIZE === 0
		) {
			Bun.gc(true);
		}
		const scanned = await scanPropagationSource(file, project, context);
		if ("code" in scanned) {
			errors.push(scanned);
			break;
		}
		sources.set(file, scanned);
		for (const usage of scanned.usages) {
			const incoming = consumers.get(usage.target) ?? [];
			incoming.push(usage);
			consumers.set(usage.target, incoming);
		}
	}
	const probes = new Map<string, PropagationResolution>();
	for (const source of sources.values()) {
		for (const probe of source.resolutions) {
			probes.set(`${probe.file}\0${probe.specifier}`, probe);
		}
	}
	return {
		sources,
		consumers,
		resolutions: [...probes.values()],
		configSnapshot,
		errors,
	};
}
