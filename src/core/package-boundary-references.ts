import path from "node:path";
import ts from "typescript";
import { getDeclarationModuleSpecifier } from "./scanner.ts";

export type PackageBoundaryReach = "eager" | "lazy" | "type-only";
export type BoundaryResolutionMode = "import" | "require";

export interface BoundaryReference {
	line: number;
	specifier: string | null;
	reach: PackageBoundaryReach;
	mode?: BoundaryResolutionMode;
}

export function declarationReach(
	node: ts.Node,
	verbatimModuleSyntax: boolean
): PackageBoundaryReach {
	if (ts.isImportDeclaration(node) && node.importClause) {
		const { isTypeOnly, name, namedBindings } = node.importClause;
		if (
			isTypeOnly ||
			(!(verbatimModuleSyntax || name) &&
				namedBindings &&
				ts.isNamedImports(namedBindings) &&
				namedBindings.elements.length > 0 &&
				namedBindings.elements.every((element) => element.isTypeOnly))
		) {
			return "type-only";
		}
	}
	if (ts.isExportDeclaration(node)) {
		const { isTypeOnly, exportClause } = node;
		if (
			isTypeOnly ||
			(!verbatimModuleSyntax &&
				exportClause &&
				ts.isNamedExports(exportClause) &&
				exportClause.elements.length > 0 &&
				exportClause.elements.every((element) => element.isTypeOnly))
		) {
			return "type-only";
		}
	}
	return ts.isImportEqualsDeclaration(node) && node.isTypeOnly
		? "type-only"
		: "eager";
}

function literalText(node: ts.Node | undefined): string | null {
	return node && ts.isStringLiteralLike(node) ? node.text : null;
}

function readReference(
	node: ts.Node,
	deferred: boolean,
	verbatimModuleSyntax: boolean
): Omit<BoundaryReference, "line"> | undefined {
	const declaration = getDeclarationModuleSpecifier(node);
	if (declaration) {
		return {
			specifier: declaration.text,
			reach: declarationReach(node, verbatimModuleSyntax),
			mode: ts.isImportEqualsDeclaration(node) ? "require" : undefined,
		};
	}
	if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
		return {
			specifier: literalText(node.argument.literal),
			reach: "type-only",
		};
	}
	if (!ts.isCallExpression(node)) {
		return undefined;
	}
	if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
		return {
			specifier: literalText(node.arguments[0]),
			reach: "lazy",
			mode: "import",
		};
	}
	if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
		return {
			specifier: literalText(node.arguments[0]),
			reach: deferred ? "lazy" : "eager",
			mode: "require",
		};
	}
	return undefined;
}

/** Collect references before resolution so package policy can inspect all edges. */
export function scanPackageBoundaryReferences(
	file: ts.SourceFile,
	verbatimModuleSyntax: boolean
): BoundaryReference[] {
	const references: BoundaryReference[] = [];
	const lineAt = (position: number) =>
		file.getLineAndCharacterOfPosition(position).line + 1;
	for (const directive of file.typeReferenceDirectives) {
		references.push({
			specifier: directive.fileName,
			line: lineAt(directive.pos),
			reach: "type-only",
		});
	}
	for (const directive of file.referencedFiles) {
		const specifier = directive.fileName;
		references.push({
			specifier: path.isAbsolute(specifier) ? specifier : `./${specifier}`,
			line: lineAt(directive.pos),
			reach: "type-only",
		});
	}
	function visit(node: ts.Node, deferred: boolean): void {
		const reference = readReference(node, deferred, verbatimModuleSyntax);
		if (reference) {
			references.push({ ...reference, line: lineAt(node.getStart(file)) });
		}
		const childDeferred =
			deferred ||
			ts.isFunctionLike(node) ||
			(ts.isPropertyDeclaration(node) &&
				!node.modifiers?.some(
					({ kind }) => kind === ts.SyntaxKind.StaticKeyword
				));
		ts.forEachChild(node, (child) => {
			visit(child, childDeferred);
		});
	}
	visit(file, false);
	return references;
}
