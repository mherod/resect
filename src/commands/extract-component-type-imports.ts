import ts from "typescript";
import { createSourceFileFromText } from "../core/source-file.ts";
import type { PropCandidate } from "./extract-component-analyze.ts";

function rootName(name: ts.EntityName): ts.Identifier {
	return ts.isIdentifier(name) ? name : rootName(name.left);
}

/** A generic declared inside an emitted annotation is not a source import. */
function isBoundTypeParameter(node: ts.Identifier): boolean {
	return Boolean(
		ts.findAncestor(node.parent, (ancestor) => {
			if (ts.isMappedTypeNode(ancestor)) {
				return ancestor.typeParameter.name.text === node.text;
			}
			if (
				ts.isFunctionTypeNode(ancestor) ||
				ts.isConstructorTypeNode(ancestor) ||
				ts.isMethodSignature(ancestor) ||
				ts.isCallSignatureDeclaration(ancestor) ||
				ts.isConstructSignatureDeclaration(ancestor)
			) {
				return (
					ancestor.typeParameters?.some(
						(parameter) => parameter.name.text === node.text
					) ?? false
				);
			}
			return false;
		})
	);
}

/**
 * Resolve references in the actual emitted annotations in their source scope.
 * Parsing type syntax avoids mistaking property names or string literals for
 * dependencies, and the checker preserves imported aliases and shadowing.
 */
export function collectPropTypeSymbols(
	props: PropCandidate[],
	location: ts.Node,
	checker: ts.TypeChecker
): ts.Symbol[] {
	const symbols = new Set<ts.Symbol>();
	for (const prop of props) {
		const source = createSourceFileFromText(
			"prop.ts",
			`type Prop = ${prop.type};`
		);
		const visit = (node: ts.Node): void => {
			let name: ts.EntityName | undefined;
			let meaning = ts.SymbolFlags.Type;
			if (ts.isTypeReferenceNode(node)) {
				name = node.typeName;
			} else if (ts.isTypeQueryNode(node)) {
				name = node.exprName;
				meaning = ts.SymbolFlags.Value;
			}
			if (name) {
				const root = rootName(name);
				if (!isBoundTypeParameter(root)) {
					const symbol = checker.resolveName(
						root.text,
						location,
						ts.isQualifiedName(name) ? ts.SymbolFlags.Namespace : meaning,
						false
					);
					if (symbol) {
						symbols.add(symbol);
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}
	return [...symbols];
}
