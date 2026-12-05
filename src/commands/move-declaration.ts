import path from "node:path";
import type { DeclarationCompatibilityExport } from "../core/declaration-compatibility.ts";
import type { DeclarationMoveSelection } from "../core/declaration-move-analysis.ts";
import type { DeclarationDependencyGroup } from "../core/declaration-move-group.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import {
	planMoveDeclaration,
	refusedDeclarationMove,
} from "./move-declaration-plan.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

export interface MoveDeclarationOptions extends MutatingCommandOptions {
	file: string;
	target: string;
	position: number;
	additionalPositions?: readonly number[];
	json?: boolean;
	verify?: boolean;
}

export interface MoveDeclarationResult {
	success: boolean;
	movedDeclaration: {
		source: string;
		target: string;
		position: number;
		name?: string;
		kind?: DeclarationMoveSelection["kind"];
	};
	createdDestination: boolean;
	compatibilityExports?: DeclarationCompatibilityExport[];
	dependencyGroup?: DeclarationDependencyGroup;
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export type MoveDeclarationExecutionContext = ModuleMutationExecutionContext;

export const executeMoveDeclaration = createModuleMutationExecutor<
	MoveDeclarationOptions,
	MoveDeclarationResult
>({
	operation: "move-declaration",
	scopeMessage:
		"Declaration movement selects one project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const target = path.resolve(options.target);
		const args: Parameters<typeof planMoveDeclaration> = [
			file,
			target,
			options.position,
			project,
			options.additionalPositions,
		];
		return {
			file,
			localPlan: async () => planMoveDeclaration(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "move-declaration",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) =>
				refusedDeclarationMove(file, target, options.position, errors),
			journalArgs: {
				file: path.relative(project.rootDir, file),
				target: path.relative(project.rootDir, target),
				position: options.position,
				...(options.additionalPositions
					? { additionalPositions: [...options.additionalPositions] }
					: {}),
			},
		};
	},
});

export const serializeMoveDeclarationOutcome = createModuleMutationSerializer(
	(result: MoveDeclarationResult, root: string) => ({
		movedDeclaration: {
			...result.movedDeclaration,
			source: path.relative(root, result.movedDeclaration.source),
			target: path.relative(root, result.movedDeclaration.target),
		},
	})
);

export async function moveDeclarationCommand(
	options: MoveDeclarationOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeMoveDeclaration,
		serializeMoveDeclarationOutcome,
		{
			action: "move declaration",
			pastAction: "Moved declaration",
			rollback: "Declaration movement changes were rolled back.",
		}
	);
}
