import ts from "typescript";

function inertExpression(expression: ts.Expression): boolean {
	if (
		ts.isParenthesizedExpression(expression) ||
		ts.isAsExpression(expression) ||
		ts.isTypeAssertionExpression(expression) ||
		ts.isSatisfiesExpression(expression) ||
		ts.isNonNullExpression(expression)
	) {
		return inertExpression(expression.expression);
	}
	if (
		ts.isFunctionExpression(expression) ||
		ts.isArrowFunction(expression) ||
		ts.isStringLiteral(expression) ||
		ts.isNumericLiteral(expression) ||
		ts.isBigIntLiteral(expression) ||
		ts.isNoSubstitutionTemplateLiteral(expression) ||
		[
			ts.SyntaxKind.NullKeyword,
			ts.SyntaxKind.TrueKeyword,
			ts.SyntaxKind.FalseKeyword,
		].includes(expression.kind)
	) {
		return true;
	}
	if (ts.isArrayLiteralExpression(expression)) {
		return expression.elements.every(
			(entry) => ts.isOmittedExpression(entry) || inertExpression(entry)
		);
	}
	if (ts.isObjectLiteralExpression(expression)) {
		return expression.properties.every(
			(entry) =>
				!(
					ts.isSpreadAssignment(entry) || ts.isComputedPropertyName(entry.name)
				) &&
				((ts.isPropertyAssignment(entry) &&
					inertExpression(entry.initializer)) ||
					ts.isMethodDeclaration(entry))
		);
	}
	if (ts.isPrefixUnaryExpression(expression)) {
		return (
			(expression.operator === ts.SyntaxKind.MinusToken &&
				(ts.isNumericLiteral(expression.operand) ||
					ts.isBigIntLiteral(expression.operand))) ||
			(expression.operator === ts.SyntaxKind.PlusToken &&
				ts.isNumericLiteral(expression.operand))
		);
	}
	return false;
}

/** Syntax-only proof over an already parsed module; runtime edges are checked separately. */
export function moduleInitializationError(
	source: ts.SourceFile
): string | undefined {
	for (const statement of source.statements) {
		if (
			ts.isImportDeclaration(statement) ||
			ts.isExportDeclaration(statement) ||
			ts.isFunctionDeclaration(statement) ||
			ts.isTypeAliasDeclaration(statement) ||
			ts.isInterfaceDeclaration(statement) ||
			ts.isEmptyStatement(statement)
		) {
			continue;
		}
		if (
			ts.isVariableStatement(statement) &&
			statement.declarationList.getFirstToken(source)?.kind ===
				ts.SyntaxKind.ConstKeyword &&
			statement.declarationList.declarations.every(
				(entry) =>
					ts.isIdentifier(entry.name) &&
					entry.initializer !== undefined &&
					inertExpression(entry.initializer)
			)
		) {
			continue;
		}
		if (
			ts.isExportAssignment(statement) &&
			!statement.isExportEquals &&
			inertExpression(statement.expression)
		) {
			continue;
		}
		const line =
			source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1;
		const syntax = ts.isExpressionStatement(statement)
			? ts.SyntaxKind[statement.expression.kind]
			: ts.SyntaxKind[statement.kind];
		return `Module initialization is not proven inert at line ${line} (${syntax}).`;
	}
	return undefined;
}
