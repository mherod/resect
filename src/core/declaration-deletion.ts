import ts from "typescript";
import { hasModifier } from "./ast-utils.ts";
import {
	identifierAt,
	identifierSymbol,
	isExportedBinding,
	isLexicalIdentifier,
} from "./lexical-identifiers.ts";
import { hasUnsafeLexicalScope, type RenameRefusal } from "./lexical-rename.ts";
import {
	changedCompilerContext,
	createSourceFileFromText,
	createTypeAwareLanguageService,
	languageServiceErrors,
	parentOf,
} from "./source-file.ts";
import {
	applyTextChanges,
	detachText,
	hashPlannedContent,
} from "./text-changes.ts";
import { typedSourceDeclarationErrors } from "./typed-source-diagnostics.ts";
import type { TypedSourcePlan } from "./typed-source-plan.ts";

export interface DeclarationDeletionSelection {
	name: string;
	namePosition: number;
	kind: "function" | "type" | "interface";
	start: number;
	end: number;
	removedText: string;
}

export interface DeclarationDeletionReference {
	file: string;
	start: number;
	end: number;
	documentation: boolean;
}

export interface DeclarationDeletionPlan
	extends TypedSourcePlan<DeclarationDeletionSelection> {
	references: DeclarationDeletionReference[];
	exported: boolean;
}

type RemovableDeclaration =
	| ts.FunctionDeclaration
	| ts.TypeAliasDeclaration
	| ts.InterfaceDeclaration;

function declarationKind(
	declaration: RemovableDeclaration
): DeclarationDeletionSelection["kind"] {
	if (ts.isFunctionDeclaration(declaration)) {
		return "function";
	}
	return ts.isTypeAliasDeclaration(declaration) ? "type" : "interface";
}

const FILE_DOCUMENTATION =
	/@(?:license|copyright|preserve|file|fileoverview|packageDocumentation)\b/iu;

/** Only adjacent, standalone JSDoc is owned by the selected declaration. */
function documentationStart(
	source: ts.SourceFile,
	declaration: ts.Node
): number {
	let start = declaration.getStart(source);
	for (const comment of [
		...ts.getJSDocCommentsAndTags(declaration),
	].reverse()) {
		const text = source.text.slice(comment.pos, comment.end);
		const gap = source.text.slice(comment.end, start);
		const lineStart = source.text.lastIndexOf("\n", comment.pos - 1) + 1;
		if (
			!text.startsWith("/**") ||
			FILE_DOCUMENTATION.test(text) ||
			gap.trim() ||
			(gap.match(/\n/gu)?.length ?? 0) > 1 ||
			source.text.slice(lineStart, comment.pos).trim()
		) {
			break;
		}
		start = comment.pos;
	}
	return start;
}

function removableDeclaration(
	source: ts.SourceFile,
	position: number
): RemovableDeclaration | undefined {
	const identifier = identifierAt(source, position);
	const declaration = parentOf(identifier);
	return identifier &&
		declaration &&
		(ts.isFunctionDeclaration(declaration) ||
			ts.isTypeAliasDeclaration(declaration) ||
			ts.isInterfaceDeclaration(declaration)) &&
		declaration.name === identifier &&
		parentOf(declaration) === source
		? declaration
		: undefined;
}

function remainingReferences(
	source: ts.SourceFile,
	selection: DeclarationDeletionSelection,
	symbol: ts.Symbol,
	checker: ts.TypeChecker,
	service: ts.LanguageService
): DeclarationDeletionReference[] {
	const references = new Map<string, DeclarationDeletionReference>();
	const comments = new Map<number, ts.CommentRange>();
	const add = (
		file: string,
		start: number,
		end: number,
		documentation: boolean
	) => {
		if (
			file === source.fileName &&
			start >= selection.start &&
			end <= selection.end
		) {
			return;
		}
		const key = `${file}:${start}:${end}`;
		const prior = references.get(key);
		references.set(key, {
			file,
			start,
			end,
			documentation: documentation || prior?.documentation === true,
		});
	};
	for (const group of service.findReferences(
		source.fileName,
		selection.namePosition
	) ?? []) {
		for (const reference of group.references) {
			add(
				reference.fileName,
				reference.textSpan.start,
				reference.textSpan.start + reference.textSpan.length,
				false
			);
		}
	}
	const visit = (node: ts.Node, documentation = false): void => {
		if (
			ts.isIdentifier(node) &&
			node.text === selection.name &&
			(documentation || isLexicalIdentifier(node))
		) {
			const binding = identifierSymbol(node, checker);
			if (binding === symbol || (documentation && !binding)) {
				add(
					source.fileName,
					node.getStart(source),
					node.getEnd(),
					documentation
				);
			}
		}
		ts.forEachChild(node, (child) => {
			visit(child, documentation);
		});
		if (!documentation) {
			for (const comment of [
				...(ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? []),
				...(ts.getTrailingCommentRanges(source.text, node.getEnd()) ?? []),
			]) {
				comments.set(comment.pos, comment);
			}
			for (const comment of ts.getJSDocCommentsAndTags(node)) {
				visit(comment, true);
			}
		}
	};
	visit(source);
	// Same-line documentation may be trailing trivia, so the compiler does not
	// attach its tags to a declaration. Parse that comment in an isolated owner
	// to retain conservative reference evidence without treating prose as code.
	for (const comment of comments.values()) {
		const text = source.text.slice(comment.pos, comment.end);
		if (!text.startsWith("/**")) {
			continue;
		}
		const parsed = createSourceFileFromText(
			"documentation.ts",
			`${text}\nconst documentation = 0;`
		);
		const statement = parsed.statements[0];
		if (!statement) {
			continue;
		}
		const inspect = (node: ts.Node): void => {
			if (ts.isIdentifier(node) && node.text === selection.name) {
				add(
					source.fileName,
					comment.pos + node.getStart(parsed),
					comment.pos + node.getEnd(),
					true
				);
			}
			ts.forEachChild(node, inspect);
		};
		for (const documentation of ts.getJSDocCommentsAndTags(statement)) {
			inspect(documentation);
		}
	}
	return [...references.values()].sort(
		(left, right) =>
			left.file.localeCompare(right.file) || left.start - right.start
	);
}

