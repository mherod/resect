import path from "node:path";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { TypeExtractionSelection } from "../core/type-extraction.ts";
import type { UpdatedReference } from "../types/move.ts";
import { planExtractType, refusedTypeExtraction } from "./extract-type-plan.ts";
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

export type ExtractTypeOptions = RangeMutationOptions;
export type ExtractTypeExecutionContext = ModuleMutationExecutionContext;

export interface ExtractTypeResult {
	success: boolean;
	extractedType: Pick<TypeExtractionSelection, "name" | "start" | "end"> & {
		file: string;
		typeParameters?: string[];
	};
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export const executeExtractType =
	createRangeMutationExecutor<ExtractTypeResult>({
		operation: "extract-type",
		scopeMessage:
			"Type extraction selects one project and cannot expand to workspace scope.",
		plan: planExtractType,
		refuse: refusedTypeExtraction,
		workerPlan: async (args, previewOnly) =>
			runMutationPlanning({
				kind: "extract-type",
				args,
				previewOnly,
				compactWrites: true,
			}),
	});

export const serializeExtractTypeOutcome = createModuleMutationSerializer(
	(result: ExtractTypeResult, root: string) => ({
		extractedType: {
			...result.extractedType,
			file: path.relative(root, result.extractedType.file),
		},
	})
);

export async function extractTypeCommand(
	options: ExtractTypeOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeExtractType,
		serializeExtractTypeOutcome,
		{
			action: "extract type",
			pastAction: "Extracted type",
			rollback: "Type extraction changes were rolled back.",
		}
	);
}
