import ts from "typescript";
import { hasModifier, isIdentifierName } from "./ast-utils.ts";
import { identifierAt } from "./lexical-identifiers.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import { createSourceFileFromText, parentOf } from "./source-file.ts";

export type MemberIdentifier = ts.Identifier | ts.PrivateIdentifier;

export interface PrivateMemberTarget {
	identifier: MemberIdentifier;
	symbol: ts.Symbol;
	declaration: ts.PropertyDeclaration | ts.MethodDeclaration;
	owner: ts.ClassDeclaration | ts.ClassExpression;
	hashPrivate: boolean;
	receiverType: ts.Type;
}

/** Keep ordinary lexical rename on its existing one-file compiler path. */
export function selectsMemberName(
	file: string,
	content: string,
	position: number
): boolean {
	const source = createSourceFileFromText(file, content);
	const selected = identifierAt(source, position, true);
	if (!selected) {
		return false;
	}
	if (ts.isPrivateIdentifier(selected)) {
		return true;
	}
	const parent = parentOf(selected);
	return (
		!!parent &&
		((ts.isPropertyAccessExpression(parent) && parent.name === selected) ||
			((ts.isPropertyDeclaration(parent) ||
				ts.isMethodDeclaration(parent) ||
				ts.isGetAccessorDeclaration(parent) ||
				ts.isSetAccessorDeclaration(parent)) &&
				parent.name === selected))
	);
}

function decorated(node: ts.Node): boolean {
	return (
		(ts.canHaveDecorators(node) && (ts.getDecorators(node)?.length ?? 0) > 0) ||
		ts.forEachChild(node, decorated) === true
	);
}

function forbiddenContainer(node: ts.Node): boolean {
	let current: ts.Node | undefined = node;
	while (current) {
		if (
			ts.isModuleDeclaration(current) ||
			hasModifier(current, ts.SyntaxKind.DeclareKeyword) ||
			hasModifier(current, ts.SyntaxKind.AbstractKeyword)
		) {
			return true;
		}
		current = parentOf(current);
	}
	return false;
}

export function selectPrivateMember(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	position: number,
	oldName: string,
	newName: string
): PrivateMemberTarget | RenameRefusal {
	const identifier = identifierAt(source, position, true);
	if (!(Number.isSafeInteger(position) && identifier)) {
		return {
			code: "InvalidPosition",
			message: "Select a private member name by its UTF-16 offset.",
		};
	}
	if (identifier.getText(source) !== oldName) {
		return {
			code: "NameMismatch",
			message: `Position does not select the exact private name "${oldName}".`,
		};
	}
	const hashPrivate = ts.isPrivateIdentifier(identifier);
	const bareName = hashPrivate ? newName.slice(1) : newName;
	if (
		newName.startsWith("#") !== hashPrivate ||
		!isIdentifierName(bareName) ||
		bareName === "constructor"
	) {
		return {
			code: "InvalidName",
			message:
				"The replacement must be a legal member name preserving its existing private-name syntax.",
		};
	}
	const symbol = checker.getSymbolAtLocation(identifier);
	const declarations = symbol?.declarations ?? [];
	if (!symbol || declarations.length === 0) {
		return {
			code: "UnresolvedTarget",
			message: "The private member has no resolved declaration.",
		};
	}
	if (declarations.length !== 1) {
		return {
			code: "AmbiguousTarget",
			message: "Merged or overloaded members are not supported.",
		};
	}
	const declaration = declarations[0];
	if (
		!(
			declaration &&
			(ts.isPropertyDeclaration(declaration) ||
				ts.isMethodDeclaration(declaration)) &&
			(ts.isIdentifier(declaration.name) ||
				ts.isPrivateIdentifier(declaration.name)) &&
			(ts.isPrivateIdentifier(declaration.name) ||
				hasModifier(declaration, ts.SyntaxKind.PrivateKeyword))
		) ||
		(ts.isMethodDeclaration(declaration) && !declaration.body) ||
		source.isDeclarationFile ||
		forbiddenContainer(declaration)
	) {
		return {
			code: "UnsupportedTarget",
			message:
				"Select an executable private field or implemented private method; public/protected, accessors, parameter properties and ambient members are unsupported.",
		};
	}
	const owner = parentOf(declaration);
	if (
		!(owner && (ts.isClassDeclaration(owner) || ts.isClassExpression(owner)))
	) {
		return {
			code: "UnsupportedTarget",
			message: "The private declaration must belong to one class.",
		};
	}
	const classSymbol = owner.name
		? checker.getSymbolAtLocation(owner.name)
		: checker.getTypeAtLocation(owner).symbol;
	if (
		(classSymbol?.declarations?.length ?? 0) !== 1 ||
		decorated(owner) ||
		owner.heritageClauses?.some(
			(clause) => clause.token === ts.SyntaxKind.ExtendsKeyword
		) ||
		hasModifier(declaration, ts.SyntaxKind.OverrideKeyword)
	) {
		return {
			code: "UnsupportedTarget",
			message:
				"Decorated, merged, inherited and override class shapes are unsupported.",
		};
	}
	if (
		owner.members.some(
			(member) =>
				member !== declaration && member.name?.getText(source) === newName
		)
	) {
		return {
			code: "NameConflict",
			message: `The class already declares "${newName}".`,
		};
	}
	const receiverType =
		classSymbol && hasModifier(declaration, ts.SyntaxKind.StaticKeyword)
			? checker.getTypeOfSymbolAtLocation(classSymbol, owner)
			: checker.getTypeAtLocation(owner);
	if (
		!hashPrivate &&
		(oldName === "__proto__" ||
			newName === "__proto__" ||
			(newName !== oldName && checker.getPropertyOfType(receiverType, newName)))
	) {
		return {
			code: "NameConflict",
			message:
				"The private name conflicts with an inherited member or runtime prototype behavior.",
		};
	}
	return { identifier, symbol, declaration, owner, hashPrivate, receiverType };
}

