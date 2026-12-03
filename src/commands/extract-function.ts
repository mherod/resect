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
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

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

export const executeExtractFunction = createModuleMutationExecutor<
	ExtractFunctionOptions,
	ExtractFunctionResult
>({
	operation: "extract-function",
	scopeMessage:
		"Statement extraction selects one project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const args: Parameters<typeof planExtractFunction> = [
			file,
			options.name,
			options.start,
			options.end,
			project,
		];
		return {
			file,
			localPlan: async () => planExtractFunction(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "extract-function",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) =>
				refusedFunctionExtraction(
					file,
					options.name,
					options.start,
					options.end,
					errors
				),
			journalArgs: {
				file: path.relative(project.rootDir, file),
				name: options.name,
				start: options.start,
				end: options.end,
			},
		};
	},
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
