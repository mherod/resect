import ts from "typescript";
import { hasModifier } from "./ast-utils.ts";
import {
	identifierAt,
	identifierSymbol,
	isLexicalIdentifier,
} from "./lexical-identifiers.ts";
import { hasUnsafeLexicalScope } from "./lexical-rename.ts";
import type { ModuleMutationRefusal } from "./module-mutation-inventory.ts";
import { commaListParts } from "./module-statement-partition.ts";
import { primitiveArgument } from "./signature-change-input.ts";
import { createFileScopeLanguageService, parentOf } from "./source-file.ts";

export interface SignatureCall {
	file: string;
	position: number;
	line: number;
	callee: string;
}

export interface SignatureCallPlan extends SignatureCall {
	start: number;
	end: number;
	chunks: string[];
	trailing: string;
	safe: boolean[];
}

export interface SignatureTarget {
	name: string;
	position: number;
	parameters: { name: string; used: boolean }[];
}

export interface SignatureBindingAnalysis {
	target?: SignatureTarget;
	calls: SignatureCallPlan[];
	exports: string[];
	errors: ModuleMutationRefusal[];
}

function containingFunction(node: ts.Node): ts.Node | undefined {
	let current = parentOf(node);
	while (current && !ts.isFunctionLike(current)) {
		current = parentOf(current);
	}
	return current;
}

function safeArgument(
	node: ts.Expression,
	checker: ts.TypeChecker,
	call: ts.CallExpression,
	source: ts.SourceFile
): boolean {
	if (primitiveArgument(node)) {
		return true;
	}
	if (ts.isParenthesizedExpression(node)) {
		return safeArgument(node.expression, checker, call, source);
	}
	if (!ts.isIdentifier(node)) {
		return false;
	}
	const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
	if (
		!declaration ||
		containingFunction(declaration) !== containingFunction(call)
	) {
		return false;
	}
	if (ts.isParameter(declaration)) {
		// Parameter initializers run before later parameters are initialized.
		// Only body reads have the established initialized-parameter boundary.
		const owner = parentOf(declaration);
		const body =
			owner && ts.isArrowFunction(owner)
				? owner.body
				: owner?.getChildren().find((child) => ts.isBlock(child));
		return body !== undefined && call.getStart(source) >= body.getStart(source);
	}
	if (
		!(ts.isVariableDeclaration(declaration) && declaration.initializer) ||
		declaration.getEnd() >= call.getStart(source)
	) {
		return false;
	}
	const statement = parentOf(parentOf(declaration));
	const block = parentOf(statement);
	if (
		!(
			statement &&
			ts.isVariableStatement(statement) &&
			block &&
			(ts.isBlock(block) || ts.isSourceFile(block))
		)
	) {
		return false;
	}
	let ancestor: ts.Node | undefined = call;
	while (ancestor && ancestor !== block && !ts.isFunctionLike(ancestor)) {
		ancestor = parentOf(ancestor);
	}
	return ancestor === block;
}

function inspectTarget(
	source: ts.SourceFile,
	identifier: ts.Identifier,
	checker: ts.TypeChecker
): SignatureTarget | string {
	const declaration = parentOf(identifier);
	const symbol = checker.getSymbolAtLocation(identifier);
	if (
		!(
			declaration &&
			ts.isFunctionDeclaration(declaration) &&
			declaration.name === identifier &&
			declaration.body
		) ||
		symbol?.declarations?.length !== 1 ||
		hasModifier(declaration, ts.SyntaxKind.DefaultKeyword)
	) {
		return "Select one named function declaration with a body; overloads, methods, constructors and default exports are unsupported.";
	}
	if (
		declaration.parameters.some(
			(parameter) =>
				!ts.isIdentifier(parameter.name) ||
				parameter.name.text === "this" ||
				parameter.questionToken !== undefined ||
				parameter.initializer !== undefined ||
				parameter.dotDotDotToken !== undefined ||
				(parameter.modifiers?.length ?? 0) > 0
		)
	) {
		return "Only simple required identifier parameters are supported.";
	}
	const visitArguments = (node: ts.Node): boolean => {
		if (
			ts.isIdentifier(node) &&
			node.text === "arguments" &&
			isLexicalIdentifier(node)
		) {
			return true;
		}
		return ts.forEachChild(node, visitArguments) === true;
	};
	if (visitArguments(declaration)) {
		return "The selected function depends on arguments and cannot change its signature safely.";
	}
	const parameters = declaration.parameters.map((parameter) => {
		const parameterSymbol = checker.getSymbolAtLocation(parameter.name);
		let used = false;
		const visit = (node: ts.Node): void => {
			if (
				node !== parameter.name &&
				ts.isIdentifier(node) &&
				isLexicalIdentifier(node) &&
				identifierSymbol(node, checker) === parameterSymbol
			) {
				used = true;
			}
			ts.forEachChild(node, visit);
		};
		visit(declaration);
		return { name: parameter.name.getText(source), used };
	});
	return {
		name: identifier.text,
		position: identifier.getStart(source),
		parameters,
	};
}

