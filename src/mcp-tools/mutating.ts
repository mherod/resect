/**
 * Mutating resect MCP tool implementations.
 *
 * Every tool here can write to the worktree, so each one goes through a
 * dirty-worktree guard before applying changes and honours the `dryRun: true`
 * default enforced by its registration. `moveTool`, `renameTool`,
 * `convertExportTool`, `moveDeclarationTool`, `aliasTool`, `moveBatchTool`, and `inlineTool` route
 * guard/journal/verify/rollback through the shared `runMutation` pipeline
 * (#221, #226, #229). Registrations live in `register-mutation.ts`; this module
 * must not import the server (#186), keeping the dependency direction one-way.
 *
 * These functions deliberately call the data-returning library functions
 * (`moveModule`, `executeRename`, `executeConvertExport`, `executeMoveDeclaration`, `normalizeImports`,
 * `runExtractCommonWithContext`, `executePreparedExtractComponent`, `inlineBarrelWithContext`). CLI wrappers
 * print to stdout and call `process.exit()` — both fatal inside a stdio MCP server.
 */

import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
	type AliasResult,
	executeWorkspaceAlias,
	normalizeImports,
	parseSpecifierRenames,
	renameImportSpecifiers,
} from "../commands/alias.ts";
import {
	executeChangeSignature,
	serializeChangeSignatureOutcome,
} from "../commands/change-signature.ts";
import { setupCommandContext } from "../commands/command-context.ts";
import {
	executeConvertExport,
	serializeConvertExportOutcome,
} from "../commands/convert-export.ts";
import {
	executeDeleteDeclaration,
	serializeDeleteDeclarationOutcome,
} from "../commands/delete-declaration.ts";
import { runExtractCommonWithContext } from "../commands/extract-common.ts";
import {
	locateExtractComponentTarget,
	previewExtractComponent,
} from "../commands/extract-component.ts";
import { prepareExtractComponent } from "../commands/extract-component-analyze.ts";
import { executePreparedExtractComponent } from "../commands/extract-component-apply.ts";
import {
	executeExtractConstant,
	serializeExtractConstantOutcome,
} from "../commands/extract-constant.ts";
import {
	executeExtractFunction,
	serializeExtractFunctionOutcome,
} from "../commands/extract-function.ts";
import {
	executeExtractInterface,
	serializeExtractInterfaceOutcome,
} from "../commands/extract-interface.ts";
import {
	executeExtractType,
	serializeExtractTypeOutcome,
} from "../commands/extract-type.ts";
import {
	inlineBarrelWithContext,
	isInlinePlanBlocked,
} from "../commands/inline.ts";
import {
	executeInlineConstant,
	serializeInlineConstantOutcome,
} from "../commands/inline-constant.ts";
import {
	executeIntroduceParameter,
	serializeIntroduceParameterOutcome,
} from "../commands/introduce-parameter.ts";
import {
	moveModuleWithRecovery,
	rollbackTransformMove,
} from "../commands/move-apply.ts";
import {
	type MoveBatchEntry,
	MoveBatchWorktreeBlockedError,
	moveBatchWithDependencies,
	serializeMoveBatchResult,
} from "../commands/move-batch.ts";
import {
	executeMoveDeclaration,
	serializeMoveDeclarationOutcome,
} from "../commands/move-declaration.ts";
import {
	executeMoveDirectory,
	type MoveDirectoryOptions,
	type MoveDirectoryResult,
	serializeMoveDirectoryOutcome,
} from "../commands/move-directory.ts";
import {
	moveVerificationDependencies,
	moveWorkspaceBoundaryError,
	setupMoveContext,
} from "../commands/move-workspace.ts";
import type {
	ExtensionPolicy,
	PreferStrategy,
} from "../commands/option-domains.ts";
import { executeRename } from "../commands/rename.ts";
import {
	checkRollbackSafeWorktree,
	type WorktreeGuardOutcome,
} from "../core/git.ts";
import {
	type MutationOutcome,
	type MutationVerifyPolicy,
	runMutation,
	translateMovedFile,
} from "../core/mutation-pipeline.ts";
import { createProjectLoader } from "../core/project.ts";
import {
	resolveFileGraphContext,
	resolveProjectContext,
} from "../core/project-context.ts";
import {
	applySpecifierChanges,
	planSpecifierEdits,
	rollbackSpecifierChanges,
} from "../core/specifier-edits.ts";
import { serializeStructuredEdits } from "../core/text-changes.ts";
import { loadTransformConfig } from "../core/transform-config.ts";
import type { InlineConflict, InlineRewrite } from "../types/inline.ts";
import type { MoveResult } from "../types/move.ts";
import type { TransformRule } from "../types/transform.ts";
import { createModuleMutationTool } from "./module-mutation.ts";
import {
	errorText,
	jsonText,
	tsconfigNotFound,
	WORKTREE_BLOCKED_MESSAGE,
} from "./shared.ts";

