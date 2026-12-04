import path from "node:path";
import type { ConstantExtractionSelection } from "../core/constant-extraction.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import {
	planExtractConstant,
	refusedConstantExtraction,
} from "./extract-constant-plan.ts";
import type { ModuleMutationExecutionContext } from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";
import {
	createRangeMutationExecutor,
	type RangeMutationOptions,
} from "./range-mutation-execution.ts";

export type ExtractConstantOptions = RangeMutationOptions;
export type ExtractConstantExecutionContext = ModuleMutationExecutionContext;

export interface ExtractConstantResult {
	success: boolean;
	extractedConstant: Pick<
		ConstantExtractionSelection,
		"name" | "start" | "end"
	> & {
		file: string;
	};
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export const executeExtractConstant =
	createRangeMutationExecutor<ExtractConstantResult>({
		operation: "extract-constant",
		scopeMessage:
			"Constant extraction selects one project and cannot expand to workspace scope.",
		plan: planExtractConstant,
		refuse: refusedConstantExtraction,
		workerPlan: async (args, previewOnly) =>
			runMutationPlanning({
				kind: "extract-constant",
				args,
				previewOnly,
				compactWrites: true,
			}),
	});

export const serializeExtractConstantOutcome = createModuleMutationSerializer(
	(result: ExtractConstantResult, root: string) => ({
		extractedConstant: {
			...result.extractedConstant,
			file: path.relative(root, result.extractedConstant.file),
		},
	})
);

export async function extractConstantCommand(
	options: ExtractConstantOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeExtractConstant,
		serializeExtractConstantOutcome,
		{
			action: "extract constant",
			pastAction: "Extracted constant",
			rollback: "Constant extraction changes were rolled back.",
		}
	);
}
