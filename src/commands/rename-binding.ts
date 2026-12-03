import path from "node:path";
import { TS_JS_EXTENSIONS } from "../core/constants.ts";
import {
	planLexicalRename,
	type RenameRefusal,
} from "../core/lexical-rename.ts";
import { normalizePath } from "../core/resolver.ts";
import { applyTextChanges } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import {
	createCompactStructuredEdit,
	hashPlannedContent,
} from "./mutation-planning.ts";
import type { RenamePlan } from "./rename.ts";

export function refusedBindingPlan(
	file: string,
	oldName: string,
	newName: string,
	position: number,
	error: RenameRefusal
): RenamePlan {
	return {
		result: {
			success: false,
			renamedSymbol: { file, oldName, newName, position },
			edits: [],
			updatedReferences: [],
			errors: [{ file, ...error }],
		},
		writes: [],
	};
}

/** Read-only lexical planning; no project graph or imported source is needed. */
export async function planRenameBinding(
	filePath: string,
	oldName: string,
	newName: string,
	position: number,
	project: ProjectConfig
): Promise<RenamePlan> {
	const file = normalizePath(path.resolve(filePath));
	const fail = (error: RenameRefusal) =>
		refusedBindingPlan(file, oldName, newName, position, error);
	if (!project.files.some((candidate) => normalizePath(candidate) === file)) {
		return fail({
			code: "InvalidScope",
			message: "The selected file is not included in this project.",
		});
	}
	if (!TS_JS_EXTENSIONS.test(file)) {
		return fail({
			code: "UnsupportedTarget",
			message:
				"Position rename supports TypeScript and configured JavaScript source files only.",
		});
	}
	let content: string;
	try {
		content = await getRuntime().fs.readFile(file);
	} catch (error) {
		return fail({
			code: "InvalidSource",
			message: error instanceof Error ? error.message : String(error),
		});
	}
	const lexical = planLexicalRename(
		file,
		content,
		position,
		oldName,
		newName,
		project.compilerOptions
	);
	if (lexical.error) {
		return fail(lexical.error);
	}
	const after = applyTextChanges(content, lexical.changes);
	const edit = createCompactStructuredEdit(file, content, after);
	return {
		result: {
			success: true,
			renamedSymbol: { file, oldName, newName, position },
			edits: edit ? [edit] : [],
			updatedReferences: lexical.changes.map((change) => ({
				file,
				line: content.slice(0, change.start).split("\n").length,
				oldSpecifier: oldName,
				newSpecifier: newName,
			})),
			errors: [],
		},
		writes: edit
			? [
					{
						file,
						expectedHash: hashPlannedContent(content),
						source: true,
						errorIndex: 0,
					},
				]
			: [],
	};
}
