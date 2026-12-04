import path from "node:path";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { MutatingCommandOptions, ProjectConfig } from "../types.ts";
import { createModuleMutationExecutor } from "./module-mutation-execution.ts";
import type {
	ModuleMutationPlan,
	ModuleMutationResult,
} from "./module-mutation-plan.ts";

export interface RangeMutationOptions extends MutatingCommandOptions {
	file: string;
	name: string;
	start: number;
	end: number;
	json?: boolean;
	verify?: boolean;
}

type RangePlanArgs = [
	file: string,
	name: string,
	start: number,
	end: number,
	project: ProjectConfig,
];

/** One range selection has the same worker, refusal and journal boundary across
 * statement/type/constant extraction and parameter introduction. */
export function createRangeMutationExecutor<
	Result extends ModuleMutationResult,
	Options extends RangeMutationOptions = RangeMutationOptions,
>(definition: {
	operation: string;
	scopeMessage: string;
	plan: (...args: RangePlanArgs) => Promise<ModuleMutationPlan<Result>>;
	workerPlan: (
		args: RangePlanArgs,
		previewOnly: boolean
	) => Promise<ModuleMutationPlan<Result>>;
	refuse: (
		file: string,
		name: string,
		start: number,
		end: number,
		errors: ModuleMutationRefusal[]
	) => ModuleMutationPlan<Result>;
}) {
	return createModuleMutationExecutor<Options, Result>({
		operation: definition.operation,
		scopeMessage: definition.scopeMessage,
		prepare(options, project) {
			const file = path.resolve(options.file);
			const args: RangePlanArgs = [
				file,
				options.name,
				options.start,
				options.end,
				project,
			];
			return {
				file,
				localPlan: async () => definition.plan(...args),
				workerPlan: async (previewOnly) =>
					definition.workerPlan(args, previewOnly),
				refuse: (errors) =>
					definition.refuse(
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
}
