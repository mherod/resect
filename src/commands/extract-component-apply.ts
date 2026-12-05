import path from "node:path";
import ts from "typescript";
import { mapConcurrent } from "../core/concurrency.ts";
import { removeExtension } from "../core/constants.ts";
import { checkRollbackSafeWorktree } from "../core/git.ts";
import { runMutation } from "../core/mutation-pipeline.ts";
import {
	calculateRelativeSpecifier,
	isRelativeImport,
} from "../core/resolver.ts";
import {
	createFileContentsRollbackStrategy,
	createRollbackCheckpoint,
	type RollbackCheckpoint,
} from "../core/rollback.ts";
import { applyTextChanges, type TextChange } from "../core/text-changes.ts";
import { runWithWorkspaceTypecheckGuard } from "../core/verify.ts";
import { getRuntime } from "../runtime/index.ts";
import {
	type FreeVariableReport,
	type PreparedExtractComponent,
	type PropCandidate,
	prepareExtractComponent,
	type UnliftableHook,
} from "./extract-component-analyze.ts";
import type { ExtractComponentOptions } from "./extract-component-locate.ts";
import {
	planComponentPackageExport,
	resolveComponentPackage,
} from "./extract-component-package.ts";
import { collectPropTypeSymbols } from "./extract-component-type-imports.ts";

/** Names derived deterministically from the destination module's basename. */
export interface ComponentNames {
	componentName: string;
	interfaceName: string;
}

/** Result of generating the extracted component's module text. */
export interface ComponentCodegenResult extends ComponentNames {
	props: PropCandidate[];
	moduleText: string;
}

const NON_WORD_PATTERN = /[^a-zA-Z0-9]+/;
const CAMEL_BOUNDARY_PATTERN = /(?<=[a-z0-9])(?=[A-Z])/;

/**
 * Convert an arbitrary basename to PascalCase: split on non-word characters and
 * camelCase boundaries, then capitalize each token. `user-card` → `UserCard`,
 * `panel.view` → `PanelView`, `fooBar` → `FooBar`.
 */
export function toPascalCase(raw: string): string {
	const tokens = raw
		.split(NON_WORD_PATTERN)
		.flatMap((part) => part.split(CAMEL_BOUNDARY_PATTERN))
		.filter((token) => token.length > 0);
	const pascal = tokens
		.map((token) => token.charAt(0).toUpperCase() + token.slice(1))
		.join("");
	return pascal.length > 0 ? pascal : "Component";
}

/** Derive `<Name>` and `<Name>Props` from a destination file path. */
export function componentNamesFromNewFile(newFile: string): ComponentNames {
	const base = removeExtension(path.basename(newFile));
	const componentName = toPascalCase(base);
	return { componentName, interfaceName: `${componentName}Props` };
}

/**
 * Re-indent a verbatim JSX source span so it nests cleanly inside the generated
 * component's `return (` block. The span's first line starts at the opening `<`
 * (leading trivia is excluded by `getStart`); subsequent lines keep their
 * relative nesting after the common leading indentation is stripped and
 * `baseIndent` re-applied. Tab-based, matching the project's Biome config.
 */
export function reindentJsx(raw: string, baseIndent: string): string {
	const lines = raw.split("\n");
	const [firstLine, ...rest] = lines;
	const nonEmptyRest = rest.filter((line) => line.trim().length > 0);
	const minIndent =
		nonEmptyRest.length === 0
			? 0
			: Math.min(
					...nonEmptyRest.map(
						(line) => line.length - line.replace(/^[\t ]+/, "").length
					)
				);
	const body = rest.map((line) =>
		line.trim().length === 0 ? "" : `${baseIndent}${line.slice(minIndent)}`
	);
	return [`${baseIndent}${firstLine?.trimStart() ?? ""}`, ...body].join("\n");
}

/**
 * Render `interface <Name>Props { ... }`, or `null` when there are no props —
 * an empty interface trips Biome's no-empty-interface rule, so the zero-prop
 * component omits both the interface and the destructured parameter.
 */