export async function moveBatchTool(args: {
	batch: MoveBatchEntry[];
	project?: string;
	workspace?: boolean;
	dryRun: boolean;
	force: boolean;
	journal?: boolean;
	verify: boolean;
	verbose: boolean;
	transform?: string;
	prefer?: PreferStrategy;
	extensions?: ExtensionPolicy;
}): Promise<CallToolResult> {
	try {
		const result = await moveBatchWithDependencies(
			{
				moves: args.batch,
				project: args.project,
				workspace: args.workspace,
				dryRun: args.dryRun,
				force: args.force,
				journal: args.journal ?? false,
				verify: args.verify,
				verbose: args.verbose,
				transform: args.transform,
				prefer: args.prefer,
				extensions: args.extensions,
			},
			{
				pipeline: {
					checkRollbackSafeWorktree: async (directory, guardOptions) =>
						checkRollbackSafeWorktree(directory, {
							...guardOptions,
							force: args.force,
						}),
				},
			}
		);
		return jsonText(serializeMoveBatchResult(result));
	} catch (error) {
		if (error instanceof MoveBatchWorktreeBlockedError) {
			return errorText(WORKTREE_BLOCKED_MESSAGE);
		}
		throw error;
	}
}

export async function moveTool(args: {
	source: string;
	target: string;
	project?: string;
	workspace?: boolean;
	dryRun: boolean;
	force: boolean;
	journal?: boolean;
	verify: boolean;
	verbose: boolean;
	transform?: string;
	prefer?: PreferStrategy;
	extensions?: ExtensionPolicy;
}): Promise<CallToolResult> {
	const absoluteSource = path.resolve(args.source);
	const absoluteTarget = path.resolve(args.target);
	const context = await setupMoveContext(
		absoluteSource,
		args.project,
		args.workspace
	);
	if (!context) {
		return tsconfigNotFound(absoluteSource);
	}
	const { extraProjects, project, workspace } = context;
	const boundaryError = moveWorkspaceBoundaryError(
		absoluteSource,
		absoluteTarget,
		workspace
	);
	if (boundaryError) {
		return errorText(boundaryError);
	}

	// Load the declarative transform config (epic #103, slice A) before the move
	// runs so a missing/malformed config fails fast and writes nothing.
	let transformRules: TransformRule[] = [];
	if (args.transform) {
		try {
			transformRules = await loadTransformConfig(
				project.rootDir,
				args.transform
			);
		} catch (error) {
			return errorText(error instanceof Error ? error.message : String(error));
		}
	}

	let appliedMove: MoveResult | undefined;
	const runMove = async () =>
		moveModuleWithRecovery(
			absoluteSource,
			absoluteTarget,
			project,
			args.dryRun,
			args.verbose,
			workspace,
			// MCP gates force at the worktree layer above; moveModule's conflict
			// force stays at its default (unchanged behaviour). The 8th arg threads
			// the loaded transform rules (#123), the 9th the specifier style (#173),
			// the 10th the extension policy (#175).
			false,
			transformRules,
			args.prefer,
			args.extensions,
			undefined,
			(result) => {
				appliedMove = result;
			},
			extraProjects
		);

	const outcome = await runMutation<MoveResult>(
		{
			apply: runMove,
			dryRun: args.dryRun,
			force: args.force,
			guardDir: project.rootDir,
			isApplySuccessful: (moveResult) => moveResult.success,
			journalDetails: {
				args: {
					prefer: args.prefer ?? null,
					source: path.relative(project.rootDir, absoluteSource),
					target: path.relative(project.rootDir, absoluteTarget),
					transform: args.transform ?? null,
				},
				command: "move",
				movedFiles: [{ from: absoluteSource, to: absoluteTarget }],
			},
			journalEnabled: args.journal ?? false,
			journalOnVerificationFailure: transformRules.length === 0,
			operation: "move",
			project,
			// #103 C: a transform move whose post-move verify introduced new type
			// errors is rolled back, mirroring the CLI. Plain moves keep the
			// report-only delta (leave-applied), expressed here as a no-op strategy.
			rollbackStrategy:
				transformRules.length === 0
					? null
					: async (moveResult) =>
							rollbackTransformMove(project, moveResult ?? appliedMove),
			translateBeforeFile: translateMovedFile(absoluteSource, absoluteTarget),
			verify: args.verify ? "rollback" : "none",
		},
		moveVerificationDependencies(extraProjects)
	);
	if (outcome.blocked || !outcome.result) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const { delta, journalEntry, journalError, rolledBack, success } = outcome;
	const result = outcome.result;

	const root = project.rootDir;
	return jsonText({
		dryRun: args.dryRun,
		force: args.force,
		worktreeDirty: outcome.dirty,
		success,
		rolledBack,
		worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
		movedFile: {
			from: path.relative(root, result.movedFile.from),
			to: path.relative(root, result.movedFile.to),
		},
		edits: serializeStructuredEdits(result.edits, (file) =>
			path.relative(root, file)
		),
		updatedReferenceCount: result.updatedReferences.length,
		updatedReferences: result.updatedReferences.map((r) => ({
			file: path.relative(root, r.file),
			line: r.line,
			oldSpecifier: r.oldSpecifier,
			newSpecifier: r.newSpecifier,
		})),
		dependencyChanges: (result.dependencyChanges ?? []).map((d) => ({
			packageJson: path.relative(root, d.packageJsonPath),
			name: d.name,
			version: d.version,
			field: d.field,
		})),
		restrictedViolations: (result.restrictedViolations ?? []).map((v) => ({
			name: v.name,
			destinationPackage: v.destinationPackage,
			packageJson: path.relative(root, v.packageJsonPath),
		})),
		transformRules: (result.transformRules ?? []).map((r) => ({
			from: r.from,
			to: r.to,
		})),
		transformRewrites: (result.transformRewrites ?? []).map((r) => ({
			from: r.from,
			to: r.to,
			line: r.line,
			file: path.relative(root, r.file),
		})),
		errors: result.errors.map((e) => ({
			file: path.relative(root, e.file),
			message: e.message,
			recoverable: e.recoverable,
		})),
		transformRolledBack: rolledBack,
		typecheck: delta,
		journalEntryId: journalEntry?.id,
		journalError,
	});
}

