import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { logger } from "../cli-logger.ts";
import { findGitRoot } from "../core/git.ts";
import {
	MutationExecutionError,
	runMutation,
} from "../core/mutation-pipeline.ts";
import { withRefactorBatchLock } from "../core/refactor-batch-lock.ts";
import { validateRefactorCheckpointDirectory } from "../core/refactor-checkpoint-storage.ts";
import {
	finalizeRefactorRecovery,
	prepareRefactorRecovery,
	type RefactorRecoveryResult,
	recoverRefactorBatch,
	refactorCheckpointPath,
	writeRefactorFile,
} from "../core/refactor-recovery.ts";
import {
	runWithWorkspaceTypecheckGuard,
	type VerificationResult,
} from "../core/verify.ts";
import { withoutCancellation } from "../runtime/cancellation.ts";
import {
	planRefactorBuilds,
	type RefactorPackageBuild,
	runRefactorBuild,
} from "./refactor-batch-builds.ts";
import {
	type RefactorBatchManifest,
	refactorBatchManifestSchema,
} from "./refactor-batch-input.ts";
import {
	assertBatchInputs,
	planRefactorBatch,
	type RefactorBatchStepReport,
	verifyBatchOutput,
} from "./refactor-batch-plan.ts";

export interface RefactorBatchProgress {
	phase:
		| "planning"
		| "verifying"
		| "checkpoint"
		| "writing"
		| "building"
		| "recovering";
	step?: number;
	detail?: string;
}

export interface RefactorBatchReport {
	success: boolean;
	dryRun: boolean;
	steps: RefactorBatchStepReport[];
	writes: { file: string; content: string | null }[];
	verificationProjects: string[];
	builds: RefactorPackageBuild[];
	verifiedImprovements: number;
	typecheck?: VerificationResult;
	error?: string;
	checkpoint?: { id: string; path: string };
	recovery?: RefactorRecoveryResult;
	rebuiltPackages?: string[];
	rebuildAfterRecovery?: string[];
}

async function withBatchRoot<T>(
	root: string,
	work: (root: string) => Promise<T>
): Promise<T> {
	const canonical = await realpath(root);
	const key = (await findGitRoot(canonical)) ?? canonical;
	return withRefactorBatchLock(key, async () => work(canonical));
}

function countImprovements(steps: RefactorBatchStepReport[]): number {
	const distinct = new Set<string>();
	for (const { boundary } of steps) {
		if (
			boundary &&
			boundary.before > boundary.after &&
			boundary.baseline > boundary.final &&
			boundary.after === boundary.final
		) {
			const paths =
				boundary.kind === "cycle"
					? [boundary.from, boundary.to].sort()
					: [boundary.from, boundary.to];
			distinct.add(JSON.stringify([boundary.kind, ...paths]));
		}
	}
	return distinct.size;
}

type BatchPlan = Awaited<ReturnType<typeof planRefactorBatch>>;
type Progress = (status: RefactorBatchProgress) => void;
const ignoreProgress: Progress = () => undefined;

