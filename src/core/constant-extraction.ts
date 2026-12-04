import ts from "typescript";
import { expressionAtRange, isIdentifierName } from "./ast-utils.ts";
import {
	type ConstantPlacement,
	constantPlacement,
	constantTypeState,
	unsupportedConstantExpression,
} from "./constant-extraction-selection.ts";
import {
	type MovedRegion,
	preservesMovedBindings,
} from "./extraction-bindings.ts";
import {
	type LocalExtractionEdits,
	nameExtractionEdits,
} from "./extraction-edits.ts";
import { identifierAt, lexicalIdentifierIndex } from "./lexical-identifiers.ts";
import { hasUnsafeLexicalScope } from "./lexical-rename.ts";
import {
	changedCompilerContext,
	createTypeAwareLanguageService,
	languageServiceErrors,
	parentOf,
} from "./source-file.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	refuseTextChanges,
} from "./text-changes.ts";
import { typedSourceDeclarationErrors } from "./typed-source-diagnostics.ts";
import type { TypedSourcePlan } from "./typed-source-plan.ts";

export interface ConstantExtractionSelection {
	name: string;
	start: number;
	end: number;
}

export type ConstantExtractionPlan =
	TypedSourcePlan<ConstantExtractionSelection>;

const unsupported = (message: string): ConstantExtractionPlan =>
	refuseTextChanges("UnsupportedTarget", message);

function localConstantEdits(
	source: ts.SourceFile,
	selected: ts.Expression,
	placement: ConstantPlacement
): LocalExtractionEdits {
	const names = new Set(
		[...lexicalIdentifierIndex(source).values()].map(
			(identifier) => identifier.text
		)
	);
	let temporaryName = "__resectExtracted";
	while (names.has(temporaryName)) {
		temporaryName += "_";
	}
	const leading = ts.getLeadingCommentRanges(
		source.text,
		placement.statement.getFullStart()
	);
	const afterOpeningBrace =
		placement.block.statements[0] === placement.statement
			? ts.getTrailingCommentRanges(
					source.text,
					placement.statement.getFullStart()
				)
			: undefined;
	const position =
		afterOpeningBrace?.[0]?.pos ??
		leading?.[0]?.pos ??
		placement.statement.getStart(source);
	const lineStart = source.text.lastIndexOf("\n", position - 1) + 1;
	const prefix = source.text.slice(lineStart, position);
	const indent = /^\s*$/u.test(prefix) ? prefix : "";
	const newline = source.text.includes("\r\n") ? "\r\n" : "\n";
	const annotation = placement.contextType
		? `: ${placement.contextType.getText(source)}`
		: "";
	return {
		insertion: {
			start: position,
			end: position,
			newText: `const ${temporaryName}${annotation} = ${selected.getText(source)};${newline}${indent}`,
		},
		replacement: {
			start: selected.getStart(source),
			end: selected.getEnd(),
			newText: temporaryName,
		},
		namePosition: position + "const ".length,
		temporaryName,
	};
}

function immediateConstant(
	source: ts.SourceFile,
	namePosition: number,
	placement: ConstantPlacement
): ts.VariableDeclaration | undefined {
	const declaration = parentOf(identifierAt(source, namePosition));
	const statement = parentOf(parentOf(declaration));
	if (
		!(
			declaration &&
			ts.isVariableDeclaration(declaration) &&
			declaration.initializer &&
			statement &&
			ts.isVariableStatement(statement) &&
			parentOf(statement) === placement.block
		)
	) {
		return undefined;
	}
	const index = placement.block.statements.indexOf(statement);
	return placement.block.statements[index + 1] === placement.statement
		? declaration
		: undefined;
}

