import ts from "typescript";
import { isIdentifierName, sourceComments } from "./ast-utils.ts";
import { createSourceFileFromText, parentOf } from "./source-file.ts";
import type { TextChange } from "./text-changes.ts";

type Constant = number | string | boolean | bigint | null;
const MAX_SELECTION_LENGTH = 65_536;
const MAX_CONSTANT_NODES = 256;
const MAX_CONSTANT_DEPTH = 64;

export interface ParameterIntroductionSelection {
	name: string;
	start: number;
	end: number;
	position: number;
	type: "number" | "string" | "boolean" | "bigint" | "null";
	value: string;
	bodyPath: number[];
	kind: ts.SyntaxKind;
	text: string;
}

function children(node: ts.Node): ts.Node[] {
	const result: ts.Node[] = [];
	ts.forEachChild(node, (child) => {
		result.push(child);
	});
	return result;
}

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

function binaryConstant(
	kind: ts.SyntaxKind,
	left: Constant,
	right: Constant
): Constant {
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
function constantValue(expression: ts.Expression): Constant {
	let count = 0;
	const visit = (node: ts.Expression, depth: number): Constant => {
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
	const evaluate = (node: ts.Expression, depth: number): Constant => {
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
			return binaryConstant(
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

function constantLiteral(value: Constant): string {
	if (typeof value === "bigint") {
		return `${value}n`;
	}
	if (typeof value === "number" && Object.is(value, -0)) {
		return "-0";
	}
	return JSON.stringify(value);
}

function exactExpression(
	source: ts.SourceFile,
	start: number,
	end: number
): ts.Expression | undefined {
	const visit = (node: ts.Node): ts.Expression | undefined => {
		if (start < node.getStart(source) || end > node.getEnd()) {
			return undefined;
		}
		if (
			node.getStart(source) === start &&
			node.getEnd() === end &&
			ts.isExpression(node)
		) {
			return node;
		}
		return ts.forEachChild(node, visit);
	};
	return visit(source);
}

function containingBody(node: ts.Expression): {
	body: ts.Block;
	name: ts.Identifier;
} {
	let current: ts.Node | undefined = node;
	let parent = parentOf(current);
	while (parent && !ts.isFunctionLike(parent)) {
		if (
			ts.isTypeNode(parent) ||
			ts.isEnumDeclaration(parent) ||
			ts.isClassLike(parent) ||
			(ts.isTaggedTemplateExpression(parent) && parent.template === current) ||
			ts.isJsxAttribute(parent) ||
			(ts.isPropertyAssignment(parent) && parent.name === current) ||
			(ts.isExpressionStatement(parent) && ts.isStringLiteral(node))
		) {
			throw new Error(
				"Select a function-body expression value, not a class, enum, template, property name, type, JSX attribute or directive."
			);
		}
		current = parent;
		parent = parentOf(current);
	}
	if (
		!(
			parent &&
			ts.isFunctionDeclaration(parent) &&
			parent.name &&
			parent.body &&
			current === parent.body
		)
	) {
		throw new Error(
			"Select an expression inside the body of the nearest supported named function declaration."
		);
	}
	return { body: parent.body, name: parent.name };
}

export function selectParameterIntroduction(
	file: string,
	content: string,
	name: string,
	start: number,
	end: number
): ParameterIntroductionSelection {
	if (
		!(Number.isSafeInteger(start) && Number.isSafeInteger(end)) ||
		start < 0 ||
		end <= start ||
		end > content.length ||
		end - start > MAX_SELECTION_LENGTH
	) {
		throw new Error(
			"Select one complete expression using a valid nonempty UTF-16 range of at most 65,536 units."
		);
	}
	if (typeof name !== "string" || !isIdentifierName(name)) {
		throw new Error("The parameter name must be an identifier.");
	}
	const source = createSourceFileFromText(file, content);
	const selected = exactExpression(source, start, end);
	if (!selected) {
		throw new Error(
			"The selection must cover exactly one complete expression."
		);
	}
	const owner = containingBody(selected);
	const bodyPath: number[] = [];
	let node: ts.Node = selected;
	while (node !== owner.body) {
		const parent = parentOf(node);
		if (!parent) {
			throw new Error("The selected expression has no stable body identity.");
		}
		const index = children(parent).indexOf(node);
		if (index < 0) {
			throw new Error("The selected expression is not a supported body child.");
		}
		bodyPath.unshift(index);
		node = parent;
	}
	const value = constantValue(selected);
	const type = value === null ? "null" : typeof value;
	if (
		type !== "number" &&
		type !== "string" &&
		type !== "boolean" &&
		type !== "bigint" &&
		type !== "null"
	) {
		throw new Error("The selected constant type is unsupported.");
	}
	return {
		name,
		start,
		end,
		position: owner.name.getStart(source),
		type,
		value: constantLiteral(value),
		bodyPath,
		kind: selected.kind,
		text: selected.getText(source),
	};
}

/** Appending arguments preserves existing child identities, including recursive arguments. */
export function parameterExpressionReplacement(
	source: ts.SourceFile,
	body: ts.Block,
	selection: ParameterIntroductionSelection,
	temporary: string
): TextChange {
	let node: ts.Node | undefined = body;
	for (const index of selection.bodyPath) {
		node = node && children(node)[index];
	}
	if (
		node?.kind !== selection.kind ||
		node.getText(source) !== selection.text
	) {
		throw new Error(
			"The selected expression moved outside its original AST identity."
		);
	}
	const comments = sourceComments(selection.text);
	const newline = source.text.includes("\r\n") ? "\r\n" : "\n";
	return {
		start: node.getStart(source),
		end: node.getEnd(),
		// Opening the parentheses before a line comment also prevents return ASI.
		newText: comments.length
			? `(${comments.join(newline)}${newline}${temporary})`
			: temporary,
	};
}