/** Delete one proven private binding; return only plain facts after disposal. */
export function planDeclarationDeletion(
	file: string,
	content: string,
	position: number,
	options: ts.CompilerOptions,
	root: string
): DeclarationDeletionPlan {
	const result: DeclarationDeletionPlan = {
		changes: [],
		references: [],
		exported: false,
	};
	const refuse = (
		code: RenameRefusal["code"],
		message: string
	): DeclarationDeletionPlan => ({
		...result,
		changes: [],
		error: { code, message },
	});
	if (
		!Number.isSafeInteger(position) ||
		position < 0 ||
		position >= content.length
	) {
		return refuse(
			"InvalidPosition",
			"Position must identify a declaration name by UTF-16 offset."
		);
	}
	const scope = createTypeAwareLanguageService(file, content, options, root);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (!(program && source)) {
			return refuse(
				"InvalidSource",
				"The selected declaration's compiler context is unavailable."
			);
		}
		const declaration = removableDeclaration(source, position);
		if (!declaration?.name) {
			return refuse(
				"InvalidPosition",
				"Select a top-level function, type alias or interface name."
			);
		}
		const removalStart = documentationStart(source, declaration);
		result.selection = {
			name: declaration.name.text,
			namePosition: declaration.name.getStart(source),
			kind: declarationKind(declaration),
			start: removalStart,
			end: declaration.getEnd(),
			removedText: detachText(
				content.slice(removalStart, declaration.getEnd())
			),
		};
		const checker = program.getTypeChecker();
		const symbol = checker.getSymbolAtLocation(declaration.name);
		if (
			!symbol ||
			symbol.declarations?.length !== 1 ||
			symbol.declarations[0] !== declaration
		) {
			return refuse(
				"AmbiguousTarget",
				"Deletion requires one unmerged declaration with a resolved binding."
			);
		}
		result.exported =
			hasModifier(declaration, ts.SyntaxKind.ExportKeyword) ||
			hasModifier(declaration, ts.SyntaxKind.DefaultKeyword) ||
			isExportedBinding(symbol, source, checker);
		result.references = remainingReferences(
			source,
			result.selection,
			symbol,
			checker,
			scope.service
		);
		if (result.exported || result.references.length > 0) {
			return refuse(
				"UnsupportedTarget",
				result.exported
					? "Exported declarations remain protected."
					: "Remaining references prevent declaration deletion."
			);
		}
		if (
			source.isDeclarationFile ||
			!ts.isExternalModule(source) ||
			hasModifier(declaration, ts.SyntaxKind.DeclareKeyword) ||
			(ts.isFunctionDeclaration(declaration) && !declaration.body) ||
			hasUnsafeLexicalScope(source)
		) {
			return refuse(
				"UnsupportedTarget",
				"Deletion requires a private executable module declaration without ambient or dynamic-scope hazards."
			);
		}
		const before = languageServiceErrors(scope.service, file);
		if (
			before.length ||
			typedSourceDeclarationErrors(program, source, options)
		) {
			return refuse(
				"InvalidSource",
				`The original type context is incomplete: ${before[0] ?? "declaration emission failed"}`
			);
		}
		const changes = [
			{ start: result.selection.start, end: result.selection.end, newText: "" },
		];
		scope.update(applyTextChanges(content, changes));
		const updatedProgram = scope.service.getProgram();
		const updated = updatedProgram?.getSourceFile(file);
		if (!(updatedProgram && updated && ts.isExternalModule(updated))) {
			return refuse(
				"UnsupportedTarget",
				"Deletion cannot remove the source's module boundary."
			);
		}
		const after = languageServiceErrors(scope.service, file);
		if (
			after.length ||
			typedSourceDeclarationErrors(updatedProgram, updated, options)
		) {
			return refuse(
				"UnsupportedTarget",
				`Deletion changes the type context: ${after[0] ?? "declaration emission failed"}`
			);
		}
		const compilerContext = scope.contextProof();
		const changed = changedCompilerContext(compilerContext);
		if (changed) {
			return refuse(
				"StaleSource",
				`A compiler input changed during deletion planning: ${changed}`
			);
		}
		return {
			...result,
			changes,
			compilerContext,
			inputs: [...scope.reads].map(([inputFile, text]) => ({
				file: inputFile,
				expectedHash: hashPlannedContent(text),
			})),
		};
	} catch (error) {
		return refuse(
			"InvalidSource",
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		scope.service.dispose();
	}
}