export function planConstantExtraction(
	file: string,
	content: string,
	start: number,
	end: number,
	name: string,
	options: ts.CompilerOptions,
	currentDirectory: string
): ConstantExtractionPlan {
	if (
		!(Number.isInteger(start) && Number.isInteger(end)) ||
		start < 0 ||
		end <= start ||
		end > content.length
	) {
		return refuseTextChanges(
			"InvalidPosition",
			"Start and end must select one complete non-empty UTF-16 expression range."
		);
	}
	if (!isIdentifierName(name)) {
		return refuseTextChanges(
			"InvalidName",
			"The constant name must be a valid identifier."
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
				"Select an expression in an executable TypeScript module."
			);
		}
		const selected = expressionAtRange(source, start, end);
		if (!selected) {
			return refuseTextChanges(
				"InvalidPosition",
				"Select exactly one complete expression."
			);
		}
		const placement = constantPlacement(selected);
		if (
			!placement ||
			unsupportedConstantExpression(selected) ||
			hasUnsafeLexicalScope(source)
		) {
			return unsupported(
				"Select a whole return value or single const/let initializer directly in a block, without assignments, updates, suspended evaluation or unsafe scope/name effects."
			);
		}
		const before = languageServiceErrors(scope.service, file);
		if (
			before.length ||
			typedSourceDeclarationErrors(program, source, options)
		) {
			return unsupported(
				`The selected source must have complete valid typing and declarations: ${before[0] ?? "declaration emission is incomplete"}`
			);
		}
		const checker = program.getTypeChecker();
		if (
			(checker.getContextualType(selected) && !placement.contextType) ||
			(placement.contextType && ts.isTypePredicateNode(placement.contextType))
		) {
			return unsupported(
				"The expression's contextual type cannot be preserved as an explicit local annotation."
			);
		}
		const beforeTypes = constantTypeState(checker, selected, placement);
		const extracted = localConstantEdits(source, selected, placement);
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
			return unsupported("The local constant insertion is missing.");
		}
		scope.update(applyTextChanges(content, changes));
		const updatedProgram = scope.service.getProgram();
		const updated = updatedProgram?.getSourceFile(file);
		const reference =
			updated &&
			expressionAtRange(
				updated,
				start + insertion.newText.length,
				start + insertion.newText.length + name.length
			);
		const updatedPlacement = reference && constantPlacement(reference);
		const declaration =
			updated &&
			updatedPlacement &&
			immediateConstant(updated, extracted.namePosition, updatedPlacement);
		if (
			!(
				updatedProgram &&
				updated &&
				reference &&
				updatedPlacement &&
				declaration?.initializer
			)
		) {
			return unsupported(
				"The local constant is not immediately before the original statement in its original block."
			);
		}
		const after = languageServiceErrors(scope.service, file);
		if (
			after.length ||
			typedSourceDeclarationErrors(updatedProgram, updated, options)
		) {
			return unsupported(
				`Constant extraction changes the type or declaration context: ${after[0] ?? "declaration emission is incomplete"}`
			);
		}
		const updatedChecker = updatedProgram.getTypeChecker();
		if (
			constantTypeState(
				updatedChecker,
				declaration.initializer,
				updatedPlacement
			) !== beforeTypes
		) {
			return unsupported(
				"Constant extraction would change an inferred expression, binding or function type."
			);
		}
		const moved: MovedRegion[] = [
			{ before: selected, after: declaration.initializer },
		];
		if (placement.contextType && declaration.type) {
			moved.push({ before: placement.contextType, after: declaration.type });
		}
		if (
			!preservesMovedBindings(
				source,
				checker,
				updated,
				updatedChecker,
				moved,
				changes
			)
		) {
			return unsupported(
				"The extracted expression or its type annotation would change an original binding identity."
			);
		}
		const compilerContext = scope.contextProof();
		const changed = changedCompilerContext(compilerContext);
		if (changed) {
			return refuseTextChanges(
				"StaleSource",
				`A compiler input changed during constant extraction: ${changed}`
			);
		}
		return {
			changes,
			selection: { name, start, end },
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