export function renderPropsInterface(
	interfaceName: string,
	props: PropCandidate[]
): string | null {
	if (props.length === 0) {
		return null;
	}
	const members = props
		.map((prop) => `\t${prop.name}: ${prop.type};`)
		.join("\n");
	return `interface ${interfaceName} {\n${members}\n}`;
}

function importDeclarationOf(node: ts.Node): ts.ImportDeclaration | undefined {
	const found = ts.findAncestor(node, ts.isImportDeclaration);
	return found && ts.isImportDeclaration(found) ? found : undefined;
}

interface ModuleImports {
	defaults: Set<string>;
	namespaces: Set<string>;
	named: Map<string, string>;
}

function emptyModuleImports(): ModuleImports {
	return { defaults: new Set(), namespaces: new Set(), named: new Map() };
}

function renderModuleImports(
	moduleName: string,
	entry: ModuleImports,
	typeOnly: boolean
): string[] {
	const prefix = typeOnly ? "import type" : "import";
	const from = `from ${JSON.stringify(moduleName)};`;
	const statements = [...entry.namespaces]
		.sort()
		.map((namespace) => `${prefix} * as ${namespace} ${from}`);
	for (const name of [...entry.defaults].sort()) {
		statements.push(`${prefix} ${name} ${from}`);
	}
	if (entry.named.size > 0) {
		const names = [...entry.named.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([local, imported]) =>
				imported === local ? imported : `${imported} as ${local}`
			)
			.join(", ");
		statements.push(`${prefix} { ${names} } ${from}`);
	}
	return statements;
}

/**
 * Re-emit imports used by the JSX and generated prop annotations. Resolve
 * bindings by symbol, keep annotation-only dependencies type-only, and rebase
 * relative specifiers when a destination is supplied. Value uses take priority
 * over type uses of the same binding. Grouped and ordered deterministically.
 */
