import {
	planTypeExtraction,
	type TypeExtractionSelection,
} from "../core/type-extraction.ts";
import type { ExtractTypeResult } from "./extract-type.ts";
import type { ModuleMutationPlan } from "./module-mutation-plan.ts";
import { createTypedSourceMutationPlanner } from "./typed-source-mutation-plan.ts";

export type ExtractTypePlan = ModuleMutationPlan<ExtractTypeResult>;

export const { plan: planExtractType, refuse: refusedTypeExtraction } =
	createTypedSourceMutationPlanner<
		TypeExtractionSelection,
		Pick<ExtractTypeResult, "extractedType">
	>({
		operation: "type extraction",
		oldName: "selected type",
		emptyMessage: "No supported type extraction was produced.",
		analyze: planTypeExtraction,
		details: (file, name, start, end, selection) => ({
			extractedType: { file, name, start, end, ...selection },
		}),
	});
