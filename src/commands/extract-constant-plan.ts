import {
	type ConstantExtractionSelection,
	planConstantExtraction,
} from "../core/constant-extraction.ts";
import type { ExtractConstantResult } from "./extract-constant.ts";
import type { ModuleMutationPlan } from "./module-mutation-plan.ts";
import { createTypedSourceMutationPlanner } from "./typed-source-mutation-plan.ts";

export type ExtractConstantPlan = ModuleMutationPlan<ExtractConstantResult>;

export const { plan: planExtractConstant, refuse: refusedConstantExtraction } =
	createTypedSourceMutationPlanner<
		ConstantExtractionSelection,
		Pick<ExtractConstantResult, "extractedConstant">
	>({
		operation: "constant extraction",
		oldName: "selected expression",
		emptyMessage: "No supported constant extraction was produced.",
		analyze: planConstantExtraction,
		details: (file, name, start, end, selection) => ({
			extractedConstant: { file, name, start, end, ...selection },
		}),
	});
