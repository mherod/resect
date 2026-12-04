import path from "node:path";
import type { FunctionExtractionSelection } from "../core/function-extraction.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	planExtractFunction,
	refusedFunctionExtraction,
} from "./extract-function-plan.ts";
import type { ModuleMutationExecutionContext } from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";
import { createRangeMutationExecutor } from "./range-mutation-execution.ts";

export interface ExtractFunctionOptions extends MutatingCommandOptions {
	file: string;
	name: string;
	start: number;
	end: number;
	json?: boolean;
	verify?: boolean;
}

export interface ExtractFunctionResult {
	success: boolean;
	extractedFunction: Pick<
		FunctionExtractionSelection,
		"name" | "start" | "end"
	> & {
		file: string;
		parameters?: FunctionExtractionSelection["parameters"];
		output?: FunctionExtractionSelection["output"];
	};
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export type ExtractFunctionExecutionContext = ModuleMutationExecutionContext;

export const executeExtractFunction = createRangeMutationExecutor<
	ExtractFunctionResult,
	ExtractFunctionOptions
>({
	operation: "extract-function",
	scopeMessage:
		"Statement extraction selects one project and cannot expand to workspace scope.",
	plan: planExtractFunction,
	refuse: refusedFunctionExtraction,
	workerPlan: async (args, previewOnly) =>
		runMutationPlanning({
			kind: "extract-function",
			args,
			previewOnly,
			compactWrites: true,
		}),
});

export const serializeExtractFunctionOutcome = createModuleMutationSerializer(
	(result: ExtractFunctionResult, root: string) => ({
		extractedFunction: {
			...result.extractedFunction,
			file: path.relative(root, result.extractedFunction.file),
		},
	})
);

export async function extractFunctionCommand(
	options: ExtractFunctionOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeExtractFunction,
		serializeExtractFunctionOutcome,
		{
			action: "extract function",
			pastAction: "Extracted function",
			rollback: "Statement extraction changes were rolled back.",
		}
	);
}