function mayBeReceiver(
	type: ts.Type,
	target: PrivateMemberTarget,
	checker: ts.TypeChecker
): boolean {
	if (
		type.flags === ts.TypeFlags.Any ||
		type.flags === ts.TypeFlags.Unknown ||
		type.flags === ts.TypeFlags.TypeParameter
	) {
		return true;
	}
	if (type.isUnionOrIntersection()) {
		return type.types.some((part) => mayBeReceiver(part, target, checker));
	}
	return (
		checker.getPropertyOfType(type, target.identifier.text) === target.symbol ||
		checker.isTypeAssignableTo(target.receiverType, type)
	);
}

/** Widening and containers can hide a private instance from reflective calls. */
function mayContainReceiver(
	type: ts.Type,
	target: PrivateMemberTarget,
	program: ts.Program,
	seen = new Set<ts.Type>()
): boolean {
	if (seen.has(type)) {
		return false;
	}
	seen.add(type);
	const checker = program.getTypeChecker();
	if (mayBeReceiver(type, target, checker)) {
		return true;
	}
	const contains = (nested: ts.Type) =>
		mayContainReceiver(nested, target, program, seen);
	if (type.isUnionOrIntersection()) {
		return type.types.some(contains);
	}
	if (type.flags !== ts.TypeFlags.Object) {
		return false;
	}
	if (
		[ts.SignatureKind.Call, ts.SignatureKind.Construct].some((kind) =>
			checker
				.getSignaturesOfType(type, kind)
				.some((signature) =>
					contains(checker.getReturnTypeOfSignature(signature))
				)
		)
	) {
		return true;
	}
	if (checker.getIndexInfosOfType(type).some((index) => contains(index.type))) {
		return true;
	}
	return checker.getPropertiesOfType(type).some((property) => {
		// Standard container methods can introduce arbitrary generic return
		// types. The container's data/index types describe its stored values;
		// application callbacks and methods can expose a receiver to a caller.
		if (
			property.declarations?.every(
				(declaration) =>
					(ts.isMethodDeclaration(declaration) ||
						ts.isMethodSignature(declaration)) &&
					program.isSourceFileDefaultLibrary(declaration.getSourceFile())
			)
		) {
			return false;
		}
		return contains(
			checker.getTypeOfSymbolAtLocation(property, target.declaration)
		);
	});
}

function keyMayMatch(
	node: ts.Expression | undefined,
	oldName: string,
	newName: string
): boolean {
	return (
		!(node && (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))) ||
		node.text === oldName ||
		node.text === newName
	);
}

/** TypeScript private names still exist as ordinary runtime keys. Refuse
 * statically visible ways to lose the exact member identity or observe keys. */
export function hasAmbiguousPrivateAccess(
	source: ts.SourceFile,
	program: ts.Program,
	target: PrivateMemberTarget,
	oldName: string,
	newName: string
): boolean {
	if (target.hashPrivate) {
		return false;
	}
	const checker = program.getTypeChecker();
	const possible = (node: ts.Node) =>
		mayBeReceiver(checker.getTypeAtLocation(node), target, checker);
	const contains = (node: ts.Node) =>
		mayContainReceiver(checker.getTypeAtLocation(node), target, program);
	const visit = (node: ts.Node): boolean => {
		if (
			ts.isElementAccessExpression(node) &&
			keyMayMatch(node.argumentExpression, oldName, newName) &&
			possible(node.expression)
		) {
			return true;
		}
		if (
			ts.isPropertyAccessExpression(node) &&
			(node.name.text === oldName || node.name.text === newName) &&
			!checker.getSymbolAtLocation(node.name) &&
			possible(node.expression)
		) {
			return true;
		}
		if (
			(ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
			possible(node.expression)
		) {
			return true;
		}
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.InKeyword &&
			keyMayMatch(node.left, oldName, newName) &&
			possible(node.right)
		) {
			return true;
		}
		if (
			(ts.isSpreadAssignment(node) || ts.isSpreadElement(node)) &&
			possible(node.expression)
		) {
			return true;
		}
		if (
			(ts.isCallExpression(node) || ts.isNewExpression(node)) &&
			node.arguments?.some(contains)
		) {
			return true;
		}
		if (
			ts.isTaggedTemplateExpression(node) &&
			ts.isTemplateExpression(node.template) &&
			node.template.templateSpans.some((span) => contains(span.expression))
		) {
			return true;
		}
		return ts.forEachChild(node, visit) === true;
	};
	return visit(source);
}