export async function renameTool(args: {
	file: string;
	oldName: string;
	newName: string;
	position?: number;
	propagate?: boolean;
	project?: string;
	workspace?: boolean;
	dryRun: boolean;
	force: boolean;
	journal?: boolean;
	verify: boolean;
	verbose: boolean;
}): Promise<CallToolResult> {
	const absolutePath = path.resolve(args.file);
	const context = await setupCommandContext({
		project: args.project,
		searchPath: path.dirname(absolutePath),
		targetFile: absolutePath,
		workspace:
			args.workspace && args.position === undefined && !args.propagate
				? "projects"
				: "none",
	});
	if (!context) {
		return tsconfigNotFound(absolutePath);
	}
	const { extraProjects, project } = context;

	const outcome = await executeRename(
		{ ...args, file: absolutePath },
		project,
		{
			extraProjects,
			guardDir: project.rootDir,
		}
	);
	if (outcome.blocked || !outcome.result) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}
	const { delta, journalEntry, rolledBack, success } = outcome;
	const result = outcome.result;

	const root = project.rootDir;
	return jsonText({
		dryRun: args.dryRun,
		force: args.force,
		worktreeDirty: outcome.dirty,
		success,
		rolledBack,
		worktreeDirtyRollbackDisabled: outcome.worktreeDirtyRollbackDisabled,
		renamedSymbol: {
			...result.renamedSymbol,
			file: path.relative(root, result.renamedSymbol.file),
		},
		edits: serializeStructuredEdits(result.edits, (file) =>
			path.relative(root, file)
		),
		updatedReferenceCount: result.updatedReferences.length,
		updatedReferences: result.updatedReferences.map((r) => ({
			file: path.relative(root, r.file),
			line: r.line,
			oldSpecifier: r.oldSpecifier,
			newSpecifier: r.newSpecifier,
		})),
		errors: result.errors.map((e) => ({
			...e,
			file: path.relative(root, e.file),
		})),
		typecheck: delta,
		journalEntryId: journalEntry?.id,
	});
}

