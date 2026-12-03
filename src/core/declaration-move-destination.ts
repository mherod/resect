import ts from "typescript";
import type {
	DeclarationDependency,
	DeclarationMoveEnvironment,
} from "./declaration-move-imports.ts";
import {
	identifierSymbol,
	isLexicalIdentifier,
} from "./lexical-identifiers.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import {
	type ModuleStatementBinding,
	moduleStatementBindings,
	partitionModuleStatement,
} from "./module-statement-partition.ts";
import {
	normalizePath,
	resolvedModuleIdentity,
	resolveModuleSpecifier,
} from "./resolver.ts";
import {
	createFileScopeLanguageService,
	createSourceFileFromText,
} from "./source-file.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

interface DependencyImport {
	bindings: ModuleStatementBinding[];
	identity?: string;
	attributes: string;
	text: string;
}

interface DestinationImport extends DependencyImport {
	statement: ts.ImportDeclaration;
}

function attributes(
	source: ts.SourceFile,
	statement: ts.ImportDeclaration
): string {
	return statement.attributes?.getText(source) ?? "";
}

function importIdentity(
	specifier: string,
	environment: DeclarationMoveEnvironment
): string | undefined {
	const { target, project, resolution } = environment;
	const resolved = resolveModuleSpecifier(
		specifier,
		target,
		project,
		resolution
	);
	return resolved.kind === "resolved"
		? normalizePath(resolved.path)
		: resolvedModuleIdentity(specifier, target, project, resolution);
}

function comments(text: string): string[] {
	const scanner = ts.createScanner(
		ts.ScriptTarget.Latest,
		false,
		ts.LanguageVariant.Standard,
		text
	);
	const result: string[] = [];
	for (
		let token = scanner.scan();
		token !== ts.SyntaxKind.EndOfFileToken;
		token = scanner.scan()
	) {
		if (
			token === ts.SyntaxKind.SingleLineCommentTrivia ||
			token === ts.SyntaxKind.MultiLineCommentTrivia
		) {
			result.push(scanner.getTokenText());
		}
	}
	return result;
}

function mergeNamedImports(
	existing: string,
	addition: string
): string | undefined {
	const source = createSourceFileFromText("existing.ts", existing);
	const added = createSourceFileFromText("addition.ts", addition);
	const current = source.statements[0];
	const incoming = added.statements[0];
	if (
		!(
			current &&
			incoming &&
			ts.isImportDeclaration(current) &&
			ts.isImportDeclaration(incoming)
		)
	) {
		return undefined;
	}
	const left = current.importClause?.namedBindings;
	const right = incoming.importClause?.namedBindings;
	if (
		!(left && right && ts.isNamedImports(left) && ts.isNamedImports(right)) ||
		incoming.importClause.name ||
		current.importClause.isTypeOnly !== incoming.importClause.isTypeOnly
	) {
		return undefined;
	}
	const close = left
		.getChildren(source)
		.find((node) => node.kind === ts.SyntaxKind.CloseBraceToken);
	const openAdded = right
		.getChildren(added)
		.find((node) => node.kind === ts.SyntaxKind.OpenBraceToken);
	const closeAdded = right
		.getChildren(added)
		.find((node) => node.kind === ts.SyntaxKind.CloseBraceToken);
	if (!(close && openAdded && closeAdded)) {
		return undefined;
	}
	const inner = addition.slice(openAdded.getEnd(), closeAdded.getStart(added));
	const separator =
		left.elements.length > 0 && !left.elements.hasTrailingComma ? "," : "";
	return applyTextChanges(existing, [
		{
			start: close.getStart(source),
			end: close.getStart(source),
			newText: separator + inner,
		},
	]);
}

