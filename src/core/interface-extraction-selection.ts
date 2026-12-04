import ts from "typescript";
import { hasModifier } from "./ast-utils.ts";
import { identifierAt, identifierSymbol } from "./lexical-identifiers.ts";
import { parentOf } from "./source-file.ts";

export interface InterfaceMemberSelection {
	name: string;
	declaration: ts.PropertyDeclaration | ts.MethodDeclaration;
}

export interface InterfaceClassSelection {
	declaration: ts.ClassDeclaration;
	name: ts.Identifier;
	members: InterfaceMemberSelection[];
}

function hasDecorators(node: ts.Node): boolean {
	return ts.canHaveDecorators(node) && Boolean(ts.getDecorators(node)?.length);
}

export function interfaceMemberName(node: ts.ClassElement): string | undefined {
	const name = node.name;
	return name &&
		(ts.isIdentifier(name) ||
			ts.isStringLiteral(name) ||
			ts.isNumericLiteral(name))
		? name.text
		: undefined;
}

function supportedMember(node: ts.ClassElement): InterfaceMemberSelection {
	const name = interfaceMemberName(node);
	if (
		!(
			name &&
			(ts.isPropertyDeclaration(node) || ts.isMethodDeclaration(node))
		) ||
		hasDecorators(node) ||
		[
			ts.SyntaxKind.PrivateKeyword,
			ts.SyntaxKind.ProtectedKeyword,
			ts.SyntaxKind.StaticKeyword,
			ts.SyntaxKind.AbstractKeyword,
			ts.SyntaxKind.DeclareKeyword,
			ts.SyntaxKind.OverrideKeyword,
			ts.SyntaxKind.AccessorKeyword,
		].some((kind) => hasModifier(node, kind))
	) {
		throw new Error(
			"Select public instance property declarations or implemented methods without decorators."
		);
	}
	if (
		ts.isMethodDeclaration(node) &&
		(!node.body ||
			Boolean(node.typeParameters?.length) ||
			node.parameters.some(
				(parameter) =>
					hasDecorators(parameter) ||
					(ts.isIdentifier(parameter.name) && parameter.name.text === "this")
			))
	) {
		throw new Error(
			"Generic, overloaded, ambient or this-parameter methods are unsupported."
		);
	}
	return { name, declaration: node };
}

/** One explicit class declaration and source-ordered public instance members. */
export function selectInterfaceClass(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	position: number,
	members: readonly string[]
): InterfaceClassSelection {
	const name = identifierAt(source, position);
	const declaration = parentOf(name);
	if (
		!(
			name &&
			declaration &&
			ts.isClassDeclaration(declaration) &&
			declaration.name === name &&
			parentOf(declaration) === source
		) ||
		declaration.typeParameters?.length ||
		declaration.heritageClauses?.some(
			(clause) => clause.token === ts.SyntaxKind.ExtendsKeyword
		) ||
		hasModifier(declaration, ts.SyntaxKind.DeclareKeyword) ||
		hasModifier(declaration, ts.SyntaxKind.AbstractKeyword) ||
		hasDecorators(declaration) ||
		identifierSymbol(name, checker)?.declarations?.length !== 1
	) {
		throw new Error(
			"Select the name of one top-level, non-generic, unmerged concrete class without inheritance or decorators."
		);
	}
	const selected: InterfaceMemberSelection[] = [];
	for (const member of declaration.members) {
		const memberName = interfaceMemberName(member);
		if (memberName && members.includes(memberName)) {
			selected.push(supportedMember(member));
		}
	}
	if (
		selected.length !== members.length ||
		new Set(selected.map((member) => member.name)).size !== members.length
	) {
		throw new Error(
			"Every selected name must identify one supported own member; unknown, computed and overloaded members refuse."
		);
	}
	return { declaration, name, members: selected };
}
