import path from "node:path";
import { logger, printCommandResult } from "../cli-logger.ts";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import {
	type MutationOutcome,
	type MutationPipelineDependencies,
	runMutation,
} from "../core/mutation-pipeline.ts";
import {
	type StructuredEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { printVerificationResults } from "../core/verify.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { MutatingCommandOptions, ProjectConfig } from "../types.ts";
import { setupCommandContext } from "./command-context.ts";
import {
	planConvertExport,
	refusedExportConversion,
} from "./convert-export-plan.ts";
import {
	applyModuleMutationPlan,
	createModuleMutationRecovery,
} from "./module-mutation-execution.ts";
import {
	runMutationPlanning,
	shouldUsePlanningWorker,
} from "./mutation-planning.ts";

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

export interface ConvertExportExecutionContext {
	guardDir?: string;
	blockDirtyDryRun?: boolean;
	dependencies?: Partial<MutationPipelineDependencies>;
}

/** One execution path for CLI, MCP and library, with no transport policy hidden
 * in the declaration/consumer planner. Semantic refusals never honor force. */
export async function executeConvertExport(
	options: ConvertExportOptions,
	project: ProjectConfig,
	context: ConvertExportExecutionContext = {}
): Promise<MutationOutcome<ConvertExportResult>> {
	const file = path.resolve(options.file);
	const dryRun = options.dryRun ?? false;
	const args: Parameters<typeof planConvertExport> = [
		file,
		options.oldName,
		options.newName,
		project,
	];
	const plan = options.workspace
		? refusedExportConversion(file, options.oldName, options.newName, [
				{
					file,
					code: "InvalidScope",
					message:
						"Export conversion selects one project and cannot use workspace scope.",
				},
			])
		: await (shouldUsePlanningWorker([project])
				? runMutationPlanning({
						kind: "convert-export",
						args,
						previewOnly: dryRun,
						compactWrites: true,
					})
				: planConvertExport(...args));
	const hasChanges = plan.result.success && plan.result.edits.length > 0;
	const recovery = createModuleMutationRecovery(plan, applyModuleMutationPlan);
	return runMutation<ConvertExportResult>(
		{
			project,
			guardDir: context.guardDir ?? path.dirname(file),
			blockDirtyDryRun: context.blockDirtyDryRun,
			operation: "convert-export",
			dryRun,
			force: options.force ?? false,
			verify: (options.verify ?? true) && hasChanges ? "rollback" : "none",
			journalEnabled: (options.journal ?? false) && hasChanges,
			journalFiles: plan.writes.map((write) => write.file),
			journalDetails: {
				command: "convert-export",
				args: {
					file: path.relative(project.rootDir, file),
					oldName: options.oldName,
					newName: options.newName,
				},
			},
			isApplySuccessful: (result) => result.success,
			rollbackStrategy: async () => recovery.rollback(),
			apply: async () => {
				if (!dryRun && hasChanges) {
					await recovery.apply();
				}
				return plan.result;
			},
		},
		context.dependencies
	);
}

/** Keep the two JSON transports on the same relative-path report contract. */
export function serializeConvertExportOutcome(
	result: ConvertExportResult,
	outcome: MutationOutcome<ConvertExportResult>,
	root: string
) {
	return {
		...result,
		success: outcome.success,
		dryRun: outcome.dryRun,
		worktreeDirty: outcome.dirty,
		rolledBack: outcome.rolledBack,
		worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
		convertedExport: {
			...result.convertedExport,
			file: path.relative(root, result.convertedExport.file),
		},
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

export async function convertExportCommand(
	options: ConvertExportOptions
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
	const outcome = await executeConvertExport(
		{ ...options, file },
		context.project
	);
	if (outcome.blocked || !outcome.result) {
		logger.error(
			"Working tree has uncommitted changes. Commit or stash them first, or rerun with --force."
		);
		process.exit(1);
	}
	const result = outcome.result;
	if (options.json) {
		logger.json(
			serializeConvertExportOutcome(result, outcome, context.project.rootDir)
		);
	} else {
		printCommandResult(
			{
				...result,
				success: outcome.success,
				updatedReferences: outcome.rolledBack ? [] : result.updatedReferences,
			},
			"convert export",
			"Converted export",
			options.dryRun ?? false,
			options.verbose ?? false,
			context.project.rootDir
		);
		if (outcome.delta) {
			printVerificationResults(outcome.delta);
		}
		if (outcome.rolledBack) {
			logger.warn("Conversion changes were rolled back.");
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
