import ts from "typescript";
import { hasModifier } from "./ast-utils.ts";
import { preservesMovedBindings } from "./extraction-bindings.ts";
import type {
	InterfaceClassSelection,
	InterfaceMemberSelection,
} from "./interface-extraction-selection.ts";
import type { TextChange } from "./text-changes.ts";

function unsupportedSignatureType(node: ts.Node, inferred: boolean): boolean {
	return (
		node.kind === ts.SyntaxKind.ThisType ||
		node.kind === ts.SyntaxKind.ThisKeyword ||
		ts.isTypeParameterDeclaration(node) ||
		(inferred && node.kind === ts.SyntaxKind.AnyKeyword) ||
		(ts.forEachChild(node, (child) =>
			unsupportedSignatureType(child, inferred)
		) ??
			false)
	);
}

function contractType(
	type: ts.Type,
	explicit: ts.TypeNode | undefined,
	source: ts.SourceFile,
	checker: ts.TypeChecker
): string {
	if (explicit) {
		if (unsupportedSignatureType(explicit, false)) {
			throw new Error(
				"Generic or this-dependent member signatures are unsupported."
			);
		}
		return explicit.getText(source);
	}
	const node = checker.typeToTypeNode(
		type,
		source,
		ts.NodeBuilderFlags.NoTruncation +
			ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope
	);
	if (!node || unsupportedSignatureType(node, true)) {
		throw new Error(
			"The inferred member type cannot be named without an any fallback."
		);
	}
	return ts
		.createPrinter({
			newLine: source.text.includes("\r\n")
				? ts.NewLineKind.CarriageReturnLineFeed
				: ts.NewLineKind.LineFeed,
		})
		.printNode(ts.EmitHint.Unspecified, node, source);
}

function signatureBindingName(
	name: ts.BindingName,
	source: ts.SourceFile
): string {
	if (ts.isIdentifier(name)) {
		return name.getText(source);
	}
	const elements = name.elements.map((element) => {
		if (ts.isOmittedExpression(element)) {
			return "";
		}
		const property = element.propertyName
			? `${element.propertyName.getText(source)}: `
			: "";
		return `${element.dotDotDotToken ? "..." : ""}${property}${signatureBindingName(element.name, source)}`;
	});
	return ts.isObjectBindingPattern(name)
		? `{ ${elements.join(", ")} }`
		: `[${elements.join(", ")}]`;
}

function parameterContract(
	parameter: ts.ParameterDeclaration,
	index: number,
	parameters: ts.NodeArray<ts.ParameterDeclaration>,
	source: ts.SourceFile,
	checker: ts.TypeChecker
): string {
	const requiredAfter = parameters
		.slice(index + 1)
		.some((next) =>
			[next.questionToken, next.initializer, next.dotDotDotToken].every(
				(token) => token === undefined
			)
		);
	const optional =
		parameter.questionToken !== undefined ||
		(parameter.initializer !== undefined && !requiredAfter);
	let type = contractType(
		checker.getTypeAtLocation(parameter),
		parameter.type,
		source,
		checker
	);
	if (parameter.initializer && requiredAfter) {
		type = `(${type}) | undefined`;
	}
	return `${parameter.dotDotDotToken ? "..." : ""}${signatureBindingName(parameter.name, source)}${optional ? "?" : ""}: ${type}`;
}

export function interfaceMemberContract(
	member: InterfaceMemberSelection,
	source: ts.SourceFile,
	checker: ts.TypeChecker
): string {
	const node = member.declaration;
	const name = node.name.getText(source);
	const optional = node.questionToken ? "?" : "";
	if (ts.isPropertyDeclaration(node)) {
		const readonly = hasModifier(node, ts.SyntaxKind.ReadonlyKeyword)
			? "readonly "
			: "";
		return `${readonly}${name}${optional}: ${contractType(checker.getTypeAtLocation(node), node.type, source, checker)};`;
	}
	const signature = checker.getSignatureFromDeclaration(node);
	if (!signature) {
		throw new Error("The method has no complete callable signature.");
	}
	const parameters = node.parameters.map((parameter, index) =>
		parameterContract(parameter, index, node.parameters, source, checker)
	);
	const returned = contractType(
		checker.getReturnTypeOfSignature(signature),
		node.type,
		source,
		checker
	);
	return `${name}${optional}(${parameters.join(", ")}): ${returned};`;
}

export function classMemberTypeState(
	target: InterfaceClassSelection,
	checker: ts.TypeChecker
): string {
	return JSON.stringify(
		target.members.map(({ name, declaration }) => [
			name,
			checker.typeToString(
				checker.getTypeAtLocation(declaration.name),
				declaration,
				ts.TypeFormatFlags.NoTruncation
			),
		])
	);
}

/** Check the new contract in the same checker and preserve original member bindings. */
export function preservesInterfaceContract(
	original: ts.SourceFile,
	originalTarget: InterfaceClassSelection,
	originalChecker: ts.TypeChecker,
	updated: ts.SourceFile,
	updatedTarget: InterfaceClassSelection,
	contract: ts.InterfaceDeclaration,
	checker: ts.TypeChecker,
	changes: readonly TextChange[]
): boolean {
	if (
		originalTarget.declaration.members.length !==
		updatedTarget.declaration.members.length
	) {
		return false;
	}
	const moved = originalTarget.declaration.members.flatMap((before, index) => {
		const after = updatedTarget.declaration.members[index];
		return after ? [{ before, after }] : [];
	});
	if (
		!preservesMovedBindings(
			original,
			originalChecker,
			updated,
			checker,
			moved,
			changes
		)
	) {
		return false;
	}
	const classType = checker.getTypeAtLocation(updatedTarget.name);
	const interfaceType = checker.getTypeAtLocation(contract.name);
	if (!checker.isTypeAssignableTo(classType, interfaceType)) {
		return false;
	}
	return updatedTarget.members.every((member) => {
		const exposed = checker.getPropertyOfType(interfaceType, member.name);
		if (!exposed) {
			return false;
		}
		const actual = checker.getTypeAtLocation(member.declaration.name);
		const expected = checker.getTypeOfSymbolAtLocation(exposed, contract);
		return (
			checker.isTypeAssignableTo(actual, expected) &&
			checker.isTypeAssignableTo(expected, actual)
		);
	});
}
