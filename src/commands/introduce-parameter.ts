import path from "node:path";
import type { MutatingCommandOptions } from "../types.ts";
import {
	type IntroduceParameterResult,
	planIntroduceParameter,
	refusedParameterIntroduction,
} from "./introduce-parameter-plan.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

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

export const executeIntroduceParameter = createModuleMutationExecutor<
	IntroduceParameterOptions,
	IntroduceParameterResult
>({
	operation: "introduce-parameter",
	scopeMessage:
		"Parameter introduction selects one project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const args: Parameters<typeof planIntroduceParameter> = [
			file,
			options.name,
			options.start,
			options.end,
			project,
		];
		return {
			file,
			localPlan: async () => planIntroduceParameter(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "introduce-parameter",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) =>
				refusedParameterIntroduction(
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
