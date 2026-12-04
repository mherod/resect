import ts from "typescript";
import { parentOf } from "./source-file.ts";

export function identifierAt(
	source: ts.SourceFile,
	position: number
): ts.Identifier | undefined;
export function identifierAt(
	source: ts.SourceFile,
	position: number,
	includePrivate: true
): ts.Identifier | ts.PrivateIdentifier | undefined;
export function identifierAt(
	source: ts.SourceFile,
	position: number,
	includePrivate = false
): ts.Identifier | ts.PrivateIdentifier | undefined {
	const visit = (
		node: ts.Node
	): ts.Identifier | ts.PrivateIdentifier | undefined => {
		if (position < node.getStart(source) || position >= node.getEnd()) {
			return undefined;
		}
		return ts.isIdentifier(node) ||
			(includePrivate && ts.isPrivateIdentifier(node))
			? node
			: ts.forEachChild(node, visit);
	};
	return visit(source);
}

/** Property names and labels are not lexical references, even when the checker
 * associates a symbol with them. Computed keys still visit their expressions. */
export function isLexicalIdentifier(node: ts.Identifier): boolean {
	const parent = parentOf(node);
	if (!parent) {
		return false;
	}
	// The identifier-shaped `const` in a const assertion is syntax, not a binding.
	if (ts.isConstTypeReference(parent)) {
		return false;
	}
	if (
		((ts.isPropertyAccessExpression(parent) || ts.isQualifiedName(parent)) &&
			(ts.isPropertyAccessExpression(parent) ? parent.name : parent.right) ===
				node) ||
		(ts.isBindingElement(parent) && parent.propertyName === node) ||
		(ts.isImportSpecifier(parent) && parent.propertyName === node) ||
		(ts.isExportSpecifier(parent) &&
			(parent.parent.parent.moduleSpecifier !== undefined ||
				(parent.name === node && parent.propertyName !== undefined))) ||
		((ts.isLabeledStatement(parent) ||
			ts.isBreakStatement(parent) ||
			ts.isContinueStatement(parent)) &&
			parent.label === node) ||
		(ts.isJsxAttribute(parent) && parent.name === node) ||
		ts.isJsxNamespacedName(parent)
	) {
		return false;
	}
	return !(
		(ts.isPropertyAssignment(parent) ||
			ts.isPropertyDeclaration(parent) ||
			ts.isPropertySignature(parent) ||
			ts.isMethodDeclaration(parent) ||
			ts.isMethodSignature(parent) ||
			ts.isGetAccessorDeclaration(parent) ||
			ts.isSetAccessorDeclaration(parent) ||
			ts.isEnumMember(parent)) &&
		parent.name === node
	);
}

export function identifierSymbol(
	node: ts.Identifier,
	checker: ts.TypeChecker
): ts.Symbol | undefined {
	const parent = parentOf(node);
	if (parent && ts.isShorthandPropertyAssignment(parent)) {
		return checker.getShorthandAssignmentValueSymbol(parent);
	}
	if (parent && ts.isExportSpecifier(parent)) {
		return checker.getExportSpecifierLocalTargetSymbol(parent);
	}
	return checker.getSymbolAtLocation(node);
}

/** A private spelling can still be exposed by a local alias or export assignment. */
export function isExportedBinding(
	symbol: ts.Symbol,
	source: ts.SourceFile,
	checker: ts.TypeChecker
): boolean {
	const module = checker.getSymbolAtLocation(source);
	if (
		module &&
		checker.getExportsOfModule(module).some((exported) => exported === symbol)
	) {
		return true;
	}
	return source.statements.some((statement) => {
		if (
			ts.isExportAssignment(statement) &&
			ts.isIdentifier(statement.expression)
		) {
			return checker.getSymbolAtLocation(statement.expression) === symbol;
		}
		return !!(
			ts.isExportDeclaration(statement) &&
			!statement.moduleSpecifier &&
			statement.exportClause &&
			ts.isNamedExports(statement.exportClause) &&
			statement.exportClause.elements.some(
				(element) =>
					checker.getExportSpecifierLocalTargetSymbol(element) === symbol
			)
		);
	});
}

export function lexicalIdentifierIndex(
	source: ts.SourceFile
): Map<number, ts.Identifier> {
	const identifiers = new Map<number, ts.Identifier>();
	const visit = (node: ts.Node) => {
		if (ts.isIdentifier(node) && isLexicalIdentifier(node)) {
			identifiers.set(node.getStart(source), node);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return identifiers;
}

/** ReferenceEntry marks an object shorthand as a property write, although its
 * lexical binding is read. Keep true destructuring assignment targets writable. */
export function isLexicalWriteReference(
	source: ts.SourceFile,
	reference: Pick<ts.ReferenceEntry, "isWriteAccess" | "textSpan">
): boolean {
	if (!reference.isWriteAccess) {
		return false;
	}
	const identifier = identifierAt(source, reference.textSpan.start);
	const property = parentOf(identifier);
	if (!(property && ts.isShorthandPropertyAssignment(property))) {
		return true;
	}
	let current: ts.Node = property;
	let parent = parentOf(current);
	while (parent) {
		if (
			(ts.isBinaryExpression(parent) &&
				parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				parent.left === current) ||
			((ts.isForInStatement(parent) || ts.isForOfStatement(parent)) &&
				parent.initializer === current)
		) {
			return true;
		}
		if (
			!(
				ts.isObjectLiteralExpression(parent) ||
				ts.isArrayLiteralExpression(parent) ||
				ts.isPropertyAssignment(parent) ||
				ts.isSpreadAssignment(parent) ||
				ts.isSpreadElement(parent) ||
				ts.isParenthesizedExpression(parent) ||
				ts.isAsExpression(parent) ||
				ts.isTypeAssertionExpression(parent) ||
				ts.isNonNullExpression(parent)
			)
		) {
			return false;
		}
		current = parent;
		parent = parentOf(current);
	}
	return false;
}