async function applyRefactorPlan(
	root: string,
	plan: BatchPlan,
	report: RefactorBatchReport,
	onProgress: Progress,
	jobId?: string
): Promise<void> {
	const [project] = plan.projects;
	if (!project || plan.writes.length === 0) {
		report.success = true;
		return;
	}
	const built: string[] = [];
	const attempted: string[] = [];
	try {
		onProgress({
			phase: "verifying",
			detail: "Checking baseline TypeScript diagnostics",
		});
		const outcome = await runMutation(
			{
				project,
				operation: "refactor-batch",
				guardDir: root,
				force: false,
				dryRun: false,
				verify: "rollback",
				journalEnabled: false,
				apply: async () => {
					await assertBatchInputs(plan.expectedInputs);
					report.checkpoint = await prepareRefactorRecovery(
						root,
						plan.writes,
						undefined,
						jobId,
						report.builds.map((build) => build.name)
					);
					onProgress({ phase: "checkpoint", detail: report.checkpoint.path });
					for (const write of plan.writes) {
						onProgress({ phase: "writing", detail: write.file });
						await writeRefactorFile(root, write, report.checkpoint.id);
					}
					for (const build of report.builds) {
						attempted.push(build.name);
						onProgress({ phase: "building", detail: build.name });
						await runRefactorBuild(build);
						built.push(build.name);
					}
					onProgress({
						phase: "verifying",
						detail: "Checking final TypeScript diagnostics",
					});
				},
				rollbackStrategy: async () => {
					if (!report.checkpoint) {
						return false;
					}
					onProgress({ phase: "recovering", detail: report.checkpoint.path });
					report.recovery = await recoverRefactorBatch(
						report.checkpoint.path,
						root
					);
					return report.recovery.pending.length === 0;
				},
			},
			{
				runWithTypecheckGuard: async (_project, apply, options) => {
					const verified = await runWithWorkspaceTypecheckGuard(
						plan.projects,
						apply,
						options
					);
					if (verified.delta.success) {
						await verifyBatchOutput(plan);
					}
					return verified;
				},
			}
		);
		report.typecheck = outcome.delta;
		report.success = outcome.success;
		if (outcome.blocked) {
			report.error =
				"Apply requires a clean worktree. Preview remains available.";
		}
	} catch (error) {
		const cause =
			error instanceof MutationExecutionError && !report.checkpoint
				? error.cause
				: error;
		report.error = cause instanceof Error ? cause.message : String(cause);
	}
	report.rebuiltPackages = built;
	if (report.success) {
		report.verifiedImprovements = countImprovements(plan.reports);
	} else if (attempted.length > 0) {
		report.rebuildAfterRecovery = attempted;
	}
	if (
		report.checkpoint &&
		(report.success || report.recovery?.pending.length === 0)
	) {
		try {
			await finalizeRefactorRecovery(report.checkpoint.path, root);
			report.checkpoint = undefined;
		} catch (error) {
			report.error ??= `Could not remove recovery checkpoint: ${String(error)}`;
		}
	}
}

export async function executeRefactorBatch(
	input: RefactorBatchManifest,
	dryRun = true,
	onProgress: Progress = ignoreProgress,
	jobId?: string
): Promise<RefactorBatchReport> {
	const report: RefactorBatchReport = {
		dryRun,
		success: false,
		steps: [],
		writes: [],
		verificationProjects: [],
		builds: [],
		verifiedImprovements: 0,
	};
	const emit: Progress = (progress) => {
		try {
			onProgress(progress);
		} catch {
			// A failed progress observer must not interrupt verification or recovery.
		}
	};
	try {
		const manifest = refactorBatchManifestSchema.parse(input);
		const run = async (root: string) => {
			const plan = await planRefactorBatch(
				root,
				manifest.steps,
				(step) => {
					emit({ phase: "planning", step });
				},
				path.resolve(manifest.root)
			);
			report.steps = plan.reports;
			report.writes = plan.writes.map(({ file, after }) => ({
				file,
				content: after,
			}));
			report.verificationProjects = plan.projects.map(
				({ tsconfigPath }) => tsconfigPath
			);
			if (manifest.rebuild && report.writes.length > 0) {
				report.builds = await planRefactorBuilds(
					root,
					report.writes.map(({ file }) => file)
				);
			}
			if (dryRun) {
				report.success = true;
			} else {
				await applyRefactorPlan(root, plan, report, emit, jobId);
			}
		};
		if (dryRun) {
			await run(await realpath(manifest.root));
		} else {
			await withBatchRoot(manifest.root, run);
		}
	} catch (error) {
		report.error = error instanceof Error ? error.message : String(error);
	}
	return report;
}

