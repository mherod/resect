import ts from "typescript";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import { isAnalysisWorkerContext } from "./analysis-context.ts";
import { hasModifier } from "./ast-utils.ts";
import { TS_JS_EXTENSIONS } from "./constants.ts";
import type { DeclarationEntrypointProof } from "./export-liveness.ts";
import {
	type FileSystemProof,
	observeFileSystem,
	validateFileSystemProof,
} from "./filesystem-proof.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import { moduleInitializationError } from "./module-initialization.ts";
import { declarationReach } from "./package-boundary-references.ts";
import { isWithinPath } from "./path-utils.ts";
import { loadProjectDirect } from "./project.ts";
import { MUTATION_SYNTAX_BATCH_SIZE } from "./project-scale.ts";
import { includesProposedSource } from "./project-source-membership.ts";
import { createOverlayResolutionHost } from "./resolution-overlay.ts";
import {
	createResolutionContext,
	matchesConfiguredPathAlias,
	normalizePath,
	type ResolutionContext,
	resolvedModuleIdentity,
	resolveModuleSpecifier,
} from "./resolver.ts";
import { getModuleUsage, type ModuleUsage } from "./scanner.ts";
import {
	type CompilerContextProof,
	changedCompilerContext,
	createFileScopeLanguageService,
} from "./source-file.ts";
import { detachText, hashPlannedContent } from "./text-changes.ts";

export interface ModuleMutationRefusal extends RenameRefusal {
	file: string;
}

export interface ModuleNameBinding {
	imported: string;
	local: string;
	explicitAlias: boolean;
	start: number;
	end: number;
	localStart: number;
	typeOnly?: boolean;
}

export interface ModuleMutationUsage {
	file: string;
	target: string;
	start: number;
	type: ModuleUsage["type"];
	specifier: string;
	line: number;
	bindings: ModuleNameBinding[];
	nested: boolean;
	typeOnly?: boolean;
}

export interface ModuleMutationExport {
	name: string;
	local: string;
	start: number;
	end: number;
	explicitAlias: boolean;
	kind: "declaration" | "local" | "reexport" | "namespace" | "default";
}

export interface ModuleMutationSource {
	file: string;
	hash: string;
	declarations: { name: string; position: number; imported: boolean }[];
	exports: ModuleMutationExport[];
	usages: ModuleMutationUsage[];
	resolutions: ModuleMutationResolution[];
	ambient: boolean;
	initializationError?: string;
}

export interface ModuleMutationResolution {
	file: string;
	specifier: string;
	kind: "resolved" | "external" | "asset";
	target?: string;
	type?: ModuleUsage["type"];
	typeOnly?: boolean;
	identity?: string;
	resolutionMode?: ts.ResolutionMode;
}

export interface ModuleMutationInventory {
	sources: Map<string, ModuleMutationSource>;
	consumers: Map<string, ModuleMutationUsage[]>;
	resolutions: ModuleMutationResolution[];
	configSnapshot: string;
	errors: ModuleMutationRefusal[];
}

export interface ModuleMutationScope {
	tsconfigPath: string;
	configSnapshot: string;
	resolutions: ModuleMutationInventory["resolutions"];
	operation?: string;
	filesystem?: FileSystemProof;
	compilerContext?: CompilerContextProof;
	createdSources?: string[];
	removedSources?: string[];
	plannedResolutions?: ModuleMutationResolution[];
	declarationEntrypoints?: DeclarationEntrypointProof;
}

export interface ModuleMutationInput {
	file: string;
	expectedHash: string;
}

/** Capture the same complete source/configuration proof for edit and relocation plans. */
export function moduleMutationProof(
	project: ProjectConfig,
	inventory: ModuleMutationInventory,
	operation: string
): { inputs: ModuleMutationInput[]; scope: ModuleMutationScope } {
	return {
		inputs: [...inventory.sources.values()].map((source) => ({
			file: source.file,
			expectedHash: source.hash,
		})),
		scope: {
			tsconfigPath: project.tsconfigPath,
			configSnapshot: inventory.configSnapshot,
			resolutions: inventory.resolutions,
			...(operation === "propagation" ? {} : { operation }),
		},
	};
}

