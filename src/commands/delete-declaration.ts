import path from "node:path";
import type {
	DeclarationDeletionReference,
	DeclarationDeletionSelection,
} from "../core/declaration-deletion.ts";
import type { DeclarationEntrypointProtection } from "../core/export-liveness.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import type { StructuredEdit } from "../core/text-changes.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	planDeleteDeclaration,
	refusedDeclarationDeletion,
} from "./delete-declaration-plan.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

export interface DeleteDeclarationOptions extends MutatingCommandOptions {
	file: string;
	position: number;
	entrypointGlobs?: readonly string[];
	json?: boolean;
	verify?: boolean;
}

export interface DeleteDeclarationResult {
	success: boolean;
	selectedDeclaration: {
		file: string;
		position: number;
	} & Partial<DeclarationDeletionSelection>;
	coverage: { complete: boolean; scannedFiles: number };
	references: DeclarationDeletionReference[];
	protection: Omit<DeclarationEntrypointProtection, "proof"> & {
		checked: boolean;
		exported: boolean;
	};
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: ModuleMutationRefusal[];
}

export type DeleteDeclarationExecutionContext = ModuleMutationExecutionContext;

export const executeDeleteDeclaration = createModuleMutationExecutor<
	DeleteDeclarationOptions,
	DeleteDeclarationResult
>({
	operation: "delete-declaration",
	scopeMessage:
		"Declaration deletion requires one selected project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		const args: Parameters<typeof planDeleteDeclaration> = [
			file,
			options.position,
			project,
			options.entrypointGlobs,
		];
		return {
			file,
			localPlan: async () => planDeleteDeclaration(...args),
			workerPlan: async (previewOnly) =>
				runMutationPlanning({
					kind: "delete-declaration",
					args,
					previewOnly,
					compactWrites: true,
				}),
			refuse: (errors) =>
				refusedDeclarationDeletion(file, options.position, errors),
			journalArgs: {
				file: path.relative(project.rootDir, file),
				position: options.position,
				...(options.entrypointGlobs
					? { entrypointGlobs: [...options.entrypointGlobs] }
					: {}),
			},
		};
	},
});

export const serializeDeleteDeclarationOutcome = createModuleMutationSerializer(
	(result: DeleteDeclarationResult, root: string) => ({
		selectedDeclaration: {
			...result.selectedDeclaration,
			file: path.relative(root, result.selectedDeclaration.file),
		},
		references: result.references.map((reference) => ({
			...reference,
			file: path.relative(root, reference.file),
		})),
	})
);

export async function deleteDeclarationCommand(
	options: DeleteDeclarationOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeDeleteDeclaration,
		serializeDeleteDeclarationOutcome,
		{
			action: "delete declaration",
			pastAction: "Deleted declaration",
			rollback: "Declaration deletion was rolled back.",
		}
	);
}
