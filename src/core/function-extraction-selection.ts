import ts from "typescript";
import {
	blockScopedDeclarationKind,
	hasModifier,
	isIdentifierName,
} from "./ast-utils.ts";
import {
	identifierSymbol,
	isLexicalIdentifier,
	isLexicalWriteReference,
} from "./lexical-identifiers.ts";
import { hasUnsafeLexicalScope, type RenameRefusal } from "./lexical-rename.ts";
import { parentOf } from "./source-file.ts";

export interface FunctionExtractionRange {
	start: number;
	end: number;
	statements: readonly ts.Statement[];
	inputs: Map<string, { symbol: ts.Symbol; type: ts.Type }>;
	output?: { name: string; kind: "const" | "let"; type: ts.Type };
}

const unsupported = (message: string): RenameRefusal => ({
	code: "UnsupportedTarget",
	message,
});

function inside(
	node: ts.Node,
	source: ts.SourceFile,
	start: number,
	end: number
): boolean {
	return node.getStart(source) >= start && node.getEnd() <= end;
}

function enclosingFunction(
	node: ts.Node
): ts.FunctionLikeDeclaration | undefined {
	let current = parentOf(node);
	while (current) {
		if (
			ts.isFunctionDeclaration(current) ||
			ts.isFunctionExpression(current) ||
			ts.isArrowFunction(current)
		) {
			return current;
		}
		if (ts.isClassLike(current) || ts.isModuleBlock(current)) {
			return undefined;
		}
		current = parentOf(current);
	}
	return undefined;
}

function selectedStatements(
	source: ts.SourceFile,
	start: number,
	end: number
): readonly ts.Statement[] | undefined {
	const visit = (node: ts.Node): readonly ts.Statement[] | undefined => {
		if (node.getEnd() < end || node.getFullStart() > start) {
			return undefined;
		}
		if (ts.isBlock(node)) {
			const statements = node.statements.filter((statement) =>
				inside(statement, source, start, end)
			);
			const first = statements[0];
			const last = statements.at(-1);
			if (
				first &&
				last &&
				!source.text.slice(start, first.getStart(source)).trim() &&
				!source.text.slice(last.getEnd(), end).trim()
			) {
				return statements;
			}
		}
		return ts.forEachChild(node, visit);
	};
	return visit(source);
}

function unsupportedSyntax(node: ts.Node): string | undefined {
	if (
		ts.isAwaitExpression(node) ||
		ts.isYieldExpression(node) ||
		node.kind === ts.SyntaxKind.ThisKeyword ||
		node.kind === ts.SyntaxKind.SuperKeyword ||
		(ts.isIdentifier(node) && node.text === "arguments") ||
		(ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.NewKeyword)
	) {
		return `Extraction cannot preserve ${node.getText()} in this execution context.`;
	}
	if (
		ts.isFunctionDeclaration(node) ||
		ts.isFunctionExpression(node) ||
		ts.isArrowFunction(node) ||
		ts.isMethodDeclaration(node) ||
		ts.isGetAccessorDeclaration(node) ||
		ts.isSetAccessorDeclaration(node) ||
		ts.isClassLike(node)
	) {
		return "Nested functions, methods and classes may capture a relocated binding.";
	}
	return ts.forEachChild(node, unsupportedSyntax);
}

function declarationName(
	declaration: ts.Declaration
): ts.Identifier | undefined {
	if (
		(ts.isVariableDeclaration(declaration) ||
			ts.isParameter(declaration) ||
			ts.isBindingElement(declaration) ||
			ts.isFunctionDeclaration(declaration)) &&
		declaration.name &&
		ts.isIdentifier(declaration.name)
	) {
		return declaration.name;
	}
	return undefined;
}

function variableKind(
	declaration: ts.Declaration
): "const" | "let" | undefined {
	let current: ts.Node | undefined = declaration;
	while (current && !ts.isStatement(current)) {
		if (ts.isVariableDeclarationList(current)) {
			return blockScopedDeclarationKind(current);
		}
		current = parentOf(current);
	}
	return undefined;
}

function isParameterBinding(declaration: ts.Declaration): boolean {
	let current: ts.Node | undefined = declaration;
	while (current && !ts.isStatement(current)) {
		if (ts.isParameter(current)) {
			return true;
		}
		current = parentOf(current);
	}
	return false;
}

/** TypeScript's refactor supports broader control flow. Keep this product slice
 * conservative before asking the compiler to generate any edits. */