/** Merge compiler reads with the source inventory without accepting mixed snapshots. */
export function mergeModuleMutationInputs(
	inputs: ModuleMutationInput[],
	typedInputs: ModuleMutationInput[],
	operation: string
): ModuleMutationInput[] | ModuleMutationRefusal {
	const merged = new Map(inputs.map((input) => [input.file, input]));
	for (const input of typedInputs) {
		const previous = merged.get(input.file);
		if (previous && previous.expectedHash !== input.expectedHash) {
			return {
				file: input.file,
				code: "StaleSource",
				message: `A typed dependency changed during ${operation} planning.`,
			};
		}
		merged.set(input.file, input);
	}
	return [...merged.values()];
}

/** Explicit static consumers need one known public identity for each named binding. */
export function unresolvedStaticBinding(
	source: ModuleMutationSource,
	names: Iterable<string>
): string | undefined {
	for (const name of names) {
		if (
			name !== "*" &&
			source.exports.filter((entry) => entry.name === name).length !== 1
		) {
			return name;
		}
	}
	return undefined;
}

/** A complete plan cannot follow required local edges beyond its declared inputs. */
export function outsideModuleInputs(
	inventory: ModuleMutationInventory
): ModuleMutationRefusal[] {
	const errors: ModuleMutationRefusal[] = [];
	for (const member of inventory.sources.values()) {
		for (const usage of member.usages) {
			if (
				usage.type !== "require-resolve" &&
				!inventory.sources.has(usage.target)
			) {
				errors.push({
					file: member.file,
					code: "IncompleteCoverage",
					message: `Line ${usage.line}: local module "${usage.specifier}" resolves outside the selected project, so its consumer chain cannot be proven complete.`,
				});
			}
		}
	}
	return errors;
}

/** Reload through the configuration owner to detect changed membership or
 * inherited compiler settings before applying a complete-coverage plan. */
export function moduleMutationConfigSnapshot(current: ProjectConfig): string {
	return JSON.stringify({
		files: current.files.map(normalizePath).sort(),
		options: current.compilerOptions,
	});
}

/** Check every coverage input before the first write, not only changed files.
 * Re-resolve edges rather than treating journal-created directories as stale. */