export function collectJsxImports(
	jsxNode: ts.Node,
	checker: ts.TypeChecker,
	options: { newFile?: string; props?: PropCandidate[] } = {}
): string[] {
	const byModule = new Map<
		string,
		{ values: ModuleImports; types: ModuleImports }
	>();
	const seen = new Set<ts.Symbol>();

	const record = (symbol: ts.Symbol, typeOnly: boolean): void => {
		const declaration = symbol.getDeclarations()?.[0];
		if (
			!declaration ||
			seen.has(symbol) ||
			!(
				ts.isImportSpecifier(declaration) ||
				ts.isImportClause(declaration) ||
				ts.isNamespaceImport(declaration)
			)
		) {
			return;
		}
		const importDecl = importDeclarationOf(declaration);
		if (!(importDecl && ts.isStringLiteral(importDecl.moduleSpecifier))) {
			return;
		}
		seen.add(symbol);
		const localName = symbol.name;
		const originalModule = importDecl.moduleSpecifier.text;
		const moduleName =
			options.newFile && isRelativeImport(originalModule)
				? calculateRelativeSpecifier(
						options.newFile,
						path.resolve(
							path.dirname(importDecl.getSourceFile().fileName),
							originalModule
						),
						originalModule
					)
				: originalModule;
		const imports = byModule.get(moduleName) ?? {
			values: emptyModuleImports(),
			types: emptyModuleImports(),
		};
		const importIsTypeOnly =
			typeOnly ||
			(importDecl.importClause?.isTypeOnly ?? false) ||
			(ts.isImportSpecifier(declaration) && declaration.isTypeOnly);
		const entry = importIsTypeOnly ? imports.types : imports.values;
		if (ts.isNamespaceImport(declaration)) {
			entry.namespaces.add(localName);
		} else if (ts.isImportClause(declaration)) {
			entry.defaults.add(localName);
		} else if (ts.isImportSpecifier(declaration)) {
			const imported = declaration.propertyName?.text ?? declaration.name.text;
			entry.named.set(localName, imported);
		}
		byModule.set(moduleName, imports);
	};

	const visit = (node: ts.Node): void => {
		if (ts.isIdentifier(node)) {
			const symbol = checker.getSymbolAtLocation(node);
			if (symbol) {
				record(symbol, false);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(jsxNode);
	for (const symbol of collectPropTypeSymbols(
		options.props ?? [],
		jsxNode,
		checker
	)) {
		record(symbol, true);
	}

	const statements: string[] = [];
	for (const moduleName of [...byModule.keys()].sort()) {
		const entry = byModule.get(moduleName);
		if (!entry) {
			continue;
		}
		statements.push(...renderModuleImports(moduleName, entry.values, false));
		statements.push(...renderModuleImports(moduleName, entry.types, true));
	}
	return statements;
}

/**
 * Generate the extracted component's module text from a classified JSX node.
 * Emits collected imports, an optional `Props` interface, and a typed function
 * component whose body re-emits the JSX verbatim from its source span. Does not
 * write to disk or rewrite the call site (#110).
 */
export function generateComponentModule(params: {
	jsxNode: ts.Node;
	sourceFile: ts.SourceFile;
	checker: ts.TypeChecker;
	classification: FreeVariableReport;
	newFile: string;
}): ComponentCodegenResult {
	const { jsxNode, sourceFile, checker, classification, newFile } = params;
	const { componentName, interfaceName } = componentNamesFromNewFile(newFile);
	const props = classification.propCandidates;

	const imports = collectJsxImports(jsxNode, checker, { newFile, props });
	const propsInterface = renderPropsInterface(interfaceName, props);
	const jsxText = sourceFile.text.slice(
		jsxNode.getStart(sourceFile),
		jsxNode.getEnd()
	);
	const body = reindentJsx(jsxText, "\t\t");

	const signature =
		props.length === 0
			? `export function ${componentName}() {`
			: `export function ${componentName}({ ${props
					.map((prop) => prop.name)
					.join(", ")} }: ${interfaceName}) {`;
	const component = `${signature}\n\treturn (\n${body}\n\t);\n}`;

	const sections = [
		imports.length > 0 ? imports.join("\n") : null,
		propsInterface,
		component,
	].filter((section): section is string => section !== null);

	return {
		componentName,
		interfaceName,
		props,
		moduleText: `${sections.join("\n\n")}\n`,
	};
}

/** Generate the extracted component module text in memory. */
export function buildExtractComponentModule(
	options: ExtractComponentOptions
): ComponentCodegenResult {
	return buildPreparedComponentModule(
		prepareExtractComponent(options),
		options.newFile
	);
}

export function buildPreparedComponentModule(
	prepared: PreparedExtractComponent,
	newFile: string
): ComponentCodegenResult {
	return generateComponentModule({ ...prepared, newFile });
}

export interface ExtractComponentWrite {
	/** Absolute path of the file. */
	file: string;
	/** `create` for an absent module, `modify` for an existing module or source. */
	kind: "create" | "modify";
	/** Full new contents of the file. */
	content: string;
}

/** Before/after tsc diagnostic delta for an applied extraction. */
export interface ExtractComponentTypecheck {
	errorsBefore: string[];
	errorsAfter: string[];
	newErrors: string[];
	verificationIncomplete: boolean;
}

/** Result of writing + rewriting (or planning, under dry-run) an extraction. */
export interface ExtractComponentApplyResult {
	dryRun: boolean;
	success: boolean;
	/** True when a selected hook invocation prevented extraction; nothing was written. */
	blocked: boolean;
	unliftableHooks: UnliftableHook[];
	/** A call-site name/binding or destination-exists conflict, when one aborted the write. */
	conflict: string | null;
	componentName: string;
	/** Absolute destination path of the generated module. */
	newFile: string;
	/** Specifier inserted into the original file's import. */
	importSpecifier: string;
	verificationProjects?: string[];
	/** The `<NewComponent … />` element that replaced the extracted span. */
	callSite: string;
	/** Planned writes — populated even on dry-run / conflict so callers can preview. */
	writes: ExtractComponentWrite[];
	/** Files actually written (empty on dry-run, conflict, block, or rollback). */
	modifiedFiles: string[];
	rolledBack: boolean;
	errors: string[];
	typecheck?: ExtractComponentTypecheck;
	journalEntryId?: string;
}

/** True when `decl`'s import clause binds `name` (default, namespace, or named). */
function importClauseBindsName(
	decl: ts.ImportDeclaration,
	name: string
): boolean {
	const clause = decl.importClause;
	if (!clause) {
		return false;
	}
	if (clause.name?.text === name) {
		return true;
	}
	const bindings = clause.namedBindings;
	if (!bindings) {
		return false;
	}
	if (ts.isNamespaceImport(bindings)) {
		return bindings.name.text === name;
	}
	return bindings.elements.some((element) => element.name.text === name);
}

/**
 * Whether `sourceFile` already declares `name` at the top level — an import
 * binding or a variable/function/class/type/interface/enum declaration. Mirrors
 * the `hasLocalBinding()` conflict checks in `move`/`rename`: the inserted
 * component import would collide with any existing binding of the same name.
 */
function fileDeclaresName(sourceFile: ts.SourceFile, name: string): boolean {
	for (const statement of sourceFile.statements) {
		if (
			ts.isImportDeclaration(statement) &&
			importClauseBindsName(statement, name)
		) {
			return true;
		}
		if (
			(ts.isFunctionDeclaration(statement) ||
				ts.isClassDeclaration(statement) ||
				ts.isTypeAliasDeclaration(statement) ||
				ts.isInterfaceDeclaration(statement) ||
				ts.isEnumDeclaration(statement)) &&
			statement.name?.text === name
		) {
			return true;
		}
		if (
			ts.isVariableStatement(statement) &&
			statement.declarationList.declarations.some(
				(declaration) =>
					ts.isIdentifier(declaration.name) && declaration.name.text === name
			)
		) {
			return true;
		}
	}
	return false;
}

/** Build the `<NewComponent propA={propA} … />` element for the call site. */
function buildJsxCallSite(
	componentName: string,
	props: PropCandidate[]
): string {
	if (props.length === 0) {
		return `<${componentName} />`;
	}
	const attrs = props.map((prop) => `${prop.name}={${prop.name}}`).join(" ");
	return `<${componentName} ${attrs} />`;
}

/**
 * Plan the two text edits an extraction makes to the original file — inserting
 * the component import after the last existing import (or at the top), and
 * replacing the extracted JSX span with the new element — plus the new module
 * write. Pure: computes contents from the parsed source, writes nothing.
 */
export function planExtractComponentWrites(params: {
	sourceFile: ts.SourceFile;
	jsxNode: ts.Node;
	codegen: ComponentCodegenResult;
	originalFile: string;
	newFile: string;
	destinationExists?: boolean;
	publicImportSpecifier?: string;
}): {
	writes: ExtractComponentWrite[];
	importSpecifier: string;
	callSite: string;
	conflict: string | null;
} {
	const { sourceFile, jsxNode, codegen, originalFile, newFile } = params;
	const { componentName, props } = codegen;

	const conflict = fileDeclaresName(sourceFile, componentName)
		? `Call-site conflict: "${componentName}" is already declared or imported in ${path.basename(originalFile)}.`
		: null;

	const importSpecifier =
		params.publicImportSpecifier ??
		calculateRelativeSpecifier(originalFile, newFile);
	const callSite = buildJsxCallSite(componentName, props);
	const importStatement = `import { ${componentName} } from "${importSpecifier}";`;

	const importDecls = sourceFile.statements.filter(ts.isImportDeclaration);
	const lastImport =
		importDecls.at(-1) ?? componentDirectives(sourceFile).at(-1)?.parent;
	const importChange: TextChange = lastImport
		? {
				start: lastImport.getEnd(),
				end: lastImport.getEnd(),
				newText: `\n${importStatement}`,
			}
		: { start: 0, end: 0, newText: `${importStatement}\n` };
	const jsxChange: TextChange = {
		start: jsxNode.getStart(sourceFile),
		end: jsxNode.getEnd(),
		newText: callSite,
	};

	const rewrittenOriginal = applyTextChanges(sourceFile.text, [
		importChange,
		jsxChange,
	]);

	return {
		writes: [
			{
				file: newFile,
				kind: params.destinationExists ? "modify" : "create",
				content: codegen.moduleText,
			},
			{ file: originalFile, kind: "modify", content: rewrittenOriginal },
		],
		importSpecifier,
		callSite,
		conflict,
	};
}

function componentDirectives(source: ts.SourceFile) {
	const directives: ts.StringLiteral[] = [];
	for (const statement of source.statements) {
		if (
			!(
				ts.isExpressionStatement(statement) &&
				ts.isStringLiteral(statement.expression)
			)
		) {
			break;
		}
		directives.push(statement.expression);
	}
	return directives;
}

export function planPreparedComponent(
	prepared: PreparedExtractComponent,
	newFile: string,
	destinationExists: boolean,
	overlay?: ReadonlyMap<string, string | null>
) {
	const { sourceFile, jsxNode, absolutePath, project } = prepared;
	const target = path.resolve(newFile);
	const destination = resolveComponentPackage(
		absolutePath,
		target,
		project,
		overlay
	);
	const codegen = buildPreparedComponentModule(prepared, newFile);
	if (
		destination &&
		componentDirectives(sourceFile).some(({ text }) => text === "use client")
	) {
		codegen.moduleText = `"use client";\n\n${codegen.moduleText}`;
	}
	const plan = planExtractComponentWrites({
		sourceFile,
		jsxNode,
		codegen,
		originalFile: absolutePath,
		newFile: target,
		destinationExists,
		publicImportSpecifier: destination?.importSpecifier,
	});
	const barrel =
		destination &&
		planComponentPackageExport(
			destination,
			target,
			codegen,
			absolutePath,
			project
		);
	if (barrel) {
		plan.writes.push(barrel.write);
	}
	return { plan, codegen, destination, barrel };
}

/**
 * Apply an extraction end-to-end: locate + classify + codegen, then write the
 * new module and rewrite the original call site, guarded by the dirty-worktree
 * check, call-site conflict detection, and a closing `tsc --noEmit` gate that
 * rolls every write back on any new type error or incomplete verification.
 *
 * Blocks (writing nothing) when the subtree contains a hook invocation.
 * Honors `dryRun` (plan only) and `force` (override the worktree + conflict
 * guards). Mirrors the apply/verify/rollback contract of `mock-cleanup`/`move`.
 */
export async function executeExtractComponent(
	options: ExtractComponentOptions
): Promise<ExtractComponentApplyResult> {
	return executePreparedExtractComponent(
		prepareExtractComponent(options),
		options
	);
}

/** Apply a prepared extraction without analyzing the source a second time. */
export async function executePreparedExtractComponent(
	prepared: PreparedExtractComponent,
	options: Pick<
		ExtractComponentOptions,
		"newFile" | "dryRun" | "force" | "journal"
	>
): Promise<ExtractComponentApplyResult> {
	const dryRun = options.dryRun ?? false;
	const force = options.force ?? false;
	const { absolutePath, project, classification } = prepared;
	const newFileAbs = path.resolve(options.newFile);
	const { componentName } = componentNamesFromNewFile(options.newFile);

	const base = {
		dryRun,
		componentName,
		newFile: newFileAbs,
		unliftableHooks: classification.unliftableHooks,
		modifiedFiles: [] as string[],
		rolledBack: false,
	};

	if (classification.blocked) {
		const hooks = classification.unliftableHooks
			.map((hook) => `${hook.name} (from ${hook.derivedFrom})`)
			.join(", ");
		return {
			...base,
			blocked: true,
			success: false,
			conflict: null,
			importSpecifier: "",
			callSite: "",
			writes: [],
			errors: [
				`Extraction blocked: selected JSX contains hook invocation(s): ${hooks}. Nothing written.`,
			],
		};
	}

	const rt = getRuntime();
	const destinationExists = await rt.fs.exists(newFileAbs);
	const { plan, destination } = planPreparedComponent(
		prepared,
		options.newFile,
		destinationExists
	);

	let conflict = plan.conflict;
	if (!(conflict || force) && destinationExists) {
		conflict = `Destination file already exists: ${options.newFile}. Rerun with --force to overwrite.`;
	}
	if (conflict && !force) {
		return {
			...base,
			blocked: false,
			success: false,
			conflict,
			importSpecifier: plan.importSpecifier,
			callSite: plan.callSite,
			writes: plan.writes,
			errors: [conflict],
		};
	}

	const planned = {
		...base,
		blocked: false,
		conflict,
		importSpecifier: plan.importSpecifier,
		callSite: plan.callSite,
		writes: plan.writes,
		...(destination && {
			verificationProjects: [
				project.tsconfigPath,
				destination.project.tsconfigPath,
			],
		}),
	};

	if (dryRun) {
		return { ...planned, success: true, errors: [] };
	}

	const guard = await checkRollbackSafeWorktree(path.dirname(absolutePath), {
		force,
		dryRun,
	});
	if (guard.blocked || (destination && !guard.rollbackEnabled)) {
		return {
			...planned,
			success: false,
			modifiedFiles: [],
			errors: [
				destination
					? "Cross-package extraction requires a clean worktree so verification can roll back all writes."
					: "Error: working tree has uncommitted changes. Commit or stash your changes first, or rerun with --force to proceed anyway.",
			],
		};
	}

	const modifiedFiles = plan.writes.map((write) => write.file).sort();
	// The in-memory checkpoint must be taken right before the writes (there is
	// no committed git state to restore to for a brand-new file); captured here
	// and read back by rollbackStrategy once verification runs.
	let checkpoint: RollbackCheckpoint<unknown> | undefined;
	const outcome = await runMutation<void>(
		{
			apply: async () => {
				checkpoint = await createRollbackCheckpoint(
					createFileContentsRollbackStrategy(modifiedFiles)
				);
				await mapConcurrent(plan.writes, async (write) =>
					rt.fs.writeFile(write.file, write.content)
				);
			},
			dryRun: false,
			force,
			guardDir: path.dirname(absolutePath),
			journalEnabled: options.journal ?? false,
			journalFiles: modifiedFiles,
			journalDetails: {
				command: "extract-component",
				args: { file: absolutePath, newFile: newFileAbs, force },
			},
			operation: "extract-component",
			project,
			rollbackStrategy: async () => {
				if (!checkpoint) {
					return false;
				}
				await checkpoint.restore();
				return true;
			},
			verify: "rollback",
		},
		{
			checkRollbackSafeWorktree: async () => Promise.resolve(guard),
			...(destination && {
				runWithTypecheckGuard: async (_project, apply, verifyOptions) =>
					runWithWorkspaceTypecheckGuard(
						[project, destination.project],
						apply,
						verifyOptions
					),
			}),
		}
	);

	const delta = outcome.delta;
	const typecheck: ExtractComponentTypecheck | undefined = delta
		? {
				errorsBefore: delta.errorsBefore,
				errorsAfter: delta.errorsAfter,
				newErrors: delta.newErrors,
				verificationIncomplete: delta.verificationIncomplete,
			}
		: undefined;

	if (delta && !delta.success) {
		return {
			...planned,
			success: false,
			modifiedFiles: outcome.rolledBack ? [] : modifiedFiles,
			rolledBack: outcome.rolledBack,
			errors: delta.verificationIncomplete
				? [
						delta.verificationException ??
							"Type checking did not complete after extract-component.",
					]
				: delta.newErrors,
			typecheck,
		};
	}

	return {
		...planned,
		success: true,
		modifiedFiles,
		errors: [],
		typecheck,
		...(outcome.journalEntry
			? { journalEntryId: outcome.journalEntry.id }
			: {}),
	};
}
