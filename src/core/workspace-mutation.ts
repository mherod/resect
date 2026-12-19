import path from "node:path";
import { getRuntime } from "../runtime/index.ts";
import type { WorkspaceVerification } from "../types/workspace-coverage.ts";
import {
	assertSingleLinkSource,
	createFileSystemObserver,
	type FileSystemProof,
	inspectSourcePathAncestry,
	observeFileSystem,
	observePackageBoundary,
	validateFileSystemProof,
} from "./filesystem-proof.ts";
import { getRollbackSafety, requireCleanTrackedWorktree } from "./git.ts";
import { MutationExecutionError, runMutation } from "./mutation-pipeline.ts";
import { isWithinPath } from "./path-utils.ts";
import type { WorkspaceReportContext } from "./project-context.ts";
import { hashPlannedContent } from "./text-changes.ts";
import {
	type runTypeCheckDetailed,
	runWithWorkspaceTypecheckGuard,
} from "./verify.ts";
import { comparePaths } from "./workspace-coverage.ts";

interface WorkspaceChange {
	file: string;
	before: string;
	after: string;
}
interface WorkspaceWriter {
	check?: typeof runTypeCheckDetailed;
	write?: (file: string, content: string) => Promise<void>;
	/** Recheck the command's read dependencies before the first write. */
	validateInputs?: () => Promise<void>;
}
interface PreparedChange extends WorkspaceChange {
	proof: FileSystemProof;
}

async function prepareChanges(
	context: WorkspaceReportContext,
	changes: readonly WorkspaceChange[]
): Promise<PreparedChange[]> {
	const { coverage, ownerOf, scannedSources } = context;
	if (coverage.outcome !== "success") {
		throw new Error("Workspace fixes require complete coverage");
	}
	const seen = new Set<string>();
	const prepared: PreparedChange[] = [];
	for (const change of changes) {
		const { file, before } = change;
		const owner = ownerOf(file);
		if (
			!owner ||
			path.resolve(file) !== file ||
			!isWithinPath(coverage.reportRoot, file) ||
			!scannedSources.has(file)
		) {
			throw new Error(
				`Workspace edit is outside the reported sources: ${file}`
			);
		}
		if (seen.has(file)) {
			throw new Error(`Duplicate workspace edit: ${file}`);
		}
		seen.add(file);
		const { observe, observations } = createFileSystemObserver();
		await inspectSourcePathAncestry(
			file,
			coverage.workspaceRoot ?? owner,
			observe
		);
		await assertSingleLinkSource(file);
		const boundary = await observePackageBoundary(file, owner, observe);
		if (
			boundary.directory !== owner &&
			isWithinPath(owner, boundary.directory)
		) {
			throw new Error(`Package ownership changed for ${file}`);
		}
		const state = await observe(file, true);
		if (state.hash !== hashPlannedContent(before)) {
			throw new Error(`Stale workspace edit: ${file}`);
		}
		prepared.push({
			...change,
			proof: {
				observations: [...observations.values()],
				singleLinkFiles: [file],
			},
		});
	}
	return prepared;
}

async function validateChange(change: PreparedChange, expected: string) {
	const refusal = await validateFileSystemProof({
		...change.proof,
		observations: change.proof.observations.map((entry) =>
			entry.file === change.file
				? { ...entry, hash: hashPlannedContent(expected) }
				: entry
		),
	});
	if (refusal) {
		throw new Error(`${refusal.file} — ${refusal.message}`);
	}
}

function failureMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

/** Roll back only a proven post-image. Preserve unrelated files, the index and any intervening edits. */
async function restoreChanges(
	attempted: PreparedChange[],
	write: NonNullable<WorkspaceWriter["write"]>,
	failures: Map<string, string>
) {
	for (const edit of [...attempted].reverse()) {
		try {
			if (
				(await observeFileSystem(edit.file, true)).hash ===
				hashPlannedContent(edit.before)
			) {
				continue;
			}
			await validateChange(edit, edit.after);
			await write(edit.file, edit.before);
			await validateChange(edit, edit.before);
		} catch (error) {
			failures.set(edit.file, failureMessage(error));
		}
	}
	return attempted.length > 0 && failures.size === 0;
}

