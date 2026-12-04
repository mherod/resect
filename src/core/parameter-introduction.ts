import ts from "typescript";
import {
	expressionAtRange,
	isIdentifierName,
	sourceComments,
} from "./ast-utils.ts";
import {
	type PrimitiveConstant,
	primitiveConstantValue,
} from "./primitive-constant.ts";
import { createSourceFileFromText, parentOf } from "./source-file.ts";
import type { TextChange } from "./text-changes.ts";

const MAX_SELECTION_LENGTH = 65_536;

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

function constantLiteral(value: PrimitiveConstant): string {
	if (typeof value === "bigint") {
		return `${value}n`;
	}
	if (typeof value === "number" && Object.is(value, -0)) {
		return "-0";
	}
	return JSON.stringify(value);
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
	const selected = expressionAtRange(source, start, end);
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
	const value = primitiveConstantValue(selected);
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