function validateDestinationCapture(
	original: string,
	names: ReadonlySet<string>,
	environment: DeclarationMoveEnvironment
): RenameRefusal | undefined {
	const { target, selection, project } = environment;
	const scope = createFileScopeLanguageService(
		target,
		original,
		project.compilerOptions
	);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(target);
		if (
			!(program && source) ||
			program.getSyntacticDiagnostics(source).length > 0
		) {
			return {
				code: "InvalidSource",
				message: "The destination must have valid TypeScript syntax.",
			};
		}
		if (source.statements.length > 0 && !ts.isExternalModule(source)) {
			return {
				code: "UnsupportedTarget",
				message: "An existing destination must already be an ESM module.",
			};
		}
		const originalBindings =
			environment.inventory.sources.get(target)?.declarations ?? [];
		if (
			selection.globals.some((name) =>
				originalBindings.some((binding) => binding.name === name)
			)
		) {
			return {
				code: "NameConflict",
				message:
					"A destination binding would capture a global used by the moved declaration.",
			};
		}
		const checker = program.getTypeChecker();
		let failure: RenameRefusal | undefined;
		const visit = (node: ts.Node): void => {
			if (
				ts.isIdentifier(node) &&
				names.has(node.text) &&
				isLexicalIdentifier(node) &&
				!identifierSymbol(node, checker)?.declarations?.length
			) {
				failure ??= {
					code: "NameConflict",
					message: `The new binding "${node.text}" would capture an existing destination reference.`,
				};
			}
			if (
				ts.isWithStatement(node) ||
				(ts.isCallExpression(node) &&
					ts.isIdentifier(node.expression) &&
					node.expression.text === "eval")
			) {
				failure ??= {
					code: "UnsupportedTarget",
					message:
						"Dynamic evaluation in the destination prevents a complete binding proof.",
				};
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
		return failure;
	} finally {
		scope.service.dispose();
	}
}

/** Compose dependency reuse/merging and declaration insertion without retaining destination ASTs. */
export function populateDeclarationDestination(
	original: string,
	content: string,
	dependencies: DeclarationDependency[],
	environment: DeclarationMoveEnvironment
): { content: string; error?: RenameRefusal } {
	const { selection, target, inventory } = environment;
	const fail = (message: string) => ({
		content: original,
		error: { code: "NameConflict" as const, message },
	});
	const source = createSourceFileFromText(target, content);
	const existing: DestinationImport[] = [];
	for (const statement of source.statements) {
		if (
			ts.isImportDeclaration(statement) &&
			ts.isStringLiteralLike(statement.moduleSpecifier)
		) {
			existing.push({
				statement,
				bindings: moduleStatementBindings(source, statement),
				identity: importIdentity(statement.moduleSpecifier.text, environment),
				attributes: attributes(source, statement),
				text: statement.getText(source),
			});
		}
	}
	const originalBindings = inventory.sources.get(target)?.declarations ?? [];
	const incomingRoot = (
		inventory.consumers.get(environment.source) ?? []
	).filter(
		(usage) =>
			usage.file === target &&
			usage.bindings.some((binding) => binding.imported === selection.name)
	);
	const replacesImport = incomingRoot.some(
		(usage) =>
			usage.type === "import-named" &&
			usage.bindings.some(
				(binding) =>
					binding.imported === selection.name &&
					binding.local === selection.name
			)
	);
	if (
		originalBindings.some(
			(binding) =>
				binding.name === selection.name && !(binding.imported && replacesImport)
		)
	) {
		return fail(`Destination already declares "${selection.name}".`);
	}
	const conflictingExport = inventory.sources
		.get(target)
		?.exports.some(
			(entry) =>
				entry.name === selection.name &&
				!(
					entry.kind === "reexport" &&
					incomingRoot.some(
						(usage) =>
							usage.type === "export-from" &&
							usage.bindings.some(
								(binding) =>
									binding.imported === selection.name &&
									binding.local === selection.name
							)
					)
				)
		);
	if (conflictingExport) {
		return fail(`Destination already exports "${selection.name}".`);
	}
	const pending: DependencyImport[] = [];
	const available: DependencyImport[] = [...existing];
	const transferredComments: string[] = [];
	const knownComments = new Set(comments(content));
	const names = new Set<string>([selection.name]);
	for (const dependency of dependencies) {
		const parsed = createSourceFileFromText(target, dependency.text);
		const statement = parsed.statements[0];
		if (!(statement && ts.isImportDeclaration(statement))) {
			return fail("A transferred dependency is not a static import.");
		}
		const identity =
			dependency.resolution.target ?? dependency.resolution.identity;
		const reused = new Set<string>();
		for (const binding of moduleStatementBindings(parsed, statement)) {
			const matching = available.find((entry) =>
				entry.bindings.some((local) => local.local === binding.local)
			);
			const local = matching?.bindings.find(
				(entry) => entry.local === binding.local
			);
			if (local && matching) {
				if (
					matching.identity !== identity ||
					matching.attributes !== attributes(parsed, statement) ||
					local.imported !== binding.imported ||
					local.typeOnly !== binding.typeOnly ||
					local.kind !== binding.kind
				) {
					return fail(
						`Destination import "${binding.local}" refers to a different dependency or import form.`
					);
				}
				reused.add(binding.local);
			} else if (
				originalBindings.some((entry) => entry.name === binding.local) ||
				names.has(binding.local)
			) {
				return fail(
					`Destination binding "${binding.local}" conflicts with a transferred import.`
				);
			}
			names.add(binding.local);
		}
		const parts = partitionModuleStatement(
			parsed,
			statement,
			(binding) => !reused.has(binding.local)
		);
		for (const comment of comments(parts.remaining ?? "")) {
			if (!knownComments.has(comment)) {
				transferredComments.push(comment);
				knownComments.add(comment);
			}
		}
		if (!parts.selected) {
			continue;
		}
		const addedBindings = moduleStatementBindings(parsed, statement).filter(
			(binding) => !reused.has(binding.local)
		);
		const incomingAttributes = attributes(parsed, statement);
		let merged = false;
		for (const entry of available) {
			if (
				entry.identity !== identity ||
				entry.attributes !== incomingAttributes
			) {
				continue;
			}
			const combined = mergeNamedImports(entry.text, parts.selected);
			if (combined !== undefined) {
				entry.text = combined;
				entry.bindings.push(...addedBindings);
				merged = true;
				break;
			}
		}
		if (!merged) {
			const entry = {
				text: parts.selected,
				bindings: addedBindings,
				identity,
				attributes: incomingAttributes,
			};
			pending.push(entry);
			available.push(entry);
		}
	}
	const capture = validateDestinationCapture(original, names, environment);
	if (capture) {
		return { content: original, error: capture };
	}
	const changes: TextChange[] = existing
		.filter((entry) => entry.text !== entry.statement.getText(source))
		.map((entry) => ({
			start: entry.statement.getStart(source),
			end: entry.statement.getEnd(),
			newText: entry.text,
		}));
	const newline =
		content.match(/\r?\n/u)?.[0] ?? selection.text.match(/\r?\n/u)?.[0] ?? "\n";
	const additions = [
		...transferredComments,
		...pending.map((entry) => entry.text),
	];
	if (additions.length > 0) {
		let insertion = existing.at(-1)?.statement.getEnd() ?? 0;
		if (insertion === 0) {
			for (const statement of source.statements) {
				if (
					!(
						ts.isExpressionStatement(statement) &&
						ts.isStringLiteral(statement.expression)
					)
				) {
					break;
				}
				insertion = statement.getEnd();
			}
			if (insertion === 0 && content.startsWith("#!")) {
				insertion = content.indexOf("\n") + 1 || content.length;
			}
		}
		changes.push({
			start: insertion,
			end: insertion,
			newText:
				(insertion > 0 ? newline : "") + additions.join(newline) + newline,
		});
	}
	let updated = applyTextChanges(content, changes);
	const declaration = selection.exported
		? selection.text
		: applyTextChanges(selection.text, [
				{
					start: selection.declarationStart - selection.start,
					end: selection.declarationStart - selection.start,
					newText: "export ",
				},
			]);
	updated +=
		(updated && !updated.endsWith("\n") ? newline : "") + declaration + newline;
	return { content: updated };
}
