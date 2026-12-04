import {
	type FunctionExtractionSelection,
	planFunctionExtraction,
} from "../core/function-extraction.ts";
import type { ExtractFunctionResult } from "./extract-function.ts";
import type { ModuleMutationPlan } from "./module-mutation-plan.ts";
import { createTypedSourceMutationPlanner } from "./typed-source-mutation-plan.ts";

export type ExtractFunctionPlan = ModuleMutationPlan<ExtractFunctionResult>;

export const { plan: planExtractFunction, refuse: refusedFunctionExtraction } =
	createTypedSourceMutationPlanner<
		FunctionExtractionSelection,
		Pick<ExtractFunctionResult, "extractedFunction">
	>({
		operation: "statement extraction",
		oldName: "selected statements",
		emptyMessage: "No supported statement extraction was produced.",
		analyze: planFunctionExtraction,
		details: (file, name, start, end, selection) => ({
			extractedFunction: { file, name, start, end, ...selection },
		}),
	});
