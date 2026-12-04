import ts from "typescript";
import { blockScopedDeclarationKind, hasModifier } from "./ast-utils.ts";
import { parentOf } from "./source-file.ts";

export interface ConstantPlacement {
	statement: ts.Statement;
	block: ts.Block;
	declaration?: ts.VariableDeclaration;
	functionOwner?: ts.SignatureDeclaration;
	contextType?: ts.TypeNode;
}

function containingFunction(
	node: ts.Node
): ts.SignatureDeclaration | undefined {
	let current = parentOf(node);
	while (current) {
		if (ts.isFunctionLike(current)) {
			return current;
		}
		current = parentOf(current);
	}
	return undefined;
}

/** Whole statement expressions cross no unselected runtime evaluations. */
export function constantPlacement(
	selected: ts.Expression
): ConstantPlacement | undefined {
	const parent = parentOf(selected);
	let statement: ts.Statement;
	let declaration: ts.VariableDeclaration | undefined;
	if (
		parent &&
		ts.isReturnStatement(parent) &&
		parent.expression === selected
	) {
		statement = parent;
	} else if (
		parent &&
		ts.isVariableDeclaration(parent) &&
		parent.initializer === selected &&
		ts.isIdentifier(parent.name)
	) {
		const list = parentOf(parent);
		const owner = parentOf(list);
		if (
			!(
				list &&
				ts.isVariableDeclarationList(list) &&
				list.declarations.length === 1 &&
				blockScopedDeclarationKind(list) &&
				owner &&
				ts.isVariableStatement(owner)
			)
		) {
			return undefined;
		}
		statement = owner;
		declaration = parent;
	} else {
		return undefined;
	}
	const block = parentOf(statement);
	if (!(block && ts.isBlock(block))) {
		return undefined;
	}
	let ancestor: ts.Node | undefined = statement;
	while (ancestor) {
		if (
			ts.isModuleDeclaration(ancestor) ||
			hasModifier(ancestor, ts.SyntaxKind.DeclareKeyword)
		) {
			return undefined;
		}
		ancestor = parentOf(ancestor);
	}
	const functionOwner = containingFunction(statement);
	return {
		statement,
		block,
		declaration,
		functionOwner,
		contextType: declaration ? declaration.type : functionOwner?.type,
	};
}

export function unsupportedConstantExpression(
	selected: ts.Expression
): boolean {
	let value = selected;
	while (
		ts.isParenthesizedExpression(value) ||
		ts.isAsExpression(value) ||
		ts.isTypeAssertionExpression(value) ||
		ts.isNonNullExpression(value) ||
		ts.isSatisfiesExpression(value)
	) {
		value = value.expression;
	}
	if (
		ts.isArrowFunction(value) ||
		(ts.isFunctionExpression(value) && !value.name) ||
		ts.isClassExpression(value)
	) {
		return true;
	}
	const visit = (node: ts.Node): boolean => {
		if (
			ts.isAwaitExpression(node) ||
			ts.isYieldExpression(node) ||
			ts.isDeleteExpression(node) ||
			ts.isPostfixUnaryExpression(node) ||
			ts.isClassExpression(node)
		) {
			return true;
		}
		if (
			ts.isPrefixUnaryExpression(node) &&
			(node.operator === ts.SyntaxKind.PlusPlusToken ||
				node.operator === ts.SyntaxKind.MinusMinusToken)
		) {
			return true;
		}
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
			node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
		) {
			return true;
		}
		// Creating a nested function does not evaluate its body.
		return ts.isFunctionLike(node)
			? false
			: (ts.forEachChild(node, visit) ?? false);
	};
	return visit(selected);
}

const TYPE_FORMAT = ts.TypeFormatFlags.NoTruncation;

export function constantTypeState(
	checker: ts.TypeChecker,
	selected: ts.Expression,
	placement: ConstantPlacement
): string {
	const shape = (node: ts.Node) => {
		const type = checker.getTypeAtLocation(node);
		return [type.flags, checker.typeToString(type, node, TYPE_FORMAT)];
	};
	const signature =
		placement.functionOwner &&
		checker.getSignatureFromDeclaration(placement.functionOwner);
	return JSON.stringify({
		expression: shape(selected),
		binding: placement.declaration && shape(placement.declaration.name),
		function:
			signature &&
			checker.signatureToString(
				signature,
				placement.functionOwner,
				TYPE_FORMAT
			),
	});
}