export const convertExportTool = createModuleMutationTool(
	executeConvertExport,
	serializeConvertExportOutcome
);

export const moveDeclarationTool = createModuleMutationTool(
	executeMoveDeclaration,
	serializeMoveDeclarationOutcome
);

export async function moveDirectoryTool(args: MoveDirectoryOptions) {
	return createModuleMutationTool<
		MoveDirectoryOptions & { file: string },
		MoveDirectoryResult
	>(
		executeMoveDirectory,
		serializeMoveDirectoryOutcome
	)({ ...args, file: args.source });
}

export const deleteDeclarationTool = createModuleMutationTool(
	executeDeleteDeclaration,
	serializeDeleteDeclarationOutcome
);

export const extractFunctionTool = createModuleMutationTool(
	executeExtractFunction,
	serializeExtractFunctionOutcome
);

export const extractTypeTool = createModuleMutationTool(
	executeExtractType,
	serializeExtractTypeOutcome
);

export const extractConstantTool = createModuleMutationTool(
	executeExtractConstant,
	serializeExtractConstantOutcome
);

export const inlineConstantTool = createModuleMutationTool(
	executeInlineConstant,
	serializeInlineConstantOutcome
);

export const extractInterfaceTool = createModuleMutationTool(
	executeExtractInterface,
	serializeExtractInterfaceOutcome
);

export const changeSignatureTool = createModuleMutationTool(
	executeChangeSignature,
	serializeChangeSignatureOutcome
);

export const introduceParameterTool = createModuleMutationTool(
	executeIntroduceParameter,
	serializeIntroduceParameterOutcome
);

