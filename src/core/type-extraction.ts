import ts from "typescript";
import { hasModifier, isIdentifierName } from "./ast-utils.ts";
import {
	type LocalExtractionEdits,
	nameExtractionEdits,
} from "./extraction-edits.ts";
import { identifierAt } from "./lexical-identifiers.ts";
import {
	changedCompilerContext,
	createSourceFileFromText,
	createTypeAwareLanguageService,
	languageServiceErrors,
	parentOf,
} from "./source-file.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	refuseTextChanges,
	type TextChange,
} from "./text-changes.ts";
import {
	preservesExtractedTypeBindings,
	referencedTypeParameters,
} from "./type-extraction-bindings.ts";
import { typedSourceDeclarationErrors } from "./typed-source-diagnostics.ts";
import type { TypedSourcePlan } from "./typed-source-plan.ts";

export interface TypeExtractionSelection {
	name: string;
	start: number;
	end: number;
	typeParameters: string[];
}

export type TypeExtractionPlan = TypedSourcePlan<TypeExtractionSelection>;

const unsupported = (message: string): TypeExtractionPlan =>
	refuseTextChanges("UnsupportedTarget", message);

function exactInlineType(
	source: ts.SourceFile,
	start: number,
	end: number
): ts.TypeNode | undefined {
	const visit = (node: ts.Node): ts.TypeNode | undefined => {
		if (node.getStart(source) > start || node.getEnd() < end) {
			return undefined;
		}
		if (
			ts.isTypeNode(node) &&
			node.getStart(source) === start &&
			node.getEnd() === end
		) {
			let inner = node;
			while (ts.isParenthesizedTypeNode(inner)) {
				inner = inner.type;
			}
			if (
				ts.isTypeLiteralNode(inner) ||
				ts.isUnionTypeNode(inner) ||
				ts.isIntersectionTypeNode(inner) ||
				ts.isFunctionTypeNode(inner)
			) {
				return node;
			}
		}
		return ts.forEachChild(node, visit);
	};
	return visit(source);
}

function unsupportedTypeContext(selected: ts.TypeNode): boolean {
	let owner: ts.Node | undefined = selected;
	while (owner) {
		if (
			hasModifier(owner, ts.SyntaxKind.DeclareKeyword) ||
			ts.isModuleDeclaration(owner)
		) {
			return true;
		}
		owner = parentOf(owner);
	}
	const visit = (node: ts.Node): boolean | undefined =>
		node.kind === ts.SyntaxKind.ThisType || ts.forEachChild(node, visit);
	return visit(selected) === true;
}

function compilerTypeExtraction(
	service: ts.LanguageService,
	source: ts.SourceFile,
	selected: ts.TypeNode,
	parameters: ReadonlyMap<string, ts.TypeParameterDeclaration>
): LocalExtractionEdits | undefined {
	const selection = { pos: selected.getStart(source), end: selected.getEnd() };
	const refactors = service.getApplicableRefactors(
		source.fileName,
		selection,
		{ provideRefactorNotApplicableReason: true },
		"invoked",
		"refactor.extract.type"
	);
	const format = ts.getDefaultFormatCodeSettings(
		source.text.includes("\r\n") ? "\r\n" : "\n"
	);
	for (const refactor of refactors) {
		for (const action of refactor.actions) {
			if (
				action.kind !== "refactor.extract.type" ||
				action.notApplicableReason
			) {
				continue;
			}
			const result = service.getEditsForRefactor(
				source.fileName,
				format,
				selection,
				refactor.name,
				action.name,
				{}
			);
			const fileEdits = result?.edits[0];
			if (
				!(
					result?.edits.length === 1 &&
					fileEdits?.fileName === source.fileName &&
					!fileEdits.isNewFile &&
					fileEdits.textChanges.length === 2
				)
			) {
				continue;
			}
			const changes = fileEdits.textChanges.map((change) => ({
				start: change.span.start,
				end: change.span.start + change.span.length,
				newText: change.newText,
			}));
			const insertion = changes.find(
				(change) => change.start === change.end && change.start < selection.pos
			);
			const replacement = changes.find(
				(change) =>
					change.start === selection.pos && change.end === selection.end
			);
			if (!(insertion && replacement)) {
				continue;
			}
			const insertedSource = createSourceFileFromText(
				source.fileName,
				insertion.newText
			);
			const alias = insertedSource.statements[0];
			if (
				!(
					insertedSource.statements.length === 1 &&
					alias &&
					ts.isTypeAliasDeclaration(alias) &&
					!alias.modifiers?.length
				)
			) {
				continue;
			}
			const preserved: TextChange[] = [
				{
					start: alias.type.getStart(insertedSource),
					end: alias.type.getEnd(),
					newText: selected.getText(source),
				},
			];
			let complete = true;
			for (const parameter of alias.typeParameters ?? []) {
				const original = parameters.get(parameter.name.text);
				if (!original) {
					complete = false;
					break;
				}
				preserved.push({
					start: parameter.getStart(insertedSource),
					end: parameter.getEnd(),
					newText: original.getText(source),
				});
			}
			if (!complete) {
				continue;
			}
			return {
				insertion: {
					...insertion,
					newText: applyTextChanges(insertion.newText, preserved),
				},
				replacement,
				namePosition: insertion.start + alias.name.getStart(insertedSource),
				temporaryName: alias.name.text,
			};
		}
	}
	return undefined;
}