export async function validateModuleMutationInputs(
	inputs: ModuleMutationInput[],
	scope: ModuleMutationScope,
	resolutionOverlay?: ReadonlyMap<string, string | null>
): Promise<ModuleMutationRefusal | undefined> {
	if (scope.filesystem) {
		const changed = await validateFileSystemProof(scope.filesystem);
		if (changed) {
			return changed;
		}
	}
	const stale = (file: string, message: string): ModuleMutationRefusal => ({
		file,
		code: "StaleSource",
		message,
	});
	if (scope.compilerContext) {
		try {
			const changed = changedCompilerContext(scope.compilerContext);
			if (changed) {
				return stale(
					changed,
					"Required compiler input or type resolution changed after planning."
				);
			}
		} catch (error) {
			return stale(
				scope.tsconfigPath,
				`Required compiler context is unavailable: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}
	for (const input of inputs) {
		try {
			if (
				hashPlannedContent(await getRuntime().fs.readFile(input.file)) !==
				input.expectedHash
			) {
				return stale(
					input.file,
					`Source changed after ${scope.operation ?? "propagation"} planning; re-run against the current project.`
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
		if (moduleMutationConfigSnapshot(current) !== scope.configSnapshot) {
			return stale(
				scope.tsconfigPath,
				`Project membership or compiler settings changed after ${scope.operation ?? "propagation"} planning.`
			);
		}
	} catch (error) {
		return stale(
			scope.tsconfigPath,
			`Project configuration changed after planning: ${error instanceof Error ? error.message : String(error)}`
		);
	}
	if (scope.declarationEntrypoints) {
		try {
			const { evaluateDeclarationEntrypoints } = await import(
				"./export-liveness.ts"
			);
			const expected = scope.declarationEntrypoints;
			const actual = await evaluateDeclarationEntrypoints(
				expected.file,
				current,
				expected.entrypointGlobs
			);
			if (actual.proof.fingerprint !== expected.fingerprint) {
				return stale(
					expected.file,
					"Entrypoint protection changed after deletion planning."
				);
			}
		} catch (error) {
			return stale(
				scope.tsconfigPath,
				`Entrypoint proof is unavailable: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}
	const contexts = [
		{
			probes: scope.resolutions,
			context: createResolutionContext(
				current,
				resolutionOverlay && createOverlayResolutionHost(resolutionOverlay)
			),
		},
	];
	if (scope.plannedResolutions) {
		const overlay = new Map(resolutionOverlay);
		for (const file of scope.createdSources ?? []) {
			overlay.set(file, "");
		}
		for (const file of scope.removedSources ?? []) {
			overlay.set(file, null);
		}
		contexts.push({
			probes: scope.plannedResolutions,
			context: createResolutionContext(
				current,
				createOverlayResolutionHost(overlay)
			),
		});
	}
	for (const { probes, context } of contexts) {
		for (const probe of probes) {
			const resolved = resolveModuleSpecifier(
				probe.specifier,
				probe.file,
				current,
				context,
				probe.resolutionMode
			);
			const target =
				resolved.kind === "resolved" || resolved.kind === "asset"
					? normalizePath(resolved.path)
					: undefined;
			if (
				resolved.kind !== probe.kind ||
				target !== probe.target ||
				(probe.identity !== undefined &&
					resolvedModuleIdentity(
						probe.specifier,
						probe.file,
						current,
						context,
						probe.resolutionMode
					) !== probe.identity)
			) {
				return stale(
					probe.file,
					`Module "${probe.specifier}" resolves differently after ${scope.operation ?? "propagation"} planning.`
				);
			}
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

function scanSurface(
	source: ts.SourceFile,
	result: ModuleMutationSource
): void {
	for (const statement of source.statements) {
		const names = statementBindings(statement);
		if (
			names.length === 0 &&
			hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
		) {
			result.exports.push({
				name: "default",
				local: "",
				start: statement.getStart(source),
				end: statement.getEnd(),
				explicitAlias: false,
				kind: "default",
			});
		}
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
			typeOnly:
				element.isTypeOnly ||
				(ts.isImportDeclaration(node)
					? node.importClause?.isTypeOnly === true
					: ts.isExportDeclaration(node) && node.isTypeOnly),
		};
	});
}

function scanUsages(
	source: ts.SourceFile,
	project: ProjectConfig,
	context: ResolutionContext,
	result: Pick<ModuleMutationSource, "file" | "usages" | "resolutions">
): ModuleMutationRefusal | undefined {
	const visited = new Set<ts.Node>();
	const scanJSDoc = /\.(?:[cm]?js|jsx)$/u.test(source.fileName);
	const visit = (node: ts.Node): ModuleMutationRefusal | undefined => {
		if (visited.has(node)) {
			return undefined;
		}
		visited.add(node);
		const usage = getModuleUsage(node);
		if (usage) {
			const point = source.getLineAndCharacterOfPosition(node.getStart(source));
			const line = point.line + 1;
			const location =
				usage.type === "import-dynamic" || usage.type === "import-type"
					? `Line ${line}, column ${point.character + 1}: ${usage.type}`
					: `Line ${line}:`;
			const fail = (message: string): ModuleMutationRefusal => ({
				file: result.file,
				code: "IncompleteCoverage",
				message: `${location} ${message}`,
			});
			if (usage.specifier) {
				const typeOnly =
					usage.type === "import-type" ||
					declarationReach(
						node,
						project.compilerOptions.verbatimModuleSyntax === true
					) === "type-only";
				const specifier = detachText(usage.specifier.text);
				const resolutionMode =
					usage.type === "import-dynamic" || usage.type === "import-type"
						? ts.getModeForUsageLocation(
								source,
								usage.specifier,
								project.compilerOptions
							)
						: undefined;
				const resolved = resolveModuleSpecifier(
					specifier,
					result.file,
					project,
					context,
					resolutionMode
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
					identity:
						resolved.kind === "external"
							? resolvedModuleIdentity(
									specifier,
									result.file,
									project,
									context,
									resolutionMode
								)
							: undefined,
					type: usage.type,
					resolutionMode,
					typeOnly,
					target:
						resolved.kind === "resolved" || resolved.kind === "asset"
							? normalizePath(resolved.path)
							: undefined,
				});
				if (resolved.kind === "resolved") {
					result.usages.push({
						file: result.file,
						target: normalizePath(resolved.path),
						start: node.getStart(source),
						type: usage.type,
						typeOnly,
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

/** Scan proposed contents through the same complete edge classifier as the original inventory. */
export function scanModuleMutationEdges(
	source: ts.SourceFile,
	project: ProjectConfig,
	context: ResolutionContext
): {
	usages: ModuleMutationUsage[];
	resolutions: ModuleMutationResolution[];
	error?: ModuleMutationRefusal;
} {
	const result = {
		file: normalizePath(source.fileName),
		usages: [] as ModuleMutationUsage[],
		resolutions: [] as ModuleMutationResolution[],
	};
	const error = scanUsages(source, project, context, result);
	return { usages: result.usages, resolutions: result.resolutions, error };
}

async function scanModuleMutationSource(
	file: string,
	project: ProjectConfig,
	context: ResolutionContext,
	overlayContent?: string
): Promise<ModuleMutationSource | ModuleMutationRefusal> {
	try {
		const content = overlayContent ?? (await getRuntime().fs.readFile(file));
		const result: ModuleMutationSource = {
			file,
			hash: hashPlannedContent(content),
			declarations: [],
			exports: [],
			usages: [],
			resolutions: [],
			ambient: false,
		};
		if (file.endsWith(".json") && project.compilerOptions.resolveJsonModule) {
			result.initializationError =
				"JSON module initialization cannot be proven inert for declaration movement.";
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
			result.initializationError = source.isDeclarationFile
				? "A declaration-only module cannot prove runtime initialization."
				: moduleInitializationError(source);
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
export async function buildModuleMutationInventory(
	project: ProjectConfig,
	operation = "propagation",
	expectedAbsentSources: ReadonlySet<string> = new Set(),
	overlay?: ReadonlyMap<string, string | null>
): Promise<ModuleMutationInventory> {
	const sources = new Map<string, ModuleMutationSource>();
	const consumers = new Map<string, ModuleMutationUsage[]>();
	const errors: ModuleMutationRefusal[] = [];
	const context = createResolutionContext(
		project,
		overlay && createOverlayResolutionHost(overlay)
	);
	const files = new Set(project.files.map(normalizePath));
	const configSnapshot = moduleMutationConfigSnapshot(project);
	try {
		for (const file of expectedAbsentSources) {
			if (
				overlay?.get(file) !== null &&
				(await observeFileSystem(file)).kind !== "absent"
			) {
				errors.push({
					file,
					code: "StaleSource",
					message: "A proposed source appeared before inventory planning.",
				});
			}
		}
		if (
			moduleMutationConfigSnapshot(loadProjectDirect(project.tsconfigPath)) !==
			configSnapshot
		) {
			errors.push({
				file: project.tsconfigPath,
				code: "StaleSource",
				message: `The supplied project membership or compiler settings are stale; reload the project before ${operation}.`,
			});
		}
		for (const [file, content] of overlay ?? []) {
			if (content === null) {
				files.delete(file);
			} else if (
				!files.has(file) &&
				TS_JS_EXTENSIONS.test(file) &&
				isWithinPath(project.rootDir, file) &&
				includesProposedSource(project.tsconfigPath, file)
			) {
				files.add(file);
			}
		}
	} catch (error) {
		errors.push({
			file: project.tsconfigPath,
			code: "InvalidScope",
			message: error instanceof Error ? error.message : String(error),
		});
	}
	let parsed = 0;
	for (const file of [...files].sort()) {
		if (errors.length > 0) {
			break;
		}
		if (expectedAbsentSources.has(file)) {
			continue;
		}
		if (
			isAnalysisWorkerContext() &&
			typeof Bun !== "undefined" &&
			parsed++ % MUTATION_SYNTAX_BATCH_SIZE === 0
		) {
			Bun.gc(true);
		}
		const scanned = await scanModuleMutationSource(
			file,
			project,
			context,
			overlay?.get(file) ?? undefined
		);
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
	const probes = new Map<string, ModuleMutationResolution>();
	for (const source of sources.values()) {
		for (const probe of source.resolutions) {
			probes.set(
				`${probe.file}\0${probe.specifier}\0${probe.resolutionMode ?? "default"}`,
				probe
			);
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
