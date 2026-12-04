import path from "node:path";
import type { InterfaceExtractionInput } from "../core/interface-extraction-input.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	planExtractInterface,
	refusedInterfaceExtraction,
} from "./extract-interface-plan.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

export interface ExtractInterfaceOptions
	extends MutatingCommandOptions,
		InterfaceExtractionInput {
	file: string;
	json?: boolean;
	verify?: boolean;
}

export interface ExtractInterfaceResult {
	success: boolean;
	extractedInterface: InterfaceExtractionInput & {
		file: string;
		className?: string;
		exported?: boolean;
	};
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export type ExtractInterfaceExecutionContext = ModuleMutationExecutionContext;

export const executeExtractInterface = createModuleMutationExecutor<
	ExtractInterfaceOptions,
	ExtractInterfaceResult
>({
	operation: "extract-interface",
	scopeMessage:
		"Interface extraction selects one project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const input = {
			name: options.name,
			position: options.position,
			members: options.members,
		};
		const args: Parameters<typeof planExtractInterface> = [
			file,
			input,
			project,
		];
		return {
			file,
			localPlan: async () => planExtractInterface(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "extract-interface",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) => refusedInterfaceExtraction(file, input, errors),
			journalArgs: {
				file: path.relative(project.rootDir, file),
				...input,
				members: Array.isArray(options.members)
					? Array.from<string>(options.members)
					: [],
			},
		};
	},
});

export const serializeExtractInterfaceOutcome = createModuleMutationSerializer(
	(result: ExtractInterfaceResult, root: string) => ({
		extractedInterface: {
			...result.extractedInterface,
			file: path.relative(root, result.extractedInterface.file),
		},
	})
);

export async function extractInterfaceCommand(
	options: ExtractInterfaceOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeExtractInterface,
		serializeExtractInterfaceOutcome,
		{
			action: "extract interface",
			pastAction: "Extracted interface",
			rollback: "Interface extraction changes were rolled back.",
		}
	);
}
