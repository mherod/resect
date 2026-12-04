import ts from "typescript";
import { expressionAtRange, sourceComments } from "./ast-utils.ts";
import {
	constantPlacement,
	constantTypeState,
} from "./constant-extraction-selection.ts";
import { selectConstantInlining } from "./constant-inlining-selection.ts";
import { movedPosition } from "./extraction-bindings.ts";
import { hasUnsafeLexicalScope } from "./lexical-rename.ts";
import {
	changedCompilerContext,
	createTypeAwareLanguageService,
	languageServiceErrors,
} from "./source-file.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	refuseTextChanges,
	type TextChange,
} from "./text-changes.ts";
import { typedSourceDeclarationErrors } from "./typed-source-diagnostics.ts";
import type { TypedSourcePlan } from "./typed-source-plan.ts";

export interface ConstantInliningSelection {
	name: string;
	position: number;
	declaration: { start: number; end: number };
	reference: { start: number; end: number };
	initializer: string;
}

export type ConstantInliningPlan = TypedSourcePlan<ConstantInliningSelection>;

/** Replace one proven read and remove one declaration in a typed source overlay. */
export function planConstantInlining(
	file: string,
	content: string,
	position: number,
	options: ts.CompilerOptions,
	currentDirectory: string
): ConstantInliningPlan {
	if (
		!Number.isSafeInteger(position) ||
		position < 0 ||
		position >= content.length
	) {
		return refuseTextChanges(
			"InvalidPosition",
			"Position must select a const identifier using a valid UTF-16 offset."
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
			) ||
			hasUnsafeLexicalScope(source)
		) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"Select a local constant in an executable TypeScript module with statically known scope."
			);
		}
		const before = languageServiceErrors(scope.service, file);
		if (
			before.length ||
			typedSourceDeclarationErrors(program, source, options)
		) {
			return refuseTextChanges(
				"UnsupportedTarget",
				`The source must have complete unsuppressed typing: ${before[0] ?? "declaration context is incomplete"}`
			);
		}
		const checker = program.getTypeChecker();
		const target = selectConstantInlining(
			source,
			checker,
			scope.service,
			position
		);
		const beforeTypes = constantTypeState(
			checker,
			target.consumer,
			target.placement
		);
		const initializer = target.initializer.getText(source);
		const declarationStart = target.statement.getStart(source);
		const declarationEnd = target.statement.getEnd();
		const initializerStart = target.initializer.getStart(source);
		const initializerEnd = target.initializer.getEnd();
		const newline = content.includes("\r\n") ? "\r\n" : "\n";
		const retainedComments = [
			...sourceComments(content.slice(declarationStart, initializerStart)),
			...sourceComments(content.slice(initializerEnd, declarationEnd)),
		];
		const changes: TextChange[] = [
			{
				start: declarationStart,
				end: declarationEnd,
				newText: retainedComments.length
					? `${retainedComments.join(newline)}${newline}`
					: "",
			},
			{
				start: target.reference.getStart(source),
				end: target.reference.getEnd(),
				newText: `(${initializer})`,
			},
		];
		const updatedText = applyTextChanges(content, changes);
		scope.update(updatedText);
		const updatedProgram = scope.service.getProgram();
		const updated = updatedProgram?.getSourceFile(file);
		const consumerStart = movedPosition(
			target.consumer.getStart(source),
			changes
		);
		const consumerEnd = movedPosition(target.consumer.getEnd(), changes);
		const consumer =
			updated && expressionAtRange(updated, consumerStart, consumerEnd);
		const placement = consumer && constantPlacement(consumer);
		if (!(updatedProgram && updated && consumer && placement)) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"Inlining could not retain the original consuming statement."
			);
		}
		const after = languageServiceErrors(scope.service, file);
		if (
			after.length ||
			typedSourceDeclarationErrors(updatedProgram, updated, options) ||
			constantTypeState(
				updatedProgram.getTypeChecker(),
				consumer,
				placement
			) !== beforeTypes
		) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"Inlining would change an inferred expression, binding, function type or declaration context."
			);
		}
		const compilerContext = scope.contextProof();
		const stale = changedCompilerContext(compilerContext);
		if (stale) {
			return refuseTextChanges(
				"StaleSource",
				`A compiler input changed during constant inlining: ${stale}`
			);
		}
		return {
			changes,
			selection: {
				name: target.name.text,
				position,
				declaration: { start: declarationStart, end: declarationEnd },
				reference: {
					start: target.reference.getStart(source),
					end: target.reference.getEnd(),
				},
				initializer,
			},
			inputs: [...scope.reads].map(([inputFile, text]) => ({
				file: inputFile,
				expectedHash: hashPlannedContent(text),
			})),
			compilerContext,
		};
	} catch (error) {
		return refuseTextChanges(
			"UnsupportedTarget",
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		scope.service.dispose();
	}
}
