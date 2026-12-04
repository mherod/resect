import type ts from "typescript";
import { planLexicalRename, type RenameRefusal } from "./lexical-rename.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

export interface LocalExtractionEdits {
	insertion: TextChange;
	replacement: TextChange;
	namePosition: number;
	temporaryName: string;
}

/** Rename inside the two authorized additions only; retain every other byte. */
export function nameExtractionEdits(
	file: string,
	content: string,
	edits: LocalExtractionEdits,
	name: string,
	options: ts.CompilerOptions
): TextChange[] | RenameRefusal {
	const generated = applyTextChanges(content, [
		edits.insertion,
		edits.replacement,
	]);
	const renamed = planLexicalRename(
		file,
		generated,
		edits.namePosition,
		edits.temporaryName,
		name,
		options
	);
	if (renamed.error) {
		return renamed.error;
	}
	const regions = [
		{ change: edits.insertion, offset: edits.insertion.start },
		{
			change: edits.replacement,
			offset: edits.replacement.start + edits.insertion.newText.length,
		},
	];
	if (
		renamed.changes.some(
			(change) =>
				!regions.some(
					({ change: region, offset }) =>
						change.start >= offset &&
						change.end <= offset + region.newText.length
				)
		)
	) {
		return {
			code: "NameConflict",
			message:
				"The extraction rename would change a binding outside the extraction.",
		};
	}
	const changes = regions.map(({ change, offset }) => ({
		...change,
		newText: applyTextChanges(
			change.newText,
			renamed.changes
				.filter(
					(rename) =>
						rename.start >= offset &&
						rename.end <= offset + change.newText.length
				)
				.map((rename) => ({
					...rename,
					start: rename.start - offset,
					end: rename.end - offset,
				}))
		),
	}));
	if (
		applyTextChanges(content, changes) !==
		applyTextChanges(generated, renamed.changes)
	) {
		return {
			code: "OverlappingEdits",
			message:
				"The extracted name cannot be confined to the exact insertion and replacement.",
		};
	}
	return changes;
}
