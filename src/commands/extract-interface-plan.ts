import {
	type InterfaceExtractionSelection,
	planInterfaceExtraction,
} from "../core/interface-extraction.ts";
import type { InterfaceExtractionInput } from "../core/interface-extraction-input.ts";
import type { ExtractInterfaceResult } from "./extract-interface.ts";
import type { ModuleMutationPlan } from "./module-mutation-plan.ts";
import { createTypedSelectionMutationPlanner } from "./typed-source-mutation-plan.ts";

export type ExtractInterfacePlan = ModuleMutationPlan<ExtractInterfaceResult>;

export const {
	plan: planExtractInterface,
	refuse: refusedInterfaceExtraction,
} = createTypedSelectionMutationPlanner<
	InterfaceExtractionInput,
	InterfaceExtractionSelection,
	Pick<ExtractInterfaceResult, "extractedInterface">
>({
	operation: "interface extraction",
	oldName: "selected class",
	newName: (input) => input.name,
	emptyMessage: "No supported class interface extraction was produced.",
	analyze: planInterfaceExtraction,
	details: (file, input, selection) => ({
		extractedInterface: { file, ...input, ...selection },
	}),
});