function describeFailure(check: WorkspaceVerification): string[] {
	if (check.phase !== "closing") {
		return [];
	}
	const messages = check.newErrors.map(
		(message) => `${check.config} — ${message}`
	);
	if (check.verificationIncomplete) {
		const reason =
			check.verificationException ??
			(check.errorsAfter.join("\n") || "type check did not finish");
		messages.push(
			`${check.config} — closing verification incomplete: ${reason}`
		);
	}
	return messages;
}

/** One ordered, journal-free operation across all affected packages. */
export async function applyVerifiedWorkspaceChanges(
	context: WorkspaceReportContext,
	changes: readonly WorkspaceChange[],
	dependencies: WorkspaceWriter = {}
) {
	const checks: WorkspaceVerification[] = [];
	const errors: string[] = [];
	const attempted: PreparedChange[] = [];
	const unrestored = new Map<string, string>();
	const write =
		dependencies.write ??
		(async (file: string, content: string) =>
			getRuntime().fs.writeFile(file, content));
	let success = false;
	let rolledBack = false;
	try {
		const project = context.projects[0];
		if (!project) {
			throw new Error("No project selected for workspace verification");
		}
		const root = context.workspaceRoot ?? project.rootDir;
		const edits = await prepareChanges(context, changes);
		const paths = edits.map((edit) => edit.file);
		let head: string | undefined;
		const validate = async () => {
			if ((await requireCleanTrackedWorktree(root, paths)) !== head) {
				throw new Error("Git baseline changed during workspace verification");
			}
			await dependencies.validateInputs?.();
			for (const edit of edits) {
				await validateChange(edit, edit.before);
			}
		};
		const result = await runMutation(
			{
				operation: "workspace cleanup",
				project,
				guardDir: root,
				dryRun: false,
				force: false,
				verify: "rollback",
				journalEnabled: false,
				async apply() {
					for (const edit of edits) {
						await validateChange(edit, edit.before);
						attempted.push(edit);
						await write(edit.file, edit.after);
						await validateChange(edit, edit.after);
					}
					return paths;
				},
				rollbackStrategy: async () =>
					restoreChanges(attempted, write, unrestored),
			},
			{
				async checkRollbackSafeWorktree(directory, options) {
					// A failure here halts the pipeline before verification or application.
					head = await requireCleanTrackedWorktree(directory, paths);
					return {
						blocked: false,
						dirty: false,
						...getRollbackSafety({ ...options, dirty: false }),
					};
				},
				async runWithTypecheckGuard(_project, apply) {
					const verified = await runWithWorkspaceTypecheckGuard(
						context.projects,
						async () => {
							await validate();
							return apply();
						},
						{
							check: dependencies.check,
							requireCompleteBaseline: true,
							onCheck(config, phase, delta) {
								const {
									errorsBefore,
									errorsAfter,
									newErrors,
									verificationIncomplete,
									verificationException,
								} = delta;
								checks.push({
									config: config.tsconfigPath,
									phase,
									errorsBefore,
									errorsAfter,
									newErrors,
									verificationIncomplete,
									verificationException,
								});
							},
						}
					);
					if (verified.delta.success) {
						for (const edit of edits) {
							await validateChange(edit, edit.after);
						}
					}
					return verified;
				},
			}
		);
		success = result.success;
		rolledBack = result.rolledBack;
	} catch (error) {
		if (error instanceof MutationExecutionError) {
			rolledBack = error.rolledBack;
			errors.push(failureMessage(error.cause));
		} else {
			errors.push(failureMessage(error));
		}
	}
	errors.push(...checks.flatMap(describeFailure));
	const unrestoredFiles = [...unrestored.keys()].sort(comparePaths);
	for (const file of unrestoredFiles) {
		errors.push(`Could not restore ${file} — ${unrestored.get(file)}`);
	}
	return {
		success,
		rolledBack,
		errors,
		unrestoredFiles,
		checks,
		modifiedFiles: success ? attempted.map((change) => change.file) : [],
	};
}
