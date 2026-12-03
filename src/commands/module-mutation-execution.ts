import { mkdir } from "node:fs/promises";
import path from "node:path";
import { mapConcurrent } from "../core/concurrency.ts";
import type { JournalOperationDetails } from "../core/journal.ts";
import {
	type ModuleMutationRefusal,
	validateModuleMutationInputs,
} from "../core/module-mutation-inventory.ts";
import {
	type MutationOutcome,
	type MutationPipelineDependencies,
	runMutation,
} from "../core/mutation-pipeline.ts";
import {
	createFileContentsRollbackStrategy,
	createRollbackCheckpoint,
	type RollbackCheckpoint,
	tryRestoreRollback,
} from "../core/rollback.ts";
import { getRuntime } from "../runtime/index.ts";
import type { MutatingCommandOptions, ProjectConfig } from "../types.ts";
import type {
	ModuleMutationPlan,
	ModuleMutationResult,
} from "./module-mutation-plan.ts";
import {
	createPlannedWriteReader,
	shouldUsePlanningWorker,
} from "./mutation-planning.ts";

/** Check the complete proof before any writes, then settle every started write
 * before surfacing a failure to the pipeline's recovery policy. */
export async function applyModuleMutationPlan<
	Result extends ModuleMutationResult,
>(plan: ModuleMutationPlan<Result>): Promise<void> {
	if (!(plan.inputs && plan.scope)) {
		throw new Error(
			"A complete module mutation requires its source and scope proof."
		);
	}
	const stale = await validateModuleMutationInputs(plan.inputs, plan.scope);
	if (stale) {
		plan.result.success = false;
		plan.result.errors.push(stale);
		return;
	}
	const readWrite = createPlannedWriteReader(plan.result.edits);
	const rt = getRuntime();
	await mapConcurrent(
		plan.writes,
		async (write) => {
			try {
				const content = await readWrite(write);
				if (write.expectedAbsent) {
					await mkdir(path.dirname(write.file), { recursive: true });
				}
				await rt.fs.writeFile(write.file, content);
			} catch (error) {
				throw new Error(
					`Failed writing ${write.file}: ${error instanceof Error ? error.message : String(error)}`,
					{ cause: error }
				);
			}
		},
		{ concurrency: 4 }
	);
}

export interface ModuleMutationExecutionContext {
	guardDir?: string;
	blockDirtyDryRun?: boolean;
	dependencies?: Partial<MutationPipelineDependencies>;
}

interface ModuleMutationRequest<Result extends ModuleMutationResult> {
	file: string;
	localPlan: () => Promise<ModuleMutationPlan<Result>>;
	workerPlan: (previewOnly: boolean) => Promise<ModuleMutationPlan<Result>>;
	refuse: (errors: ModuleMutationRefusal[]) => ModuleMutationPlan<Result>;
	journalArgs: JournalOperationDetails["args"];
}

/** Bind operation-specific selection to one scope, worker and execution policy. */
export function createModuleMutationExecutor<
	Options extends MutatingCommandOptions & { verify?: boolean },
	Result extends ModuleMutationResult,
>(definition: {
	operation: string;
	scopeMessage: string;
	prepare: (
		options: Options,
		project: ProjectConfig
	) => ModuleMutationRequest<Result>;
}) {
	return async (
		options: Options,
		project: ProjectConfig,
		context: ModuleMutationExecutionContext = {}
	): Promise<MutationOutcome<Result>> => {
		const request = definition.prepare(options, project);
		const dryRun = options.dryRun ?? false;
		let plan: ModuleMutationPlan<Result>;
		if (options.workspace) {
			plan = request.refuse([
				{
					file: request.file,
					code: "InvalidScope",
					message: definition.scopeMessage,
				},
			]);
		} else {
			plan = await (shouldUsePlanningWorker([project])
				? request.workerPlan(dryRun)
				: request.localPlan());
		}
		return executeModuleMutationPlan(
			plan,
			{
				project,
				guardDir: path.dirname(request.file),
				operation: definition.operation,
				dryRun,
				force: options.force,
				verify: options.verify,
				journal: options.journal,
				journalDetails: {
					command: definition.operation,
					args: request.journalArgs,
				},
			},
			context
		);
	};
}

/** Covered module edits share the same guard, verification, history and recovery policy. */
export async function executeModuleMutationPlan<
	Result extends ModuleMutationResult,
>(
	plan: ModuleMutationPlan<Result>,
	options: {
		project: ProjectConfig;
		guardDir: string;
		operation: string;
		dryRun: boolean;
		force?: boolean;
		verify?: boolean;
		journal?: boolean;
		journalDetails: JournalOperationDetails;
	},
	context: ModuleMutationExecutionContext = {}
): Promise<MutationOutcome<Result>> {
	const hasChanges = plan.result.success && plan.result.edits.length > 0;
	const recovery = createModuleMutationRecovery(plan, applyModuleMutationPlan);
	return runMutation<Result>(
		{
			project: options.project,
			guardDir: context.guardDir ?? options.guardDir,
			blockDirtyDryRun: context.blockDirtyDryRun,
			operation: options.operation,
			dryRun: options.dryRun,
			force: options.force ?? false,
			verify: (options.verify ?? true) && hasChanges ? "rollback" : "none",
			journalEnabled: (options.journal ?? false) && hasChanges,
			journalFiles: plan.writes.map((write) => write.file),
			journalDetails: options.journalDetails,
			isApplySuccessful: (result) => result.success,
			rollbackStrategy: async () => recovery.rollback(),
			apply: async () => {
				if (!options.dryRun && hasChanges) {
					await recovery.apply();
				}
				return plan.result;
			},
		},
		context.dependencies
	);
}

/** Retain recovery independently of apply's return, including thrown writes.
 * The mutation pipeline decides whether a clean/dirty worktree may restore it. */
export function createModuleMutationRecovery<
	Result extends ModuleMutationResult,
>(
	plan: ModuleMutationPlan<Result>,
	applyPlan: (plan: ModuleMutationPlan<Result>) => Promise<void>
) {
	let checkpoint: RollbackCheckpoint<unknown> | undefined;
	return {
		async apply(): Promise<void> {
			checkpoint = await createRollbackCheckpoint(
				createFileContentsRollbackStrategy(
					plan.writes.map((write) => write.file)
				)
			);
			await applyPlan(plan);
		},
		async rollback(): Promise<boolean> {
			return checkpoint ? tryRestoreRollback(checkpoint) : false;
		},
	};
}