/** Bind exactly one file, return plain call identities, and dispose before traversal continues. */
export function analyzeSignatureBinding(
	file: string,
	content: string,
	position: number,
	options: ts.CompilerOptions,
	root: boolean
): SignatureBindingAnalysis {
	const result: SignatureBindingAnalysis = {
		calls: [],
		exports: [],
		errors: [],
	};
	const refuse = (message: string): void => {
		result.errors.push({ file, code: "UnsupportedTarget", message });
	};
	const scope = createFileScopeLanguageService(file, content, options);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (
			!(program && source && ts.isExternalModule(source)) ||
			source.isDeclarationFile ||
			!/\.(?:[cm]?ts|tsx)$/u.test(file)
		) {
			refuse("Signature changes require executable TypeScript modules.");
			return result;
		}
		if (hasUnsafeLexicalScope(source)) {
			refuse("Dynamic lexical scope prevents complete reference proof.");
			return result;
		}
		const identifier =
			Number.isSafeInteger(position) && position >= 0
				? identifierAt(source, position)
				: undefined;
		const checker = program.getTypeChecker();
		const symbol = identifier && identifierSymbol(identifier, checker);
		if (!(identifier && symbol)) {
			refuse(
				"The selected position does not resolve to a supported function binding."
			);
			return result;
		}
		if (root) {
			const target = inspectTarget(source, identifier, checker);
			if (typeof target === "string") {
				refuse(target);
				return result;
			}
			result.target = target;
			if (hasModifier(identifier.parent, ts.SyntaxKind.ExportKeyword)) {
				result.exports.push(identifier.text);
			}
		}
		const visit = (node: ts.Node): void => {
			if (
				ts.isIdentifier(node) &&
				isLexicalIdentifier(node) &&
				identifierSymbol(node, checker) === symbol &&
				node !== identifier
			) {
				const parent = parentOf(node);
				if (
					parent &&
					ts.isExportSpecifier(parent) &&
					!parent.parent.parent.moduleSpecifier
				) {
					if (
						parent.name.text === "default" ||
						parent.isTypeOnly ||
						parent.parent.parent.isTypeOnly
					) {
						refuse(
							"Default or type-only exports of the selected function are unsupported."
						);
					} else {
						result.exports.push(parent.name.text);
					}
				} else if (
					parent &&
					ts.isCallExpression(parent) &&
					parent.expression === node
				) {
					const parts = commaListParts(source, parent, parent.arguments);
					result.calls.push({
						file,
						position: node.getStart(source),
						line:
							source.getLineAndCharacterOfPosition(node.getStart(source)).line +
							1,
						callee: node.text,
						...parts,
						safe: parent.arguments.map((argument) =>
							safeArgument(argument, checker, parent, source)
						),
					});
					if (
						parent.questionDotToken ||
						parent.arguments.some(ts.isSpreadElement)
					) {
						refuse(
							`Line ${result.calls.at(-1)?.line}: optional or spread calls are unsupported.`
						);
					}
				} else {
					refuse(
						`Line ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: the function escapes or has an unsupported reference.`
					);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
		return result;
	} finally {
		scope.service.dispose();
	}
}