export async function aliasTool(args: {
	target: string;
	prefer?: "alias" | "relative" | "shortest";
	extensions?: ExtensionPolicy;
	renameSpecifiers?: string[];
	project?: string;
	workspace?: boolean;
	dryRun: boolean;
	force: boolean;
	journal?: boolean;
	verify: boolean;
}): Promise<CallToolResult> {
	const absoluteTarget = path.resolve(args.target);
	if (args.workspace) {
		if (args.renameSpecifiers?.length) {
			return errorText("--workspace is not supported with --rename-specifier");
		}
		if (!args.prefer) {
			return errorText("alias requires either prefer or renameSpecifiers");
		}
		const guard = await checkRollbackSafeWorktree(absoluteTarget, {
			dryRun: args.dryRun,
			force: args.force,
		});
		if (guard.blocked) {
			return errorText(WORKTREE_BLOCKED_MESSAGE);
		}
		const execution = await executeWorkspaceAlias(
			{ ...args, prefer: args.prefer },
			guard
		);
		return aliasToolResponse(
			args,
			execution.result,
			execution.root,
			guard,
			execution.outcome,
			execution.warnings
		);
	}
	const context = resolveProjectContext({
		project: args.project,
		searchPath: absoluteTarget,
	});
	if (!context) {
		return tsconfigNotFound(absoluteTarget);
	}
	const { project } = context;

	const guard = await checkRollbackSafeWorktree(project.rootDir, {
		dryRun: args.dryRun,
		force: args.force,
	});
	if (guard.blocked) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}

	const renames = parseSpecifierRenames(args.renameSpecifiers ?? []);
	if (renames.length === 0 && !args.prefer) {
		return errorText("alias requires either prefer or renameSpecifiers");
	}
	const result: AliasResult =
		renames.length > 0
			? renameImportSpecifiers(absoluteTarget, renames, project)
			: normalizeImports(
					absoluteTarget,
					args.prefer ?? "alias",
					project,
					args.extensions
				);
	result.edits =
		result.conflicts.length === 0
			? await planSpecifierEdits(result.changes)
			: [];

	// Rename-specifier mode rolls back on new errors; prefer/normalize mode only
	// ever reports (unchanged from the pre-pipeline behavior of each).
	const isRenameSpecifierMode = renames.length > 0;
	let verifyPolicy: MutationVerifyPolicy = "none";
	if (args.verify) {
		verifyPolicy = isRenameSpecifierMode ? "rollback" : "report";
	}
	let outcome: MutationOutcome<void> | undefined;
	if (
		!args.dryRun &&
		result.changes.length > 0 &&
		result.conflicts.length === 0
	) {
		outcome = await runMutation<void>(
			{
				apply: async () => {
					await applySpecifierChanges(result.changes);
				},
				dryRun: args.dryRun,
				force: args.force,
				guardDir: project.rootDir,
				journalDetails: {
					args: {
						prefer: args.prefer ?? null,
						renameSpecifiers: args.renameSpecifiers ?? [],
						target: path.relative(project.rootDir, absoluteTarget),
					},
					command: "alias",
				},
				journalEnabled: args.journal ?? false,
				operation: "alias",
				project,
				rollbackStrategy: isRenameSpecifierMode
					? async () =>
							rollbackSpecifierChanges(
								project.rootDir,
								result.changes.map((c) => c.file)
							)
					: null,
				verify: verifyPolicy,
			},
			{ checkRollbackSafeWorktree: async () => Promise.resolve(guard) }
		);
	}

	return aliasToolResponse(args, result, project.rootDir, guard, outcome);
}

function aliasToolResponse(
	args: Parameters<typeof aliasTool>[0],
	result: AliasResult,
	root: string,
	guard: WorktreeGuardOutcome,
	outcome?: MutationOutcome<void>,
	warnings: string[] = []
): CallToolResult {
	const delta = outcome?.delta;
	const rolledBack = outcome?.rolledBack ?? false;
	return jsonText({
		dryRun: args.dryRun,
		force: args.force,
		worktreeDirty: guard.dirty,
		success: result.conflicts.length === 0 && (outcome?.success ?? true),
		strategy: args.renameSpecifiers?.length ? "rename-specifier" : args.prefer,
		...(warnings.length ? { warnings } : {}),
		rolledBack,
		worktreeDirtyRollbackDisabled:
			delta?.worktreeDirtyRollbackDisabled ?? false,
		filesProcessed: result.filesProcessed,
		importsUpdated: result.importsUpdated,
		edits: serializeStructuredEdits(result.edits ?? [], (file) =>
			path.relative(root, file)
		),
		changes: result.changes.map((c) => ({
			file: path.relative(root, c.file),
			line: c.line,
			oldSpecifier: c.oldSpecifier,
			newSpecifier: c.newSpecifier,
			strategy: c.strategy,
		})),
		conflicts: result.conflicts.map((c) => ({
			file: path.relative(root, c.file),
			line: c.line,
			oldSpecifier: c.oldSpecifier,
			newSpecifier: c.newSpecifier,
			reason: c.reason,
		})),
		missedEquivalents: (result.missedEquivalents ?? []).map((m) => ({
			file: path.relative(root, m.file),
			line: m.line,
			specifier: m.specifier,
			from: m.from,
			to: m.to,
		})),
		typecheck: delta,
		journalEntryId: outcome?.journalEntry?.id,
	});
}

