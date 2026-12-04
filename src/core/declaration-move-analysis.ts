import ts from "typescript";
import { blockScopedDeclarationKind, hasModifier } from "./ast-utils.ts";
import {
	identifierAt,
	identifierSymbol,
	isLexicalIdentifier,
	isLexicalWriteReference,
} from "./lexical-identifiers.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import { moduleStatementBindings } from "./module-statement-partition.ts";
import { createFileScopeLanguageService, parentOf } from "./source-file.ts";
import { detachText } from "./text-changes.ts";

export interface DeclarationMoveSelection {
	name: string;
	namePosition: number;
	kind: "function" | "type" | "interface" | "constant";
	typeOnly: boolean;
	exported: boolean;
	exportAtDestination: boolean;
	start: number;
	end: number;
	declarationStart: number;
	text: string;
	sourceReferences: boolean;
	imports: { start: number; locals: string[]; retained: string[] }[];
	globals: string[];
	moduleReferences: DeclarationModuleReference[];
}

export interface DeclarationModuleReference {
	start: number;
	end: number;
	specifier: string;
	type: "import-dynamic" | "import-type";
	resolutionMode?: ts.ResolutionMode;
	json: boolean;
	location: string;
}

type MovableDeclaration =
	| ts.FunctionDeclaration
	| ts.TypeAliasDeclaration
	| ts.InterfaceDeclaration
	| ts.VariableDeclaration;
const FILE_CONTEXT_NAMES = new Set([
	"__dirname",
	"__filename",
	"module",
	"exports",
	"require",
]);

function selectedDeclaration(
	source: ts.SourceFile,
	position: number,
	allowConstant = false
): MovableDeclaration | RenameRefusal {
	const identifier = identifierAt(source, position);
	if (!identifier) {
		return {
			code: "InvalidPosition",
			message: "Position must identify a top-level declaration name.",
		};
	}
	const declaration = parentOf(identifier);
	if (declaration && ts.isVariableDeclaration(declaration) && allowConstant) {
		const list = parentOf(declaration);
		const statement = list && parentOf(list);
		if (
			!(
				list &&
				ts.isVariableDeclarationList(list) &&
				statement &&
				ts.isVariableStatement(statement) &&
				parentOf(statement) === source &&
				declaration.name === identifier &&
				list.declarations.length === 1 &&
				blockScopedDeclarationKind(list) === "const" &&
				declaration.initializer &&
				!hasModifier(statement, ts.SyntaxKind.DeclareKeyword)
			)
		) {
			return {
				code: "UnsupportedTarget",
				message: `Group member ${identifier.text} must be one initialized, non-ambient const binding in its own top-level statement.`,
			};
		}
		return declaration;
	}
	if (
		!(
			declaration &&
			(ts.isFunctionDeclaration(declaration) ||
				ts.isTypeAliasDeclaration(declaration) ||
				ts.isInterfaceDeclaration(declaration)) &&
			declaration.name === identifier &&
			parentOf(declaration) === source
		)
	) {
		return {
			code: "InvalidPosition",
			message:
				"Position must select a top-level function, type alias or interface name.",
		};
	}
	if (
		hasModifier(declaration, ts.SyntaxKind.DefaultKeyword) ||
		hasModifier(declaration, ts.SyntaxKind.DeclareKeyword) ||
		(ts.isFunctionDeclaration(declaration) && !declaration.body)
	) {
		return {
			code: "UnsupportedTarget",
			message: "Default, ambient and bodyless declarations cannot be moved.",
		};
	}
	return declaration;
}

function declarationStatement(declaration: MovableDeclaration): ts.Node {
	return ts.isVariableDeclaration(declaration)
		? declaration.parent.parent
		: declaration;
}

function attachedStart(source: ts.SourceFile, declaration: ts.Node): number {
	let start = declaration.getStart(source);
	const comments =
		ts.getLeadingCommentRanges(source.text, declaration.getFullStart()) ?? [];
	for (const comment of [...comments].reverse()) {
		const gap = source.text.slice(comment.end, start);
		const lineStart = source.text.lastIndexOf("\n", comment.pos - 1) + 1;
		if (
			gap.trim() ||
			(gap.match(/\n/gu)?.length ?? 0) > 1 ||
			source.text.slice(lineStart, comment.pos).trim()
		) {
			break;
		}
		start = comment.pos;
	}
	return start;
}

function importDeclaration(
	node: ts.Declaration
): ts.ImportDeclaration | undefined {
	let current: ts.Node | undefined = node;
	while (current && !ts.isSourceFile(current)) {
		if (ts.isImportDeclaration(current)) {
			return current;
		}
		current = parentOf(current);
	}
	return undefined;
}

