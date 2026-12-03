import ts from "typescript";
import { parentOf } from "./source-file.ts";

export function identifierAt(
	source: ts.SourceFile,
	position: number
): ts.Identifier | undefined {
	const visit = (node: ts.Node): ts.Identifier | undefined => {
		if (position < node.getStart(source) || position >= node.getEnd()) {
			return undefined;
		}
		return ts.isIdentifier(node) ? node : ts.forEachChild(node, visit);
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