export async function extractComponentTool(
	file: string,
	selector: string,
	newFile: string,
	options: {
		project?: string;
		dryRun?: boolean;
		force?: boolean;
		journal?: boolean;
	} = {}
): Promise<CallToolResult> {
	const absolutePath = path.resolve(file);
	const input = {
		file: absolutePath,
		selector,
		newFile,
		project: options.project,
	};
	if (options.dryRun ?? true) {
		const {
			report,
			classification,
			classificationError,
			generatedModule,
			writes,
		} = previewExtractComponent(input);
		return jsonText({
			...report,
			dryRun: true,
			classification,
			classificationError,
			generatedModule,
			writes,
		});
	}

	// Validate the selector before project loading, just as preview does.
	const report = locateExtractComponentTarget(absolutePath, selector, newFile);
	const prepared = prepareExtractComponent(input);
	const result = await executePreparedExtractComponent(prepared, {
		newFile,
		dryRun: false,
		force: options.force,
		journal: options.journal,
	});
	return jsonText({
		...report,
		dryRun: false,
		classification: prepared.classification,
		classificationError: null,
		result,
	});
}

export async function extractCommonTool(args: {
	directory: string;
	project?: string;
	threshold?: number;
	group?: number;
	output?: string;
	workspace: boolean;
	dryRun: boolean;
	force: boolean;
	journal?: boolean;
	verify: boolean;
	strict?: boolean;
	nameThreshold?: number;
	sameNameOnly?: boolean;
	skipSameFile?: boolean;
	onlyRelatedTo?: string;
	minLines?: number;
	skipDirectives?: boolean;
	skipWrappers?: boolean;
}): Promise<CallToolResult> {
	const absoluteDir = path.resolve(args.directory);
	const loader = createProjectLoader();
	const context = resolveProjectContext(
		{ project: args.project, searchPath: absoluteDir },
		loader
	);
	if (!context) {
		return tsconfigNotFound(absoluteDir);
	}
	const { project } = context;
	const result = await runExtractCommonWithContext(
		{
			directory: absoluteDir,
			project: args.project,
			threshold: args.threshold,
			group: args.group,
			output: args.output,
			workspace: args.workspace,
			dryRun: args.dryRun,
			force: args.force,
			journal: args.journal,
			verify: args.verify,
			nameThreshold: args.nameThreshold,
			sameNameOnly: args.sameNameOnly,
			skipSameFile: args.skipSameFile,
			onlyRelatedTo: args.onlyRelatedTo,
			minLines: args.minLines,
			skipDirectives: args.skipDirectives,
			skipWrappers: args.skipWrappers,
		},
		{ loader, project }
	);

	const root = project.rootDir;
	const payload = {
		dryRun: args.dryRun,
		force: args.force,
		worktreeDirty: result.worktreeDirty,
		success: result.success,
		totalGroups: result.totalGroups,
		totalRemoved: result.totalRemoved,
		modifiedFiles: result.modifiedFiles.map((f) => path.relative(root, f)),
		writes: result.writes.map((write) => ({
			...write,
			file: path.relative(root, write.file),
		})),
		groups: result.groups.map((g) => ({
			canonical: {
				file: path.relative(root, g.canonical.file),
				line: g.canonical.line,
				name: g.canonical.name,
			},
			removed: g.removed.map((r) => ({
				file: path.relative(root, r.file),
				line: r.line,
				name: r.name,
			})),
			functions: g.functions.map((f) => ({
				file: path.relative(root, f.file),
				line: f.line,
				name: f.name,
			})),
		})),
		errors: result.errors,
		typecheck: result.typecheck,
		rolledBack: result.rolledBack ?? false,
		journalEntryId: result.journalEntryId,
	};

	// Mirror the CLI's `--strict` gate: surface duplicate groups as a tool error
	// so agent callers treat "duplicates found" as a failed check, not a quiet
	// success (matches extractCommonCommand's process.exit(1) semantics).
	if (args.strict && result.totalGroups > 0) {
		const response = jsonText(payload);
		response.isError = true;
		return response;
	}

	return jsonText(payload);
}

