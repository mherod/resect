import { mapConcurrent } from "../core/concurrency.ts";
import { validateModuleMutationInputs } from "../core/module-mutation-inventory.ts";
import {
	createFileContentsRollbackStrategy,
	createRollbackCheckpoint,
	type RollbackCheckpoint,
	tryRestoreRollback,
} from "../core/rollback.ts";
import { getRuntime } from "../runtime/index.ts";
import type {
	ModuleMutationPlan,
	ModuleMutationResult,
} from "./module-mutation-plan.ts";
import { createPlannedWriteReader } from "./mutation-planning.ts";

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
				await rt.fs.writeFile(write.file, await readWrite(write));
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
