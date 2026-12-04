import ts from "typescript";
import {
	blockScopedDeclarationKind,
	hasModifier,
	sourceComments,
} from "./ast-utils.ts";
import {
	type ConstantPlacement,
	constantPlacement,
} from "./constant-extraction-selection.ts";
import {
	identifierAt,
	identifierSymbol,
	lexicalIdentifierIndex,
} from "./lexical-identifiers.ts";
import { primitiveConstantValue } from "./primitive-constant.ts";
import { createSourceFileFromText, parentOf } from "./source-file.ts";

export interface ConstantInliningTarget {
	declaration: ts.VariableDeclaration;
	name: ts.Identifier;
	initializer: ts.Expression;
	statement: ts.VariableStatement;
	reference: ts.Identifier;
	consumer: ts.Expression;
	placement: ConstantPlacement;
}

function hasLoopOwner(node: ts.Node): boolean {
	let current: ts.Node | undefined = node;
	while (current && !ts.isFunctionLike(current)) {
		if (ts.isIterationStatement(current, false)) {
			return true;
		}
		current = parentOf(current);
	}
	return false;
}

function hasConditionalEvaluation(node: ts.Node): boolean {
	if (
		ts.isConditionalExpression(node) ||
		(ts.isBinaryExpression(node) &&
			[
				ts.SyntaxKind.AmpersandAmpersandToken,
				ts.SyntaxKind.BarBarToken,
				ts.SyntaxKind.QuestionQuestionToken,
			].includes(node.operatorToken.kind))
	) {
		return true;
	}
	return ts.forEachChild(node, hasConditionalEvaluation) ?? false;
}

function hasDocumentationReference(
	source: ts.SourceFile,
	name: string
): boolean {
	for (const comment of sourceComments(source.text)) {
		if (!comment.startsWith("/**")) {
			continue;
		}
		const parsed = createSourceFileFromText(
			"documentation.ts",
			`${comment}\nconst documentation = 0;`
		);
		const declaration = parsed.statements[0];
		if (!declaration) {
			continue;
		}
		const matches = (node: ts.Node): boolean =>
			(ts.isIdentifier(node) && node.text === name) ||
			(ts.forEachChild(node, matches) ?? false);
		if (ts.getJSDocCommentsAndTags(declaration).some(matches)) {
			return true;
		}
	}
	return false;
}

/** Selection is one local declaration and its sole compiler-resolved read. */
export function selectConstantInlining(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	service: ts.LanguageService,
	position: number
): ConstantInliningTarget {
	const selected = identifierAt(source, position);
	const symbol = selected && identifierSymbol(selected, checker);
	const declaration =
		symbol?.declarations?.length === 1 ? symbol.declarations[0] : undefined;
	const list = parentOf(declaration);
	const statement = parentOf(list);
	if (
		!(
			declaration &&
			ts.isVariableDeclaration(declaration) &&
			ts.isIdentifier(declaration.name) &&
			declaration.initializer &&
			list &&
			ts.isVariableDeclarationList(list) &&
			list.declarations.length === 1 &&
			blockScopedDeclarationKind(list) === "const" &&
			statement &&
			ts.isVariableStatement(statement) &&
			!hasModifier(statement, ts.SyntaxKind.ExportKeyword)
		)
	) {
		throw new Error(
			"Select one initialized local const identifier without destructuring or multiple declarators."
		);
	}
	const initializerPlacement = constantPlacement(declaration.initializer);
	if (!(initializerPlacement?.functionOwner && !hasLoopOwner(statement))) {
		throw new Error(
			"Select a constant in a function-owned block outside loops, ambient and namespace contexts."
		);
	}
	const references = [...lexicalIdentifierIndex(source).values()].filter(
		(node) =>
			identifierSymbol(node, checker) === symbol && node !== declaration.name
	);
	const reference = references[0];
	if (
		references.length !== 1 ||
		!reference ||
		hasDocumentationReference(source, declaration.name.text)
	) {
		throw new Error(
			"The local constant must have exactly one runtime read and no other type or documentation references."
		);
	}
	const compilerReferences =
		service
			.findReferences(source.fileName, declaration.name.getStart(source))
			?.flatMap((group) => group.references) ?? [];
	if (
		compilerReferences.length !== 2 ||
		compilerReferences.some(
			(entry) =>
				entry.fileName !== source.fileName ||
				(entry.textSpan.start !== declaration.name.getStart(source) &&
					(entry.textSpan.start !== reference.getStart(source) ||
						entry.isWriteAccess))
		)
	) {
		throw new Error(
			"The compiler cannot prove exactly one declaration and one read without writes."
		);
	}
	let consumer: ts.Expression = reference;
	let placement = constantPlacement(consumer);
	while (!placement) {
		const parent = parentOf(consumer);
		if (!(parent && ts.isExpression(parent))) {
			throw new Error(
				"The sole read must be in a whole return value or single local initializer."
			);
		}
		consumer = parent;
		placement = constantPlacement(consumer);
	}
	const index = initializerPlacement.block.statements.indexOf(statement);
	if (
		placement.block !== initializerPlacement.block ||
		initializerPlacement.block.statements[index + 1] !== placement.statement ||
		placement.functionOwner !== initializerPlacement.functionOwner ||
		hasConditionalEvaluation(consumer) ||
		hasConditionalEvaluation(declaration.initializer)
	) {
		throw new Error(
			"Inlining requires an adjacent consumer in the same block without conditional, closure or evaluation-order changes."
		);
	}
	const value = primitiveConstantValue(declaration.initializer);
	primitiveConstantValue(consumer, (node) =>
		identifierSymbol(node, checker) === symbol ? value : undefined
	);
	return {
		declaration,
		name: declaration.name,
		initializer: declaration.initializer,
		statement,
		reference,
		consumer,
		placement,
	};
}
