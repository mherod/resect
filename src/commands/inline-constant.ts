import path from "node:path";
import type { ConstantInliningSelection } from "../core/constant-inlining.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	planInlineConstant,
	refusedConstantInlining,
} from "./inline-constant-plan.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

export interface InlineConstantOptions extends MutatingCommandOptions {
	file: string;
	position: number;
	json?: boolean;
	verify?: boolean;
}

export interface InlineConstantResult {
	success: boolean;
	inlinedConstant: {
		file: string;
		position: number;
	} & Partial<ConstantInliningSelection>;
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export type InlineConstantExecutionContext = ModuleMutationExecutionContext;

export const executeInlineConstant = createModuleMutationExecutor<
	InlineConstantOptions,
	InlineConstantResult
>({
	operation: "inline-constant",
	scopeMessage:
		"Constant inlining selects one project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const input = { position: options.position };
		const args: Parameters<typeof planInlineConstant> = [file, input, project];
		return {
			file,
			localPlan: async () => planInlineConstant(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "inline-constant",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) => refusedConstantInlining(file, input, errors),
			journalArgs: { file: path.relative(project.rootDir, file), ...input },
		};
	},
});

export const serializeInlineConstantOutcome = createModuleMutationSerializer(
	(result: InlineConstantResult, root: string) => ({
		inlinedConstant: {
			...result.inlinedConstant,
			file: path.relative(root, result.inlinedConstant.file),
		},
	})
);

export async function inlineConstantCommand(
	options: InlineConstantOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeInlineConstant,
		serializeInlineConstantOutcome,
		{
			action: "inline constant",
			pastAction: "Inlined constant",
			rollback: "Constant inlining changes were rolled back.",
		}
	);
}
