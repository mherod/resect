import type ts from "typescript";
import { identifierAt } from "./lexical-identifiers.ts";
import { hasUnsafeLexicalScope, type RenameRefusal } from "./lexical-rename.ts";
import type { ModuleMutationInput } from "./module-mutation-inventory.ts";
import {
	captureMemberIdentities,
	memberIdentifierIndex,
	preservesMemberIdentities,
} from "./private-member-identities.ts";
import {
	hasAmbiguousPrivateAccess,
	selectPrivateMember,
} from "./private-member-target.ts";
import {
	type CompilerContextProof,
	createProjectLanguageService,
	languageServiceErrors,
} from "./source-file.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	type TextChange,
} from "./text-changes.ts";
import { typedSourceDeclarationErrors } from "./typed-source-diagnostics.ts";

export interface PrivateMemberRenamePlan {
	changes: Map<string, TextChange[]>;
	inputs?: ModuleMutationInput[];
	compilerContext?: CompilerContextProof;
	error?: RenameRefusal;
}

function refuse(
	code: RenameRefusal["code"],
	message: string
): PrivateMemberRenamePlan {
	return { changes: new Map(), error: { code, message } };
}

function completeTypes(
	scope: ReturnType<typeof createProjectLanguageService>,
	files: readonly string[],
	options: ts.CompilerOptions
): boolean {
	const program = scope.service.getProgram();
	if (!program) {
		return false;
	}
	return files.every((file) => {
		const source = program.getSourceFile(file);
		return (
			!!source &&
			languageServiceErrors(scope.service, file).length === 0 &&
			!typedSourceDeclarationErrors(program, source, options)
		);
	});
}

/** Bind all selected project roots, validate every compiler rename location and
 * prove original declaration identities after the virtual rename. No compiler
 * object escapes this function or survives the invocation. */
export function planPrivateMemberRename(
	file: string,
	content: string,
	position: number,
	oldName: string,
	newName: string,
	options: ts.CompilerOptions,
	root: string,
	files: readonly string[]
): PrivateMemberRenamePlan {
	const scope = createProjectLanguageService(
		file,
		content,
		options,
		root,
		files
	);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (!(program && source)) {
			return refuse(
				"InvalidSource",
				"The selected source could not be loaded for private-member proof."
			);
		}
		const checker = program.getTypeChecker();
		const target = selectPrivateMember(
			source,
			checker,
			position,
			oldName,
			newName
		);
		if ("code" in target) {
			return refuse(target.code, target.message);
		}
		const included = new Set(files);
		if (
			program
				.getSourceFiles()
				.some(
					(input) => !(input.isDeclarationFile || included.has(input.fileName))
				) ||
			!completeTypes(scope, files, options)
		) {
			return refuse(
				"IncompleteCoverage",
				"Private rename requires complete, unsuppressed project types and included executable sources."
			);
		}
		const before = new Map<
			string,
			ReturnType<typeof captureMemberIdentities>
		>();
		const selected = new Set<string>();
		for (const inputFile of files) {
			const input = program.getSourceFile(inputFile);
			if (
				!input ||
				hasUnsafeLexicalScope(input) ||
				hasAmbiguousPrivateAccess(input, program, target, oldName, newName)
			) {
				return refuse(
					"IncompleteCoverage",
					"Computed, reflective, dynamic-scope or escaped private-member access cannot be proven complete."
				);
			}
			before.set(
				inputFile,
				captureMemberIdentities(input, checker, target.symbol)
			);
			for (const [start, node] of memberIdentifierIndex(input)) {
				if (checker.getSymbolAtLocation(node) === target.symbol) {
					selected.add(`${inputFile}:${start}`);
				}
			}
		}
		const info = scope.service.getRenameInfo(file, position, {});
		if (!info.canRename) {
			return refuse("UnsupportedTarget", info.localizedErrorMessage);
		}
		const locations = scope.service.findRenameLocations(
			file,
			position,
			false,
			false,
			{ providePrefixAndSuffixTextForRename: false }
		);
		if (!locations?.length) {
			return refuse(
				"IncompleteCoverage",
				"No complete private-member rename locations were returned."
			);
		}
		const changes = new Map<string, TextChange[]>();
		const covered = new Set<string>();
		for (const location of locations) {
			const input = program.getSourceFile(location.fileName);
			const start = location.textSpan.start;
			const end = start + location.textSpan.length;
			const identifier = input && identifierAt(input, start, true);
			if (
				!(input && included.has(input.fileName) && identifier) ||
				identifier.getStart(input) !== start ||
				identifier.getEnd() !== end ||
				identifier.getText(input) !== oldName ||
				checker.getSymbolAtLocation(identifier) !== target.symbol ||
				location.prefixText ||
				location.suffixText
			) {
				return refuse(
					"IncompleteCoverage",
					"A rename location is not one exact, statically resolved private identifier."
				);
			}
			const key = `${input.fileName}:${start}`;
			if (!covered.has(key)) {
				const edits = changes.get(input.fileName) ?? [];
				edits.push({ start, end, newText: newName });
				changes.set(input.fileName, edits);
				covered.add(key);
			}
		}
		if (
			selected.size !== covered.size ||
			[...selected].some((key) => !covered.has(key))
		) {
			return refuse(
				"IncompleteCoverage",
				"The compiler rename does not cover every resolved private-member reference."
			);
		}
		const overlays = new Map<string, string>();
		for (const [inputFile, edits] of changes) {
			edits.sort((left, right) => left.start - right.start);
			const original = scope.reads.get(inputFile);
			if (original === undefined) {
				return refuse(
					"IncompleteCoverage",
					"A private-member source snapshot is missing."
				);
			}
			overlays.set(inputFile, applyTextChanges(original, edits));
		}
		scope.update(overlays.get(file) ?? content, overlays);
		const updated = scope.service.getProgram();
		if (
			!(
				updated &&
				preservesMemberIdentities(before, updated, changes, newName) &&
				completeTypes(scope, files, options)
			)
		) {
			return refuse(
				"NameConflict",
				"The replacement captures a member, changes another declaration identity or introduces a diagnostic."
			);
		}
		return {
			changes,
			inputs: [...scope.reads].map(([inputFile, text]) => ({
				file: inputFile,
				expectedHash: hashPlannedContent(text),
			})),
			compilerContext: scope.contextProof(),
		};
	} catch (error) {
		return refuse(
			"IncompleteCoverage",
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		scope.service.dispose();
	}
}