function explicitTypeImport(
	node: ts.Declaration,
	statement: ts.ImportDeclaration
): boolean {
	return (
		statement.importClause?.isTypeOnly === true ||
		(ts.isImportSpecifier(node) && node.isTypeOnly)
	);
}

function isTypeReference(node: ts.Node): boolean {
	let current = parentOf(node);
	while (current && !ts.isStatement(current)) {
		if (ts.isTypeQueryNode(current)) {
			return false;
		}
		if (ts.isExpressionWithTypeArguments(current)) {
			const heritage = parentOf(current);
			const owner = heritage && parentOf(heritage);
			return !!(
				heritage &&
				ts.isHeritageClause(heritage) &&
				(heritage.token === ts.SyntaxKind.ImplementsKeyword ||
					(owner && ts.isInterfaceDeclaration(owner)))
			);
		}
		if (ts.isTypeNode(current)) {
			return true;
		}
		current = parentOf(current);
	}
	return false;
}

function hasSeparateRootExport(source: ts.SourceFile, name: string): boolean {
	return source.statements.some((statement) => {
		if (ts.isExportAssignment(statement)) {
			return (
				ts.isIdentifier(statement.expression) &&
				statement.expression.text === name
			);
		}
		return (
			ts.isExportDeclaration(statement) &&
			!statement.moduleSpecifier &&
			statement.exportClause !== undefined &&
			ts.isNamedExports(statement.exportClause) &&
			statement.exportClause.elements.some(
				(entry) => (entry.propertyName ?? entry.name).text === name
			)
		);
	});
}

function literalModuleReference(
	source: ts.SourceFile,
	node: ts.CallExpression | ts.ImportTypeNode,
	options: ts.CompilerOptions
): DeclarationModuleReference | RenameRefusal {
	const point = source.getLineAndCharacterOfPosition(node.getStart(source));
	const type = ts.isImportTypeNode(node) ? "import-type" : "import-dynamic";
	const location = `Line ${point.line + 1}, column ${point.character + 1}: ${type}`;
	const fail = (message: string): RenameRefusal => ({
		code: "UnsupportedTarget",
		message: `${location} ${message}`,
	});
	let specifier: ts.Node | undefined;
	if (ts.isImportTypeNode(node)) {
		if (ts.isLiteralTypeNode(node.argument)) {
			specifier = node.argument.literal;
		}
	} else {
		specifier = node.arguments[0];
	}
	if (!(specifier && ts.isStringLiteralLike(specifier))) {
		return fail("requires a literal module specifier.");
	}
	let json = false;
	if (ts.isImportTypeNode(node)) {
		const attributes = node.attributes;
		if (
			attributes &&
			(attributes.token !== ts.SyntaxKind.WithKeyword ||
				attributes.elements.length !== 1 ||
				!attributes.elements.every(
					(entry) =>
						entry.name.text === "resolution-mode" &&
						ts.isStringLiteral(entry.value) &&
						["import", "require"].includes(entry.value.text)
				))
		) {
			return fail(
				'only supports a literal "resolution-mode" import or require attribute.'
			);
		}
	} else if (node.arguments.length !== 1) {
		const optionsArgument = node.arguments[1];
		const withProperty =
			optionsArgument && ts.isObjectLiteralExpression(optionsArgument)
				? optionsArgument.properties[0]
				: undefined;
		const typeProperty =
			withProperty &&
			ts.isPropertyAssignment(withProperty) &&
			ts.isObjectLiteralExpression(withProperty.initializer)
				? withProperty.initializer.properties[0]
				: undefined;
		if (
			!(
				node.arguments.length === 2 &&
				optionsArgument &&
				ts.isObjectLiteralExpression(optionsArgument) &&
				optionsArgument.properties.length === 1 &&
				withProperty &&
				ts.isPropertyAssignment(withProperty) &&
				!ts.isComputedPropertyName(withProperty.name) &&
				withProperty.name.text === "with" &&
				ts.isObjectLiteralExpression(withProperty.initializer) &&
				withProperty.initializer.properties.length === 1 &&
				typeProperty &&
				ts.isPropertyAssignment(typeProperty) &&
				!ts.isComputedPropertyName(typeProperty.name) &&
				typeProperty.name.text === "type" &&
				ts.isStringLiteral(typeProperty.initializer) &&
				typeProperty.initializer.text === "json"
			)
		) {
			return fail(
				'only supports a literal { with: { type: "json" } } options object.'
			);
		}
		json = true;
	}
	return {
		start: specifier.getStart(source),
		end: specifier.getEnd(),
		specifier: detachText(specifier.text),
		type,
		resolutionMode: ts.getModeForUsageLocation(source, specifier, options),
		json,
		location,
	};
}