export function planTypeExtraction(
	file: string,
	content: string,
	start: number,
	end: number,
	name: string,
	options: ts.CompilerOptions,
	currentDirectory: string
): TypeExtractionPlan {
	if (
		!(Number.isInteger(start) && Number.isInteger(end)) ||
		start < 0 ||
		end <= start ||
		end > content.length
	) {
		return refuseTextChanges(
			"InvalidPosition",
			"Start and end must select one complete non-empty UTF-16 type range."
		);
	}
	if (!isIdentifierName(name)) {
		return refuseTextChanges(
			"InvalidName",
			"The type alias name must be a valid identifier."
		);
	}
	const scope = createTypeAwareLanguageService(
		file,
		content,
		options,
		currentDirectory
	);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (
			!(
				program &&
				source &&
				ts.isExternalModule(source) &&
				!source.isDeclarationFile
			)
		) {
			return unsupported(
				"Select an inline type in an executable TypeScript module."
			);
		}
		const selected = exactInlineType(source, start, end);
		if (!selected) {
			return refuseTextChanges(
				"InvalidPosition",
				"Select exactly one inline object, union, intersection or function type."
			);
		}
		if (unsupportedTypeContext(selected) || options.emitDecoratorMetadata) {
			return unsupported(
				"Ambient, namespace, this-type and decorator-metadata contexts are unsupported."
			);
		}
		const before = languageServiceErrors(scope.service, file);
		if (
			before.length ||
			typedSourceDeclarationErrors(program, source, options)
		) {
			return unsupported(
				`The selected source must have a complete valid type and declaration context: ${before[0] ?? "declaration emission is incomplete"}`
			);
		}
		const checker = program.getTypeChecker();
		const parameters = referencedTypeParameters(source, selected, checker);
		const extracted =
			parameters &&
			compilerTypeExtraction(scope.service, source, selected, parameters);
		if (!(parameters && extracted)) {
			return unsupported(
				"The compiler cannot represent this exact selection as one private same-file alias."
			);
		}
		const changes = nameExtractionEdits(
			file,
			content,
			extracted,
			name,
			options
		);
		if (!Array.isArray(changes)) {
			return { changes: [], error: changes };
		}
		const insertion = changes[0];
		if (!insertion) {
			return unsupported("The type alias insertion is missing.");
		}
		scope.update(applyTextChanges(content, changes));
		const updatedProgram = scope.service.getProgram();
		const updated = updatedProgram?.getSourceFile(file);
		if (!(updatedProgram && updated)) {
			return unsupported("The transformed type context is unavailable.");
		}
		const alias = parentOf(identifierAt(updated, extracted.namePosition));
		const reference = parentOf(
			identifierAt(updated, start + insertion.newText.length)
		);
		const owner = parentOf(alias);
		if (
			!(
				alias &&
				ts.isTypeAliasDeclaration(alias) &&
				reference &&
				ts.isTypeReferenceNode(reference) &&
				owner &&
				(ts.isSourceFile(owner) || ts.isBlock(owner)) &&
				!alias.modifiers?.length
			)
		) {
			return unsupported(
				"The generated alias is not a private declaration in a supported lexical scope."
			);
		}
		const after = languageServiceErrors(scope.service, file);
		if (
			after.length ||
			typedSourceDeclarationErrors(updatedProgram, updated, options)
		) {
			return unsupported(
				`Type extraction changes the type or declaration context: ${after[0] ?? "declaration emission is incomplete"}`
			);
		}
		if (
			!preservesExtractedTypeBindings(
				source,
				selected,
				checker,
				updated,
				alias,
				reference,
				updatedProgram.getTypeChecker(),
				parameters,
				changes
			)
		) {
			return unsupported(
				"The extracted type or a copied generic constraint would change its original binding identity."
			);
		}
		const compilerContext = scope.contextProof();
		const changed = changedCompilerContext(compilerContext);
		if (changed) {
			return refuseTextChanges(
				"StaleSource",
				`A compiler input changed during type extraction: ${changed}`
			);
		}
		return {
			changes,
			selection: {
				name,
				start,
				end,
				typeParameters:
					alias.typeParameters?.map((parameter) => parameter.name.text) ?? [],
			},
			inputs: [...scope.reads].map(([inputFile, text]) => ({
				file: inputFile,
				expectedHash: hashPlannedContent(text),
			})),
			compilerContext,
		};
	} catch (error) {
		return refuseTextChanges(
			"InvalidSource",
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		scope.service.dispose();
	}
}