export async function recoverRefactorBatchCommand(
	root: string,
	checkpoint: string
): Promise<RefactorRecoveryResult> {
	const name = /^resect-refactor-([0-9a-f-]{36})\.json$/u.exec(
		path.basename(checkpoint)
	);
	const id = name?.[1];
	if (
		!id ||
		(await validateRefactorCheckpointDirectory(path.dirname(checkpoint))) !==
			(await validateRefactorCheckpointDirectory())
	) {
		throw new Error(
			"Recovery requires a checkpoint in Resect's recovery directory."
		);
	}
	return withBatchRoot(root, async (canonical) => {
		const report = await recoverRefactorBatch(checkpoint, canonical);
		if (report.pending.length === 0) {
			await finalizeRefactorRecovery(checkpoint, canonical);
			const job = jobs.get(id);
			if (job?.report?.checkpoint) {
				job.report.recovery = report;
				job.report.checkpoint = undefined;
			}
		}
		return report;
	});
}

const MAX_JOBS = 32;
export interface RefactorBatchJob {
	id: string;
	checkpointPath?: string;
	state: "running" | "completed" | "failed";
	progress?: RefactorBatchProgress;
	report?: RefactorBatchReport;
	error?: string;
}
const jobs = new Map<string, RefactorBatchJob>();

/** Start outside the MCP request's cancellation scope so a status poll can follow it. */
export function startRefactorBatch(
	input: RefactorBatchManifest,
	dryRun = false
): RefactorBatchJob {
	const manifest = refactorBatchManifestSchema.parse(input);
	if (jobs.size >= MAX_JOBS) {
		const replaceable = [...jobs.values()].find(
			({ state, report }) => state !== "running" && !report?.checkpoint
		);
		if (!replaceable) {
			throw new Error(
				"The refactor job table is full of active jobs or retained checkpoints."
			);
		}
		jobs.delete(replaceable.id);
	}
	const id = randomUUID();
	const job: RefactorBatchJob = {
		id,
		...(dryRun ? {} : { checkpointPath: refactorCheckpointPath(id) }),
		state: "running",
	};
	jobs.set(job.id, job);
	withoutCancellation(async () => {
		await setImmediate();
		job.report = await executeRefactorBatch(
			manifest,
			dryRun,
			(progress) => {
				job.progress = progress;
			},
			id
		);
		job.state = job.report.success ? "completed" : "failed";
	}).catch((error: unknown) => {
		job.error = error instanceof Error ? error.message : String(error);
		job.state = "failed";
	});
	return { ...job };
}

export function refactorBatchStatus(id: string): RefactorBatchJob | undefined {
	const job = jobs.get(id);
	return job && structuredClone(job);
}

export async function refactorBatchCommand(
	manifestOrAction: string,
	args: readonly string[],
	dryRun: boolean
): Promise<void> {
	try {
		if (manifestOrAction === "recover") {
			const [root, checkpoint] = args;
			if (!(root && checkpoint) || args.length !== 2 || dryRun) {
				throw new Error(
					"Usage: resect refactor-batch recover <root> <checkpoint>"
				);
			}
			const recovery = await recoverRefactorBatchCommand(root, checkpoint);
			logger.info(JSON.stringify(recovery, null, 2));
			if (recovery.pending.length > 0) {
				process.exitCode = 1;
			}
			return;
		}
		if (args.length > 0) {
			throw new Error(
				"Usage: resect refactor-batch <manifest.json> [--dry-run]"
			);
		}
		const file = path.resolve(manifestOrAction);
		const manifest = refactorBatchManifestSchema.parse(
			JSON.parse(await readFile(file, "utf8"))
		);
		const report = await executeRefactorBatch(
			{ ...manifest, root: path.resolve(manifest.root) },
			dryRun,
			(progress) => {
				if (
					progress.phase === "checkpoint" ||
					progress.phase === "recovering"
				) {
					logger.error(`Refactor ${progress.phase}: ${progress.detail}`);
				}
			}
		);
		logger.info(JSON.stringify(report, null, 2));
		if (!report.success) {
			process.exitCode = 1;
		}
	} catch (error) {
		logger.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
