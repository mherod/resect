import ts from "typescript";
import {
	identifierSymbol,
	lexicalIdentifierIndex,
} from "./lexical-identifiers.ts";
import type { TextChange } from "./text-changes.ts";

export function referencedTypeParameters(
	source: ts.SourceFile,
	selected: ts.TypeNode,
	checker: ts.TypeChecker
): Map<string, ts.TypeParameterDeclaration> | undefined {
	const parameters = new Map<string, ts.TypeParameterDeclaration>();
	for (const [position, identifier] of lexicalIdentifierIndex(source)) {
		if (position < selected.getStart(source) || position >= selected.getEnd()) {
			continue;
		}
		for (const declaration of identifierSymbol(identifier, checker)
			?.declarations ?? []) {
			if (
				!ts.isTypeParameterDeclaration(declaration) ||
				(declaration.getStart(source) >= selected.getStart(source) &&
					declaration.getEnd() <= selected.getEnd())
			) {
				continue;
			}
			const prior = parameters.get(declaration.name.text);
			if (prior && prior !== declaration) {
				return undefined;
			}
			parameters.set(declaration.name.text, declaration);
		}
	}
	return parameters;
}

interface MovedRegion {
	before: ts.Node;
	after: ts.Node;
}

function movedPosition(
	position: number,
	changes: readonly TextChange[]
): number {
	let delta = 0;
	for (const change of changes) {
		if (change.end <= position) {
			delta += change.newText.length - (change.end - change.start);
		}
	}
	return position + delta;
}

/** Exact type text is alpha-equivalent only when its free references and copied
 * constraints retain their original declarations. Diagnostics miss some captures. */
export function preservesExtractedTypeBindings(
	original: ts.SourceFile,
	selected: ts.TypeNode,
	originalChecker: ts.TypeChecker,
	updated: ts.SourceFile,
	alias: ts.TypeAliasDeclaration,
	reference: ts.TypeReferenceNode,
	updatedChecker: ts.TypeChecker,
	parameters: ReadonlyMap<string, ts.TypeParameterDeclaration>,
	changes: readonly TextChange[]
): boolean {
	if (
		!ts.isIdentifier(reference.typeName) ||
		identifierSymbol(reference.typeName, updatedChecker)?.declarations?.some(
			(declaration) => declaration === alias
		) !== true
	) {
		return false;
	}
	const copiedParameters = alias.typeParameters ?? [];
	const arguments_ = reference.typeArguments ?? [];
	if (copiedParameters.length !== arguments_.length) {
		return false;
	}
	const moved: MovedRegion[] = [{ before: selected, after: alias.type }];
	for (const [index, parameter] of copiedParameters.entries()) {
		const before = parameters.get(parameter.name.text);
		const argument = arguments_[index];
		if (
			!(
				before &&
				argument &&
				ts.isTypeReferenceNode(argument) &&
				ts.isIdentifier(argument.typeName) &&
				!argument.typeArguments
			)
		) {
			return false;
		}
		const declarations = identifierSymbol(
			argument.typeName,
			updatedChecker
		)?.declarations;
		if (
			declarations?.length !== 1 ||
			declarations[0]?.kind !== before.kind ||
			declarations[0].getSourceFile().fileName !== original.fileName ||
			declarations[0].getStart(updated) !==
				movedPosition(before.getStart(original), changes)
		) {
			return false;
		}
		moved.push({ before, after: parameter });
	}
	const beforeIdentifiers = lexicalIdentifierIndex(original);
	const afterIdentifiers = lexicalIdentifierIndex(updated);
	const declarationKey = (
		declaration: ts.Declaration,
		translate: boolean
	): string => {
		const source = declaration.getSourceFile();
		let start = declaration.getStart(source);
		if (translate && source.fileName === original.fileName) {
			const region = moved.find(
				({ before }) =>
					start >= before.getStart(original) && start < before.getEnd()
			);
			start = region
				? region.after.getStart(updated) +
					start -
					region.before.getStart(original)
				: movedPosition(start, changes);
		}
		return JSON.stringify([source.fileName, declaration.kind, start]);
	};
	for (const region of moved) {
		if (region.before.getText(original) !== region.after.getText(updated)) {
			return false;
		}
		for (const [position, identifier] of beforeIdentifiers) {
			if (
				position < region.before.getStart(original) ||
				position >= region.before.getEnd()
			) {
				continue;
			}
			const after = afterIdentifiers.get(
				region.after.getStart(updated) +
					position -
					region.before.getStart(original)
			);
			if (after?.text !== identifier.text) {
				return false;
			}
			const beforeDeclarations = identifierSymbol(
				identifier,
				originalChecker
			)?.declarations;
			const afterDeclarations = identifierSymbol(
				after,
				updatedChecker
			)?.declarations;
			if (!(beforeDeclarations?.length && afterDeclarations?.length)) {
				return false;
			}
			const expected = beforeDeclarations
				.map((declaration) => declarationKey(declaration, true))
				.sort();
			const actual = afterDeclarations
				.map((declaration) => declarationKey(declaration, false))
				.sort();
			if (JSON.stringify(actual) !== JSON.stringify(expected)) {
				return false;
			}
		}
	}
	return true;
}