export function analyzeFunctionExtractionRange(
	source: ts.SourceFile,
	service: ts.LanguageService,
	checker: ts.TypeChecker,
	start: number,
	end: number,
	name: string
): FunctionExtractionRange | RenameRefusal {
	if (
		!(Number.isInteger(start) && Number.isInteger(end)) ||
		start < 0 ||
		end <= start ||
		end > source.text.length
	) {
		return {
			code: "InvalidPosition",
			message:
				"Start and end must select a non-empty UTF-16 range within the source.",
		};
	}
	if (!isIdentifierName(name)) {
		return {
			code: "InvalidName",
			message: "The helper name must be a valid identifier.",
		};
	}
	if (!ts.isExternalModule(source) || source.isDeclarationFile) {
		return unsupported("Select statements in an executable TypeScript module.");
	}
	if (hasUnsafeLexicalScope(source)) {
		return unsupported(
			"Dynamic evaluation or runtime scope aliasing prevents a safe extraction."
		);
	}
	const statements = selectedStatements(source, start, end);
	const first = statements?.[0];
	const owner = first && enclosingFunction(first);
	if (!(statements && first && owner)) {
		return {
			code: "InvalidPosition",
			message:
				"Select complete contiguous statements in one block inside a function.",
		};
	}
	if (owner.asteriskToken || hasModifier(owner, ts.SyntaxKind.AsyncKeyword)) {
		return unsupported(
			"Async and generator function extraction is unsupported."
		);
	}
	for (const statement of statements) {
		if (
			!(
				ts.isVariableStatement(statement) || ts.isExpressionStatement(statement)
			) ||
			(ts.isVariableStatement(statement) &&
				blockScopedDeclarationKind(statement.declarationList) === undefined) ||
			(ts.isExpressionStatement(statement) &&
				ts.isStringLiteral(statement.expression))
		) {
			return unsupported(
				"Only straight-line const/let declarations and expression statements can be extracted; directives, var and control flow are unsupported."
			);
		}
		const error = unsupportedSyntax(statement);
		if (error) {
			return unsupported(error);
		}
	}
	const identifiers: ts.Identifier[] = [];
	const lexicalNames = new Set<string>();
	const visit = (node: ts.Node): void => {
		if (ts.isIdentifier(node) && isLexicalIdentifier(node)) {
			lexicalNames.add(node.text);
			if (inside(node, source, start, end)) {
				identifiers.push(node);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	if (lexicalNames.has(name)) {
		return {
			code: "NameConflict",
			message: `The helper name "${name}" already participates in a lexical binding or reference.`,
		};
	}
	const inputs = new Map<string, { symbol: ts.Symbol; type: ts.Type }>();
	const outputs: { name: string; kind: "const" | "let"; type: ts.Type }[] = [];
	const seen = new Set<ts.Symbol>();
	for (const identifier of identifiers) {
		const symbol = identifierSymbol(identifier, checker);
		if (!symbol) {
			return {
				code: "UnresolvedTarget",
				message: `Cannot resolve selected dependency "${identifier.text}".`,
			};
		}
		if (seen.has(symbol)) {
			continue;
		}
		seen.add(symbol);
		const declarations = symbol.declarations ?? [];
		const selectedDeclaration = declarations.find(
			(declaration) =>
				declaration.getSourceFile() === source &&
				inside(declaration, source, start, end)
		);
		const references =
			service
				.findReferences(source.fileName, identifier.getStart(source))
				?.flatMap((group) => group.references)
				.filter((entry) => entry.fileName === source.fileName) ?? [];
		if (selectedDeclaration) {
			const binding = declarationName(selectedDeclaration);
			const outside = references.filter(
				(entry) => entry.textSpan.start < start || entry.textSpan.start >= end
			);
			if (outside.some((entry) => entry.textSpan.start < start)) {
				return unsupported(
					`Selected binding "${identifier.text}" is referenced before the selection, possibly by a closure.`
				);
			}
			if (outside.length > 0) {
				const kind = variableKind(selectedDeclaration);
				if (!(binding && kind)) {
					return unsupported(
						"Only a selected const/let binding can escape the helper."
					);
				}
				outputs.push({
					name: binding.text,
					kind,
					type: checker.getTypeAtLocation(binding),
				});
			}
			continue;
		}
		if (
			references.some(
				(entry) =>
					isLexicalWriteReference(source, entry) &&
					entry.textSpan.start >= start &&
					entry.textSpan.start < end
			)
		) {
			return unsupported(
				`The selection writes outer binding "${identifier.text}".`
			);
		}
		const local = declarations.find(
			(declaration) =>
				declaration.getSourceFile() === source &&
				enclosingFunction(declaration) !== undefined
		);
		if (!(local && symbol.valueDeclaration)) {
			continue;
		}
		const binding = declarationName(local);
		if (!binding) {
			return unsupported(
				`Cannot represent local dependency "${identifier.text}" as a stable input.`
			);
		}
		if (
			references.some(
				(entry) =>
					isLexicalWriteReference(source, entry) &&
					entry.textSpan.start !== binding.getStart(source)
			)
		) {
			return unsupported(
				`Local input "${binding.text}" is reassigned outside its declaration.`
			);
		}
		if (
			!isParameterBinding(local) &&
			checker.getTypeOfSymbolAtLocation(symbol, identifier).getCallSignatures()
				.length > 0
		) {
			return unsupported(
				`Local callable "${binding.text}" may capture a relocated binding.`
			);
		}
		inputs.set(binding.text, {
			symbol,
			type: checker.getTypeAtLocation(identifier),
		});
	}
	if (outputs.length > 1) {
		return unsupported(
			"More than one selected binding is used outside the selection."
		);
	}
	return {
		start,
		end,
		statements,
		inputs,
		...(outputs[0] ? { output: outputs[0] } : {}),
	};
}
