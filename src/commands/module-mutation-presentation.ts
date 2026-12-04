import path from "node:path";
import { logger, printCommandResult } from "../cli-logger.ts";
import type { MutationOutcome } from "../core/mutation-pipeline.ts";
import { serializeStructuredEdits } from "../core/text-changes.ts";
import { printVerificationResults } from "../core/verify.ts";
import type { MutatingCommandOptions, ProjectConfig } from "../types.ts";
import { setupCommandContext } from "./command-context.ts";
import type { ModuleMutationExecutionContext } from "./module-mutation-execution.ts";
import type { ModuleMutationResult } from "./module-mutation-plan.ts";

export interface ModuleMutationCommandOptions extends MutatingCommandOptions {
	file: string;
	json?: boolean;
}

export type ModuleMutationExecutor<
	Options,
	Result extends ModuleMutationResult,
> = (
	options: Options,
	project: ProjectConfig,
	context?: ModuleMutationExecutionContext
) => Promise<MutationOutcome<Result>>;

export type ModuleMutationSerializer<Result extends ModuleMutationResult> = (
	result: Result,
	outcome: MutationOutcome<Result>,
	root: string
) => unknown;

function serializeMutationFields<Result extends ModuleMutationResult>(
	result: Result,
	outcome: MutationOutcome<Result>,
	root: string
) {
	return {
		success: outcome.success,
		dryRun: outcome.dryRun,
		worktreeDirty: outcome.dirty,
		rolledBack: outcome.rolledBack,
		worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
		edits: serializeStructuredEdits(result.edits, (file) =>
			path.relative(root, file)
		),
		updatedReferences: result.updatedReferences.map((reference) => ({
			...reference,
			file: path.relative(root, reference.file),
		})),
		errors: result.errors.map((error) => ({
			...error,
			file: path.relative(root, error.file),
		})),
		typecheck: outcome.delta,
		journalEntryId: outcome.journalEntry?.id,
	};
}

type SerializedMutationFields = ReturnType<typeof serializeMutationFields>;

/** Retain JSON field order while replacing raw edit types in the public result. */
export function serializeModuleMutationOutcome<
	Result extends ModuleMutationResult,
>(
	result: Result,
	outcome: MutationOutcome<Result>,
	root: string
): Omit<Result, keyof SerializedMutationFields> & SerializedMutationFields {
	return { ...result, ...serializeMutationFields(result, outcome, root) };
}

/** Share outcome normalization while each operation describes its selected paths. */
export function createModuleMutationSerializer<
	Result extends ModuleMutationResult,
	Details extends object,
>(serializeDetails: (result: Result, root: string) => Details) {
	return (result: Result, outcome: MutationOutcome<Result>, root: string) => ({
		...serializeModuleMutationOutcome(result, outcome, root),
		...serializeDetails(result, root),
	});
}

/** Render a single-project module operation without duplicating execution policy. */
export async function runModuleMutationCommand<
	Options extends ModuleMutationCommandOptions,
	Result extends ModuleMutationResult,
>(
	options: Options,
	execute: ModuleMutationExecutor<Options, Result>,
	serialize: ModuleMutationSerializer<Result>,
	labels: { action: string; pastAction: string; rollback: string }
): Promise<void> {
	const file = path.resolve(options.file);
	const context = await setupCommandContext({
		project: options.project,
		searchPath: path.dirname(file),
		targetFile: file,
		workspace: "none",
	});
	if (!context) {
		logger.error("Could not find tsconfig.json");
		process.exit(1);
	}
	const outcome = await execute({ ...options, file }, context.project);
	if (outcome.blocked || !outcome.result) {
		logger.error(
			"Working tree has uncommitted changes. Commit or stash them first, or rerun with --force."
		);
		process.exit(1);
	}
	const result = outcome.result;
	if (options.json) {
		logger.json(serialize(result, outcome, context.project.rootDir));
	} else {
		printCommandResult(
			{
				...result,
				success: outcome.success,
				updatedReferences: outcome.rolledBack ? [] : result.updatedReferences,
			},
			labels.action,
			labels.pastAction,
			options.dryRun ?? false,
			options.verbose ?? false,
			context.project.rootDir
		);
		if (outcome.delta) {
			printVerificationResults(outcome.delta);
		}
		if (outcome.rolledBack) {
			logger.warn(labels.rollback);
		} else if (!outcome.success && outcome.worktreeDirtyRollbackDisabled) {
			logger.warn(
				"Changes remain applied because rollback was disabled for a forced dirty worktree."
			);
		}
		if (outcome.journalEntry) {
			logger.info(`Journaled operation ${outcome.journalEntry.id}`);
		}
	}
	if (!outcome.success) {
		process.exit(1);
	}
}
