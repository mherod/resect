import path from "node:path";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	planConvertExport,
	refusedExportConversion,
} from "./convert-export-plan.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

export interface ConvertExportOptions extends MutatingCommandOptions {
	file: string;
	oldName: string;
	newName: string;
	json?: boolean;
	verify?: boolean;
}

export interface ConvertExportResult {
	success: boolean;
	convertedExport: { file: string; oldName: string; newName: string };
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export type ConvertExportExecutionContext = ModuleMutationExecutionContext;

/** One execution path for CLI, MCP and library, with no transport policy hidden
 * in the declaration/consumer planner. Semantic refusals never honor force. */
export const executeConvertExport = createModuleMutationExecutor<
	ConvertExportOptions,
	ConvertExportResult
>({
	operation: "convert-export",
	scopeMessage:
		"Export conversion selects one project and cannot use workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const args: Parameters<typeof planConvertExport> = [
			file,
			options.oldName,
			options.newName,
			project,
		];
		return {
			file,
			localPlan: async () => planConvertExport(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "convert-export",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) =>
				refusedExportConversion(file, options.oldName, options.newName, errors),
			journalArgs: {
				file: path.relative(project.rootDir, file),
				oldName: options.oldName,
				newName: options.newName,
			},
		};
	},
});

/** Keep the two JSON transports on the same relative-path report contract. */
export const serializeConvertExportOutcome = createModuleMutationSerializer(
	(result: ConvertExportResult, root: string) => ({
		convertedExport: {
			...result.convertedExport,
			file: path.relative(root, result.convertedExport.file),
		},
	})
);

export async function convertExportCommand(
	options: ConvertExportOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeConvertExport,
		serializeConvertExportOutcome,
		{
			action: "convert export",
			pastAction: "Converted export",
			rollback: "Conversion changes were rolled back.",
		}
	);
}
