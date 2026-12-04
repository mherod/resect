import path from "node:path";
import {
	createDirectoryRelocationCheckpoint,
	type DirectoryRelocationCheckpoint,
} from "../core/directory-relocation.ts";
import {
	MutationExecutionError,
	type MutationOutcome,
	runMutation,
} from "../core/mutation-pipeline.ts";
import { getRuntime } from "../runtime/index.ts";
import type { MutatingCommandOptions, ProjectConfig } from "../types.ts";
import type { ModuleMutationExecutionContext } from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import {
	planMoveDirectory,
	refusedDirectoryMove,
	validateDirectoryMovePlan,
} from "./move-directory-plan.ts";
import type {
	DirectoryMovePreferences,
	MoveDirectoryResult,
} from "./move-directory-types.ts";
import {
	createPlannedWriteReader,
	runMutationPlanning,
	shouldUsePlanningWorker,
} from "./mutation-planning.ts";

export type { MoveDirectoryResult } from "./move-directory-types.ts";
export type MoveDirectoryExecutionContext = ModuleMutationExecutionContext;

export interface MoveDirectoryOptions
	extends MutatingCommandOptions,
		DirectoryMovePreferences {
	source: string;
	target: string;
	json?: boolean;
	verify?: boolean;
	/** Rejected until directory-wide transform semantics are supported. */
	transform?: string;
}

export async function executeMoveDirectory(
	options: MoveDirectoryOptions,
	project: ProjectConfig,
	context: ModuleMutationExecutionContext = {}
): Promise<MutationOutcome<MoveDirectoryResult>> {
	const source = path.resolve(options.source);
	const target = path.resolve(options.target);
	const plan =
		options.workspace || options.transform
			? refusedDirectoryMove(source, target, [
					{
						file: source,
						code: "InvalidScope",
						message:
							"Directory movement selects one package and project; workspace expansion and transforms are unsupported.",
					},
				])
			: await (shouldUsePlanningWorker([project])
					? runMutationPlanning({
							kind: "move-directory",
							args: [
								source,
								target,
								project,
								{ prefer: options.prefer, extensions: options.extensions },
							],
							previewOnly: options.dryRun ?? false,
							compactWrites: true,
						})
					: planMoveDirectory(source, target, project, options));
	const hasChanges = plan.result.success && plan.result.movedFiles.length > 0;
	const moved = new Map(
		plan.result.movedFiles.map(({ from, to }) => [from, to])
	);
	const originals = new Map(
		plan.result.movedFiles.map(({ from, to }) => [to, from])
	);
	let recovery: DirectoryRelocationCheckpoint | undefined;
	try {
		const outcome = await runMutation(
			{
				project,
				guardDir: context.guardDir ?? path.dirname(source),
				blockDirtyDryRun: context.blockDirtyDryRun,
				operation: "move-directory",
				dryRun: options.dryRun ?? false,
				force: options.force ?? false,
				verify: hasChanges && options.verify !== false ? "rollback" : "none",
				journalEnabled: (options.journal ?? false) && hasChanges,
				journalFiles: [
					...moved.keys(),
					...(plan.paths?.caseOnly ? [] : moved.values()),
					...plan.writes.map(({ file }) => originals.get(file) ?? file),
				],
				journalDetails: () => ({
					command: "move-directory",
					args: {
						source: path.relative(project.rootDir, source),
						target: path.relative(project.rootDir, target),
					},
					movedFiles: plan.result.movedFiles,
					movedDirectory: {
						from: source,
						to: target,
						directories: plan.result.directories,
						createdParents: recovery?.createdParents ?? [],
					},
				}),
				isApplySuccessful: (result: MoveDirectoryResult) => result.success,
				translateBeforeFile: (file: string) => moved.get(file) ?? file,
				rollbackStrategy: async () => {
					if (!recovery) {
						return false;
					}
					await recovery.restore();
					return (await recovery.retainedPaths()).length === 0;
				},
				apply: async () => {
					if (!options.dryRun && hasChanges) {
						try {
							await validateDirectoryMovePlan(plan);
							recovery = await createDirectoryRelocationCheckpoint(
								source,
								target,
								[
									...moved.keys(),
									...plan.writes.map(({ file }) => originals.get(file) ?? file),
								]
							);
							await validateDirectoryMovePlan(plan);
						} catch (error) {
							// No mutation has started. Preserve any intervening user edit.
							recovery = undefined;
							plan.result.success = false;
							plan.result.errors.push({
								file: source,
								code: "StaleSource",
								message: error instanceof Error ? error.message : String(error),
							});
							return plan.result;
						}
						await recovery.relocate(source, target);
						const readWrite = createPlannedWriteReader(plan.result.edits);
						for (const write of plan.writes) {
							await getRuntime().fs.writeFile(
								write.file,
								await readWrite(write)
							);
						}
					}
					return plan.result;
				},
			},
			context.dependencies
		);
		if (!outcome.success && recovery) {
			plan.result.retainedPaths = await recovery.retainedPaths();
		}
		return outcome;
	} catch (error) {
		if (!(error instanceof MutationExecutionError)) {
			throw error;
		}
		plan.result.success = false;
		plan.result.errors.push({
			file: source,
			message: error.message,
			code: "InvalidSource",
		});
		plan.result.retainedPaths = (await recovery?.retainedPaths()) ?? [];
		return {
			blocked: false,
			dirty: error.worktreeDirtyRollbackDisabled,
			dryRun: options.dryRun ?? false,
			result: plan.result,
			rolledBack: error.rolledBack,
			success: false,
			worktreeDirtyRollbackDisabled: error.worktreeDirtyRollbackDisabled,
		};
	}
}

export const serializeMoveDirectoryOutcome = createModuleMutationSerializer(
	(result: MoveDirectoryResult, root: string) => ({
		movedDirectory: {
			from: path.relative(root, result.movedDirectory.from),
			to: path.relative(root, result.movedDirectory.to),
		},
		movedFiles: result.movedFiles.map(({ from, to }) => ({
			from: path.relative(root, from),
			to: path.relative(root, to),
		})),
		...(result.retainedPaths
			? {
					retainedPaths: result.retainedPaths.map((file) =>
						path.relative(root, file)
					),
				}
			: {}),
	})
);

export async function moveDirectoryCommand(
	options: MoveDirectoryOptions
): Promise<void> {
	await runModuleMutationCommand(
		{ ...options, file: options.source },
		executeMoveDirectory,
		serializeMoveDirectoryOutcome,
		{
			action: "move directory",
			pastAction: "Moved directory",
			rollback: "Directory relocation was rolled back.",
		}
	);
}
