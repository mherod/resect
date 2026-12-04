import ts from "typescript";

export type PrimitiveConstant = number | string | boolean | bigint | null;
const MAX_CONSTANT_NODES = 256;
const MAX_CONSTANT_DEPTH = 64;

function numericOperation(
	kind: ts.SyntaxKind,
	left: number,
	right: number
): number {
	if (kind === ts.SyntaxKind.PlusToken) {
		return left + right;
	}
	if (kind === ts.SyntaxKind.MinusToken) {
		return left - right;
	}
	if (kind === ts.SyntaxKind.AsteriskToken) {
		return left * right;
	}
	if (kind === ts.SyntaxKind.SlashToken) {
		return left / right;
	}
	if (kind === ts.SyntaxKind.PercentToken) {
		return left % right;
	}
	if (kind === ts.SyntaxKind.AsteriskAsteriskToken) {
		return left ** right;
	}
	throw new Error("The selected constant operator is unsupported.");
}

function binaryPrimitiveConstant(
	kind: ts.SyntaxKind,
	left: PrimitiveConstant,
	right: PrimitiveConstant
): PrimitiveConstant {
	if (kind === ts.SyntaxKind.AmpersandAmpersandToken) {
		return left && right;
	}
	if (kind === ts.SyntaxKind.BarBarToken) {
		if (left) {
			return left;
		}
		return right;
	}
	if (kind === ts.SyntaxKind.QuestionQuestionToken) {
		return left ?? right;
	}
	if (
		kind === ts.SyntaxKind.PlusToken &&
		typeof left === "string" &&
		typeof right === "string"
	) {
		return left + right;
	}
	if (typeof left === "number" && typeof right === "number") {
		return numericOperation(kind, left, right);
	}
	throw new Error(
		"Only finite numeric arithmetic, string addition and closed logical constants are supported."
	);
}

/** Interpret only closed primitive AST nodes; source text is never executed. */
export function primitiveConstantValue(
	expression: ts.Expression,
	resolveIdentifier?: (node: ts.Identifier) => PrimitiveConstant | undefined
): PrimitiveConstant {
	let count = 0;
	const visit = (node: ts.Expression, depth: number): PrimitiveConstant => {
		if (++count > MAX_CONSTANT_NODES || depth > MAX_CONSTANT_DEPTH) {
			throw new Error(
				"The selected constant exceeds the supported complexity limit."
			);
		}
		const value = evaluate(node, depth);
		if (typeof value === "number" && !Number.isFinite(value)) {
			throw new Error(
				"The selected constant has a non-finite or unrepresentable value."
			);
		}
		return value;
	};
	const evaluate = (node: ts.Expression, depth: number): PrimitiveConstant => {
		if (ts.isIdentifier(node) && resolveIdentifier) {
			const resolved = resolveIdentifier(node);
			if (resolved !== undefined) {
				return resolved;
			}
		}
		if (ts.isStringLiteralLike(node)) {
			return node.text;
		}
		if (ts.isNumericLiteral(node)) {
			return Number(node.text);
		}
		if (ts.isBigIntLiteral(node)) {
			return BigInt(node.text.replaceAll("_", "").slice(0, -1));
		}
		if (node.kind === ts.SyntaxKind.TrueKeyword) {
			return true;
		}
		if (node.kind === ts.SyntaxKind.FalseKeyword) {
			return false;
		}
		if (node.kind === ts.SyntaxKind.NullKeyword) {
			return null;
		}
		if (ts.isParenthesizedExpression(node)) {
			return visit(node.expression, depth + 1);
		}
		if (ts.isPrefixUnaryExpression(node)) {
			const operand = visit(node.operand, depth + 1);
			if (node.operator === ts.SyntaxKind.ExclamationToken) {
				return !operand;
			}
			if (
				node.operator === ts.SyntaxKind.PlusToken &&
				typeof operand === "number"
			) {
				return operand;
			}
			if (
				node.operator === ts.SyntaxKind.MinusToken &&
				(typeof operand === "number" || typeof operand === "bigint")
			) {
				return -operand;
			}
			throw new Error(
				"The selected unary constant operator is unsupported or may throw."
			);
		}
		if (ts.isBinaryExpression(node)) {
			return binaryPrimitiveConstant(
				node.operatorToken.kind,
				visit(node.left, depth + 1),
				visit(node.right, depth + 1)
			);
		}
		throw new Error(
			"Select a scope-independent primitive constant without reads, calls, allocation or effects."
		);
	};
	return visit(expression, 0);
}