export async function inlineTool(args: {
	barrelFile: string;
	project?: string;
	dryRun: boolean;
	force: boolean;
	journal?: boolean;
	verify: boolean;
}): Promise<CallToolResult> {
	const absoluteBarrel = path.resolve(args.barrelFile);
	const context = resolveFileGraphContext({
		project: args.project,
		searchPath: absoluteBarrel,
		targetFile: absoluteBarrel,
	});
	if (!context) {
		return tsconfigNotFound(absoluteBarrel);
	}
	const { project } = context;

	const guard = await checkRollbackSafeWorktree(project.rootDir, {
		dryRun: args.dryRun,
		force: args.force,
	});
	if (guard.blocked) {
		return errorText(WORKTREE_BLOCKED_MESSAGE);
	}

	const { result, changes } = await inlineBarrelWithContext(
		absoluteBarrel,
		project,
		(await context.buildGraphs()).graphs,
		{
			dryRun: args.dryRun,
			force: args.force,
		}
	);

	const blocked = isInlinePlanBlocked(result, args.force);
	let outcome: MutationOutcome<void> | undefined;
	if (!(args.dryRun || blocked) && changes.length > 0) {
		outcome = await runMutation<void>(
			{
				apply: async () => {
					await applySpecifierChanges(changes);
				},
				dryRun: args.dryRun,
				force: args.force,
				guardDir: project.rootDir,
				journalDetails: {
					args: { barrelFile: path.relative(project.rootDir, absoluteBarrel) },
					command: "inline",
				},
				journalEnabled: args.journal ?? false,
				operation: "inline",
				project,
				rollbackStrategy: async () =>
					rollbackSpecifierChanges(
						project.rootDir,
						changes.map((c) => c.file)
					),
				verify: args.verify ? "rollback" : "none",
			},
			{ checkRollbackSafeWorktree: async () => Promise.resolve(guard) }
		);
	}

	const delta = outcome?.delta;
	const rolledBack = outcome?.rolledBack ?? false;
	const root = project.rootDir;
	const filesChanged =
		outcome && !rolledBack
			? new Set(changes.map((change) => change.file)).size
			: 0;
	const response = jsonText({
		dryRun: args.dryRun,
		force: args.force,
		worktreeDirty: guard.dirty,
		success:
			result.isPureBarrel &&
			result.conflicts.length === 0 &&
			(outcome?.success ?? true),
		isPureBarrel: result.isPureBarrel,
		canonicalSpecifier: result.canonicalSpecifier,
		rolledBack,
		worktreeDirtyRollbackDisabled:
			delta?.worktreeDirtyRollbackDisabled ?? false,
		filesChanged,
		plannedFiles: new Set(changes.map((change) => change.file)).size,
		partial: filesChanged > 0 && result.conflicts.length > 0,
		edits: serializeStructuredEdits(result.edits ?? [], (file) =>
			path.relative(root, file)
		),
		rewrites: result.rewrites.map((r: InlineRewrite) => ({
			file: path.relative(root, r.file),
			line: r.line,
			oldSpecifier: r.oldSpecifier,
			newSpecifier: r.newSpecifier,
			bindings: r.bindings,
			typeOnly: r.typeOnly,
		})),
		conflicts: result.conflicts.map((c: InlineConflict) => ({
			file: path.relative(root, c.file),
			line: c.line,
			reason: c.reason,
		})),
		typecheck: delta,
		journalEntryId: outcome?.journalEntry?.id,
	});
	if (blocked && !(args.dryRun && result.isPureBarrel)) {
		response.isError = true;
	}
	return response;
}
