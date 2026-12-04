import path from "node:path";
import type { MutatingCommandOptions } from "../types.ts";
import {
	type IntroduceParameterResult,
	planIntroduceParameter,
	refusedParameterIntroduction,
} from "./introduce-parameter-plan.ts";
import type { ModuleMutationExecutionContext } from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";
import { createRangeMutationExecutor } from "./range-mutation-execution.ts";

export type { IntroduceParameterResult } from "./introduce-parameter-plan.ts";
export type IntroduceParameterExecutionContext = ModuleMutationExecutionContext;

export interface IntroduceParameterOptions extends MutatingCommandOptions {
	file: string;
	name: string;
	start: number;
	end: number;
	json?: boolean;
	verify?: boolean;
}

export const executeIntroduceParameter = createRangeMutationExecutor<
	IntroduceParameterResult,
	IntroduceParameterOptions
>({
	operation: "introduce-parameter",
	scopeMessage:
		"Parameter introduction selects one project and cannot expand to workspace scope.",
	plan: planIntroduceParameter,
	refuse: refusedParameterIntroduction,
	workerPlan: async (args, previewOnly) =>
		runMutationPlanning({
			kind: "introduce-parameter",
			args,
			previewOnly,
			compactWrites: true,
		}),
});

export const serializeIntroduceParameterOutcome =
	createModuleMutationSerializer(
		(result: IntroduceParameterResult, root: string) => ({
			introducedParameter: {
				...result.introducedParameter,
				file: path.relative(root, result.introducedParameter.file),
			},
			calls: result.calls.map((call) => ({
				...call,
				file: path.relative(root, call.file),
			})),
			callCount: result.callCount,
		})
	);

export async function introduceParameterCommand(
	options: IntroduceParameterOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeIntroduceParameter,
		serializeIntroduceParameterOutcome,
		{
			action: "introduce parameter",
			pastAction: "Introduced parameter",
			rollback: "Parameter introduction changes were rolled back.",
		}
	);
}