/** Return plain declaration facts only; the bounded compiler dies with this call. */
export function analyzeDeclarationMove(
	file: string,
	content: string,
	position: number,
	options: ts.CompilerOptions,
	groupPositions?: readonly number[]
): { selection?: DeclarationMoveSelection; error?: RenameRefusal } {
	if (
		!Number.isInteger(position) ||
		position < 0 ||
		position >= content.length
	) {
		return {
			error: {
				code: "InvalidPosition",
				message: "Position must be a valid zero-based UTF-16 name offset.",
			},
		};
	}
	const scope = createFileScopeLanguageService(file, content, options);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (
			!(program && source) ||
			program.getSyntacticDiagnostics(source).length > 0
		) {
			return {
				error: {
					code: "InvalidSource",
					message: "Selected source has invalid or unavailable syntax.",
				},
			};
		}
		if (!ts.isExternalModule(source) || source.isDeclarationFile) {
			return {
				error: {
					code: "UnsupportedTarget",
					message: "Declaration movement requires a non-ambient ESM module.",
				},
			};
		}
		const declaration = selectedDeclaration(
			source,
			position,
			groupPositions !== undefined
		);
		if ("code" in declaration) {
			return { error: declaration };
		}
		const statement = declarationStatement(declaration);
		const members = new Set<MovableDeclaration>([declaration]);
		for (const selectedPosition of groupPositions ?? []) {
			const member = selectedDeclaration(source, selectedPosition, true);
			if ("code" in member) {
				return { error: member };
			}
			members.add(member);
		}
		const selectedSpans = [...members].map((member) => {
			const selected = declarationStatement(member);
			return { start: selected.getStart(source), end: selected.getEnd() };
		});
		const memberBindings = new Set<ts.Declaration>(members);
		const memberStatements = new Set([...members].map(declarationStatement));
		const insideSelection = (offset: number) =>
			selectedSpans.some((span) => offset >= span.start && offset < span.end);
		const name = declaration.name;
		if (!(name && ts.isIdentifier(name))) {
			return {
				error: {
					code: "UnsupportedTarget",
					message: "An explicit declaration name is required.",
				},
			};
		}
		const checker = program.getTypeChecker();
		const root = checker.getSymbolAtLocation(name);
		if (!root || root.declarations?.length !== 1) {
			return {
				error: {
					code: "AmbiguousTarget",
					message: "Merged or overloaded declaration identity cannot be moved.",
				},
			};
		}
		if (hasSeparateRootExport(source, name.text)) {
			return {
				error: {
					code: "UnsupportedTarget",
					message:
						"Separate root export lists or default aliases cannot be moved.",
				},
			};
		}
		const typeOnly =
			ts.isTypeAliasDeclaration(declaration) ||
			ts.isInterfaceDeclaration(declaration);
		const imports = new Map<number, Set<string>>();
		const globals = new Set<string>();
		const moduleReferences: DeclarationModuleReference[] = [];
		let failure: RenameRefusal | undefined;
		const fail = (message: string) => {
			failure ??= { code: "UnsupportedTarget", message };
		};
		const visit = (node: ts.Node): void => {
			if (failure) {
				return;
			}
			if (
				ts.isImportTypeNode(node) ||
				(ts.isCallExpression(node) &&
					node.expression.kind === ts.SyntaxKind.ImportKeyword)
			) {
				const reference = literalModuleReference(source, node, options);
				if ("code" in reference) {
					failure = reference;
				} else {
					moduleReferences.push(reference);
				}
				if (ts.isImportTypeNode(node)) {
					for (const argument of node.typeArguments ?? []) {
						visit(argument);
					}
				}
				return;
			}
			if (
				ts.isMetaProperty(node) ||
				(ts.isCallExpression(node) &&
					ts.isIdentifier(node.expression) &&
					node.expression.text === "eval")
			) {
				const point = source.getLineAndCharacterOfPosition(
					node.getStart(source)
				);
				fail(
					`Line ${point.line + 1}, column ${point.character + 1}: ${node.getText(source)} depends on dynamic evaluation or its original module context.`
				);
				return;
			}
			if (ts.isIdentifier(node) && isLexicalIdentifier(node)) {
				const symbol = identifierSymbol(node, checker);
				const declarations = symbol?.declarations;
				if (
					symbol !== root &&
					!declarations?.every(
						(entry) =>
							entry.getStart(source) >= declaration.getStart(source) &&
							entry.getEnd() <= declaration.getEnd()
					)
				) {
					if (!declarations?.length) {
						if (FILE_CONTEXT_NAMES.has(node.text)) {
							const point = source.getLineAndCharacterOfPosition(
								node.getStart(source)
							);
							fail(
								`Line ${point.line + 1}, column ${point.character + 1}: file-context binding ${node.text} cannot move between modules.`
							);
						} else {
							globals.add(detachText(node.text));
						}
					} else if (declarations.length === 1 && declarations[0]) {
						const binding = declarations[0];
						if (memberBindings.has(binding)) {
							return;
						}
						const statement = importDeclaration(binding);
						if (
							!statement ||
							parentOf(statement) !== source ||
							!ts.isStringLiteral(statement.moduleSpecifier)
						) {
							fail(
								`Local dependency ${node.text} must be imported before its declaration can move.`
							);
						} else if (typeOnly && !explicitTypeImport(binding, statement)) {
							fail(
								`Type dependency ${node.text} requires an explicit type-only import.`
							);
						} else {
							const start = statement.getStart(source);
							const locals = imports.get(start) ?? new Set<string>();
							locals.add(detachText(node.text));
							imports.set(start, locals);
						}
					} else {
						fail(`Dependency ${node.text} has ambiguous declaration identity.`);
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(declaration);
		const references =
			scope.service
				.findReferences(file, name.getStart(source))
				?.flatMap((entry) => entry.references) ?? [];
		const outside = references.filter(
			(entry) =>
				entry.fileName === file && !insideSelection(entry.textSpan.start)
		);
		for (const entry of outside) {
			if (isLexicalWriteReference(source, entry)) {
				fail(
					"Writes to the selected binding outside its declaration cannot move."
				);
			}
			const identifier = identifierAt(source, entry.textSpan.start);
			if (typeOnly && !(identifier && isTypeReference(identifier))) {
				fail(
					"A moved type has a runtime-bearing or ambiguous source reference."
				);
			}
		}
		if (typeOnly) {
			const checkUnresolved = (node: ts.Node): void => {
				if (memberStatements.has(node)) {
					return;
				}
				if (
					ts.isIdentifier(node) &&
					node.text === name.text &&
					isLexicalIdentifier(node) &&
					!identifierSymbol(node, checker)
				) {
					fail(
						"An unresolved source reference may require the moved type as a runtime value."
					);
				}
				ts.forEachChild(node, checkUnresolved);
			};
			checkUnresolved(source);
		}
		if (failure) {
			return { error: failure };
		}
		const importedDependencies = [...imports]
			.map(([statementStart, locals]) => {
				const statement = source.statements.find(
					(entry) => entry.getStart(source) === statementStart
				);
				const retained: string[] = [];
				if (statement && ts.isImportDeclaration(statement)) {
					for (const binding of moduleStatementBindings(source, statement)) {
						if (
							locals.has(binding.local) &&
							scope.service
								.findReferences(file, binding.position)
								?.some((entry) =>
									entry.references.some(
										(reference) =>
											reference.fileName === file &&
											(reference.textSpan.start < statement.getStart(source) ||
												reference.textSpan.start >= statement.getEnd()) &&
											!insideSelection(reference.textSpan.start)
									)
								)
						) {
							retained.push(binding.local);
						}
					}
				}
				return { start: statementStart, locals: [...locals], retained };
			})
			.sort((left, right) => left.start - right.start);
		const start = attachedStart(source, statement);
		let kind: DeclarationMoveSelection["kind"] = "interface";
		if (ts.isFunctionDeclaration(declaration)) {
			kind = "function";
		} else if (ts.isTypeAliasDeclaration(declaration)) {
			kind = "type";
		} else if (ts.isVariableDeclaration(declaration)) {
			kind = "constant";
		}
		return {
			selection: {
				name: detachText(name.text),
				namePosition: name.getStart(source),
				kind,
				typeOnly,
				exported: hasModifier(statement, ts.SyntaxKind.ExportKeyword),
				exportAtDestination: true,
				start,
				end: statement.getEnd(),
				declarationStart: statement.getStart(source),
				text: detachText(content.slice(start, statement.getEnd())),
				sourceReferences: outside.length > 0,
				imports: importedDependencies,
				globals: [...globals],
				moduleReferences,
			},
		};
	} finally {
		scope.service.dispose();
	}
}
