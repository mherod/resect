import ts from "typescript";
import { isIdentifierName } from "./ast-utils.ts";
import { createSourceFileFromText } from "./source-file.ts";

export interface SignatureCallArgument {
	file: string;
	position: number;
	value: string;
}

export type SignatureParameter =
	| { from: number; name?: string }
	| { name: string; type: string; arguments: SignatureCallArgument[] };

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fields(value: Record<string, unknown>, allowed: string[]): boolean {
	return Object.keys(value).every((key) => allowed.includes(key));
}

export function primitiveArgument(node: ts.Node): boolean {
	if (ts.isParenthesizedExpression(node)) {
		return primitiveArgument(node.expression);
	}
	if (ts.isPrefixUnaryExpression(node)) {
		return (
			(node.operator === ts.SyntaxKind.MinusToken ||
				node.operator === ts.SyntaxKind.PlusToken) &&
			(ts.isNumericLiteral(node.operand) ||
				(node.operator === ts.SyntaxKind.MinusToken &&
					ts.isBigIntLiteral(node.operand)))
		);
	}
	return (
		ts.isStringLiteralLike(node) ||
		ts.isNumericLiteral(node) ||
		ts.isBigIntLiteral(node) ||
		node.kind === ts.SyntaxKind.TrueKeyword ||
		node.kind === ts.SyntaxKind.FalseKeyword ||
		node.kind === ts.SyntaxKind.NullKeyword
	);
}

function literalText(value: string): boolean {
	const source = createSourceFileFromText(
		"argument.ts",
		`const value = (${value});`
	);
	const statement = source.statements[0];
	const expression =
		statement && ts.isVariableStatement(statement)
			? statement.declarationList.declarations[0]?.initializer
			: undefined;
	return (
		source.statements.length === 1 &&
		expression !== undefined &&
		ts.isParenthesizedExpression(expression) &&
		expression.getText(source) === `(${value})` &&
		primitiveArgument(expression) &&
		!source.getChildren().some((node) => node.kind === ts.SyntaxKind.Unknown)
	);
}

function typeText(value: string): boolean {
	const source = createSourceFileFromText(
		"type.ts",
		`type Selected = ${value};`
	);
	const statement = source.statements[0];
	return (
		source.statements.length === 1 &&
		!!statement &&
		ts.isTypeAliasDeclaration(statement) &&
		statement.type.getText(source).trim() === value.trim() &&
		value.trim().length > 0
	);
}

/** One exact, transport-independent mapping contract. No supplied text executes. */
export function parseSignatureParameters(value: unknown): SignatureParameter[] {
	if (!Array.isArray(value)) {
		throw new Error("parameters must be an explicit array.");
	}
	const result: SignatureParameter[] = [];
	const indices = new Set<number>();
	let appended = false;
	for (const entry of value) {
		if (!record(entry)) {
			throw new Error("Each parameter must be an object.");
		}
		if ("from" in entry) {
			if (
				appended ||
				!fields(entry, ["from", "name"]) ||
				typeof entry.from !== "number" ||
				!Number.isSafeInteger(entry.from) ||
				entry.from < 0 ||
				indices.has(entry.from)
			) {
				throw new Error(
					"Retained parameters need unique nonnegative original indices and must precede appended parameters."
				);
			}
			if (
				entry.name !== undefined &&
				(typeof entry.name !== "string" || !isIdentifierName(entry.name))
			) {
				throw new Error("A replacement parameter name must be an identifier.");
			}
			indices.add(entry.from);
			result.push({
				from: entry.from,
				...(entry.name === undefined ? {} : { name: entry.name }),
			});
			continue;
		}
		appended = true;
		if (
			!fields(entry, ["name", "type", "arguments"]) ||
			typeof entry.name !== "string" ||
			!isIdentifierName(entry.name) ||
			typeof entry.type !== "string" ||
			!typeText(entry.type) ||
			!Array.isArray(entry.arguments)
		) {
			throw new Error(
				"An appended parameter requires an identifier name, explicit TypeScript type and per-call arguments."
			);
		}
		const args: SignatureCallArgument[] = [];
		for (const argument of entry.arguments) {
			if (
				!(
					record(argument) && fields(argument, ["file", "position", "value"])
				) ||
				typeof argument.file !== "string" ||
				argument.file.length === 0 ||
				typeof argument.position !== "number" ||
				!Number.isSafeInteger(argument.position) ||
				argument.position < 0 ||
				typeof argument.value !== "string" ||
				!literalText(argument.value)
			) {
				throw new Error(
					"Each appended argument requires a file, original callee position and primitive literal value."
				);
			}
			args.push({
				file: argument.file,
				position: argument.position,
				value: argument.value,
			});
		}
		result.push({ name: entry.name, type: entry.type, arguments: args });
	}
	return result;
}
