/**
 * Abstraction boundary for the TypeScript Compiler API.
 *
 * Command-layer files should import `ts` from here rather than directly from
 * `"typescript"`. This ensures that if the underlying parser ever changes,
 * only the `core/` layer needs to be updated.
 */
import ts from "typescript";

export { default } from "typescript";

/** Select one complete expression without expanding a UTF-16 half-open range. */
export function expressionAtRange(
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

/** Collect comment tokens without mistaking strings for source comments. */
export function sourceComments(text: string): string[] {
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

/** An ECMAScript IdentifierName, including keywords allowed as export names. */
export function isIdentifierName(name: string): boolean {
	const scanner = ts.createScanner(
		ts.ScriptTarget.Latest,
		false,
		ts.LanguageVariant.Standard,
		name
	);
	const token = scanner.scan();
	return (
		(token === ts.SyntaxKind.Identifier ||
			(token >= ts.SyntaxKind.FirstKeyword &&
				token <= ts.SyntaxKind.LastKeyword)) &&
		scanner.getTokenText() === name &&
		!name.includes("\\") &&
		scanner.scan() === ts.SyntaxKind.EndOfFileToken
	);
}

/**
 * Check whether an AST node carries a given modifier keyword (such as
 * `export` or `default`). Returns false for nodes that cannot have modifiers.
 */
export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
	if (!ts.canHaveModifiers(node)) {
		return false;
	}
	return (
		ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false
	);
}

/** Distinguish block-scoped value declarations from var and resource bindings. */
export function blockScopedDeclarationKind(
	declarations: ts.VariableDeclarationList
): "const" | "let" | undefined {
	const kind = declarations.getFirstToken()?.kind;
	if (kind === ts.SyntaxKind.ConstKeyword) {
		return "const";
	}
	return kind === ts.SyntaxKind.LetKeyword ? "let" : undefined;
}

/** Check whether an AST node has the `export` modifier keyword. */
export function hasExportModifier(node: ts.Node): boolean {
	return hasModifier(node, ts.SyntaxKind.ExportKeyword);
}

/** Check whether an AST node has the `default` modifier keyword. */
export function hasDefaultModifier(node: ts.Node): boolean {
	return hasModifier(node, ts.SyntaxKind.DefaultKeyword);
}
