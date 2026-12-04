import type ts from "typescript";
import {
	identifierSymbol,
	lexicalIdentifierIndex,
} from "./lexical-identifiers.ts";
import type { TextChange } from "./text-changes.ts";

export interface MovedRegion {
	before: ts.Node;
	after: ts.Node;
}

export function movedPosition(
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

/** Exact copied source must retain every lexical declaration identity. */
export function preservesMovedBindings(
	original: ts.SourceFile,
	originalChecker: ts.TypeChecker,
	updated: ts.SourceFile,
	updatedChecker: ts.TypeChecker,
	moved: readonly MovedRegion[],
	changes: readonly TextChange[]
): boolean {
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
