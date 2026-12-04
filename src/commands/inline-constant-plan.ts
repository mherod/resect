import {
	type ConstantInliningSelection,
	planConstantInlining,
} from "../core/constant-inlining.ts";
import type { InlineConstantResult } from "./inline-constant.ts";
import type { ModuleMutationPlan } from "./module-mutation-plan.ts";
import { createTypedSelectionMutationPlanner } from "./typed-source-mutation-plan.ts";

export type InlineConstantPlan = ModuleMutationPlan<InlineConstantResult>;

export const { plan: planInlineConstant, refuse: refusedConstantInlining } =
	createTypedSelectionMutationPlanner<
		{ position: number },
		ConstantInliningSelection,
		Pick<InlineConstantResult, "inlinedConstant">
	>({
		operation: "constant inlining",
		oldName: "selected constant",
		newName: () => "initializer",
		emptyMessage: "No supported constant inlining was produced.",
		analyze: (file, content, input, options, root) =>
			planConstantInlining(file, content, input.position, options, root),
		details: (file, input, selection) => ({
			inlinedConstant: { file, ...input, ...selection },
		}),
	});
