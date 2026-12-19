import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { devNull } from "node:os";
import path from "node:path";
import ts from "typescript";
import { logger } from "../cli-logger.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProcessTermination } from "../runtime/types.ts";
import type { ProjectConfig } from "../types.ts";
import { mapConcurrent } from "./concurrency.ts";
import {
	TSC_CONFIG_ERROR_PATTERN,
	TSC_ERROR_PATTERN,
	TSC_GLOBAL_ERROR_PATTERN,
} from "./constants.ts";
import { diffDiagnostics } from "./diagnostics.ts";
import { createProgram } from "./project.ts";
import { createResolutionContext, normalizePath } from "./resolver.ts";
import {
	scanUnresolvableImports,
	type UnresolvableDiagnostic,
} from "./scanner.ts";

/** Marker prefix for the synthetic "tsc fatalled with no parseable diagnostic" error string. */
export const VERIFY_INCOMPLETE_PREFIX = "VERIFY_INCOMPLETE:";
const TSC_EXECUTABLE = process.platform === "win32" ? "tsc.cmd" : "tsc";

/**
 * Resolve a tsc diagnostic's (possibly project-relative) file path to an absolute
 * one, using the same cwd `runTypeCheckDetailed` invokes tsc from, so diagnostic
 * comparisons and caller-supplied `translateBeforeFile` callbacks can compare
 * against absolute paths regardless of how tsc reported the file.
 */
export function resolveDiagnosticFile(
	project: ProjectConfig,
	file: string
): string {
	const cwd = path.dirname(project.tsconfigPath);
	return path.normalize(path.resolve(cwd, file)).replace(/\\/g, "/");
}

export interface UnresolvableDiagnosticWithFile extends UnresolvableDiagnostic {
	file: string;
}

/**
 * Collect all unresolvable imports across every project file.
 * Returns structured diagnostics with file path, specifier, line, and message.
 */
export function collectUnresolvableDiagnostics(
	project: ProjectConfig
): UnresolvableDiagnosticWithFile[] {
	const program = createProgram(project);
	const diagnostics: UnresolvableDiagnosticWithFile[] = [];
	// One pass-scoped resolution cache (#247): every file's unresolvable scan
	// shares resolver probes; dropped when this collection returns.
	const resolutionContext = createResolutionContext(project);
	for (const file of project.files) {
		const sf = program.getSourceFile(file);
		if (sf) {
			for (const diag of scanUnresolvableImports(
				sf,
				project,
				resolutionContext
			)) {
				diagnostics.push({ file, ...diag });
			}
		}
	}
	return diagnostics;
}

export interface VerificationResult {
	success: boolean;
	errorsBefore: string[];
	errorsAfter: string[];
	newErrors: string[];
	fixedErrors: string[];
	/**
	 * True when either the before- or after-change tsc run could not complete
	 * a full project check (e.g. fatal TS2688 with no per-file diagnostics, or
	 * a non-zero tsc exit with no parseable output). When this is true, the
	 * before/after delta is not trustworthy and `success` will be false.
	 */
	verificationIncomplete: boolean;
	/** Whether a failed mutation was restored to its committed state. */
	rolledBack?: boolean;
	/** Whether rollback was unsafe because --force bypassed a dirty worktree. */
	worktreeDirtyRollbackDisabled?: boolean;
	/** Unresolvable imports detected after changes, with file paths and specifiers */
	unresolvableDiagnostics?: UnresolvableDiagnosticWithFile[];
	/**
	 * Set when the closing typecheck itself threw (e.g. a spawn failure), rather
	 * than completing with a nonzero exit. Implies `verificationIncomplete`.
	 * Callers that need a human-readable failure reason (tidy's rollback message)
	 * read this instead of parsing `errorsAfter`.
	 */
	verificationException?: string;
}

interface ClosingTypeCheckOutcome extends TypeCheckOutcome {
	verificationException?: string;
}

/** Convert a failed closing check into an incomplete, rollback-eligible result. */
export async function checkAfterMutation(
	project: ProjectConfig,
	before: TypeCheckOutcome,
	check: typeof runTypeCheckDetailed = runTypeCheckDetailed
): Promise<ClosingTypeCheckOutcome> {
	try {
		return await check(project);
	} catch (error) {
		return {
			errors: before.errors,
			incomplete: true,
			verificationException:
				error instanceof Error ? error.message : String(error),
		};
	}
}

/** Preserve explicit incompleteness and diagnostic path translation in every guard. */
export function compareTypeCheckOutcomes(
	project: ProjectConfig,
	before: TypeCheckOutcome,
	after: ClosingTypeCheckOutcome,
	options?: { translateBeforeFile?: (file: string) => string }
): VerificationResult {
	const { newErrors, fixedErrors } = diffDiagnostics(
		before.errors,
		after.errors,
		{
			resolveFile: (file) => resolveDiagnosticFile(project, file),
			translateBeforeFile: options?.translateBeforeFile,
		}
	);
	const verificationIncomplete = before.incomplete || after.incomplete;
	return {
		success: !verificationIncomplete && newErrors.length === 0,
		errorsBefore: before.errors,
		errorsAfter: after.errors,
		newErrors,
		fixedErrors,
		verificationIncomplete,
		...(after.verificationException === undefined
			? {}
			: {
					verificationException: after.verificationException,
				}),
	};
}

/**
 * Verify type checking before and after changes
 */
export async function verifyTypeChecking(
	project: ProjectConfig,
	beforeSnapshot: () => void,
	applyChanges: () => Promise<void> | void,
	options?: { translateBeforeFile?: (file: string) => string }
): Promise<VerificationResult> {
	// Run type check before changes
	const before = await runTypeCheckDetailed(project);

	// Take snapshot if provided
	beforeSnapshot();

	// Apply the changes
	await applyChanges();

	// Run type check after changes
	const after = await checkAfterMutation(project, before);

	// Collect unresolvable imports after changes are applied
	const unresolvableDiagnostics = collectUnresolvableDiagnostics(project);

	return {
		...compareTypeCheckOutcomes(project, before, after, options),
		unresolvableDiagnostics,
	};
}

/**
 * Run a mutating operation between before/after typechecks and return its delta.
 * `translateBeforeFile` maps a pre-existing error's file path to where it is
 * expected after the change (e.g. a moved file's old path -> new path) so
 * inherited errors on a moved file are matched instead of counted as new (#128).
 */
export async function runWithTypecheckGuard<T>(
	project: ProjectConfig,
	applyChanges: () => Promise<T>,
	options?: { translateBeforeFile?: (file: string) => string }
): Promise<{ result: T; delta: VerificationResult }> {
	const before = await runTypeCheckDetailed(project);
	const result = await applyChanges();
	const after = await checkAfterMutation(project, before);

	return {
		result,
		delta: compareTypeCheckOutcomes(project, before, after, options),
	};
}

/**
 * Multi-project sibling of `runWithTypecheckGuard`, for a mutation whose
 * writes can span several tsconfigs at once (alias `--workspace`, #226).
 * Runs before/after `tsc --noEmit` on every unique project concurrently,
 * diffs each project's diagnostics independently (so `translateBeforeFile`
 * still resolves relative to the right tsconfig), then flattens the deltas
 * into one merged result.
 */
export async function runWithWorkspaceTypecheckGuard<T>(
	projects: readonly ProjectConfig[],
	applyChanges: () => Promise<T>,
	options?: {
		translateBeforeFile?: (file: string) => string;
		/** Require every configuration to finish before invoking the writer. */
		requireCompleteBaseline?: boolean;
		check?: typeof runTypeCheckDetailed;
		onCheck?: (
			project: ProjectConfig,
			phase: "baseline" | "closing",
			result: VerificationResult
		) => void;
	}
): Promise<{ result: T; delta: VerificationResult }> {
	const uniqueProjects = [
		...new Map(
			projects.map((project) => [normalizePath(project.tsconfigPath), project])
		).values(),
	];
	const strict = options?.requireCompleteBaseline;
	const check =
		options?.check ?? (strict ? checkWithoutBuildInfo : runTypeCheckDetailed);
	if (strict && !uniqueProjects.length) {
		throw new Error("No projects selected for workspace verification");
	}
	const checks = await mapConcurrent(uniqueProjects, async (project) => {
		const beforeResult: ClosingTypeCheckOutcome = strict
			? await checkAfterMutation(
					project,
					{ errors: [], incomplete: true },
					check
				)
			: await check(project);
		return { project, beforeResult };
	});
	const failures: string[] = [];
	for (const { project, beforeResult } of checks) {
		options?.onCheck?.(
			project,
			"baseline",
			compareTypeCheckOutcomes(project, beforeResult, beforeResult)
		);
		if (strict && beforeResult.incomplete) {
			const reason =
				beforeResult.verificationException ??
				(beforeResult.errors.join("\n") || "type check did not finish");
			failures.push(`${project.tsconfigPath} — ${reason}`);
		}
	}
	if (failures.length) {
		throw new Error(
			`Workspace baseline verification incomplete\n${failures.join("\n")}`
		);
	}
	const result = await applyChanges();
	const deltas = await mapConcurrent(
		checks,
		async ({ project, beforeResult }) => {
			const after = await checkAfterMutation(project, beforeResult, check);
			const delta = compareTypeCheckOutcomes(
				project,
				beforeResult,
				after,
				options
			);
			return delta;
		}
	);
	for (const [index, delta] of deltas.entries()) {
		const project = uniqueProjects[index];
		if (project) {
			options?.onCheck?.(project, "closing", delta);
		}
	}
	const errorsBefore = deltas.flatMap((delta) => delta.errorsBefore);
	const errorsAfter = deltas.flatMap((delta) => delta.errorsAfter);
	const newErrors = deltas.flatMap((delta) => delta.newErrors);
	const fixedErrors = deltas.flatMap((delta) => delta.fixedErrors);
	const verificationIncomplete = deltas.some(
		(delta) => delta.verificationIncomplete
	);
	const verificationExceptions = deltas.flatMap((delta) =>
		delta.verificationException === undefined
			? []
			: [delta.verificationException]
	);

	return {
		result,
		delta: {
			success: !verificationIncomplete && newErrors.length === 0,
			errorsAfter,
			errorsBefore,
			fixedErrors,
			newErrors,
			verificationIncomplete,
			...(verificationExceptions.length === 0
				? {}
				: {
						verificationException: verificationExceptions.join("\n"),
					}),
		},
	};
}

/** Structured result from a tsc invocation, including incompleteness signal. */
export interface TypeCheckOutcome {
	errors: string[];
	/**
	 * True when tsc exited non-zero but produced no per-file diagnostics, or
	 * when it emitted a global or configuration diagnostic that prevents
	 * per-file checking. Callers MUST NOT trust an empty errors delta when
	 * `incomplete` is true — the verification did not run to completion.
	 */
	incomplete: boolean;
}

function findLocalTypeScriptBinary(project: ProjectConfig): string | undefined {
	const roots = [
		path.dirname(project.tsconfigPath),
		project.rootDir,
		process.cwd(),
	];
	const visited = new Set<string>();
	for (const root of roots) {
		let current = path.resolve(root);
		while (!visited.has(current)) {
			visited.add(current);
			const candidate = path.join(
				current,
				"node_modules",
				".bin",
				TSC_EXECUTABLE
			);
			if (existsSync(candidate)) {
				return candidate;
			}
			const parent = path.dirname(current);
			if (parent === current) {
				break;
			}
			current = parent;
		}
	}
	return undefined;
}

function findInstalledTypeScriptScript(): string | undefined {
	try {
		return createRequire(import.meta.url).resolve("typescript/bin/tsc");
	} catch {
		// Standalone builds may have no separate TypeScript CLI on disk.
		return undefined;
	}
}

/**
 * Parse tsc --noEmit output into structured errors. Pure function — no I/O.
 * Distinguishes:
 *   - per-file diagnostics: `path/file.ts(line,col): error TS####: message`
 *   - global diagnostics:   `error TS####: message` (no source location;
 *     emitted before per-file checks run when tsc cannot load its inputs).
 *   - configuration diagnostics: errors located in a JSON/JSONC config can
 *     stop checking before source diagnostics, including TS6 deprecations.
 * When tsc exits non-zero with neither form, returns a synthetic
 * `VERIFY_INCOMPLETE: ...` error so callers cannot mistake it for success.
 */
export function parseTsCompilerOutput(
	output: string,
	exitCode: number
): TypeCheckOutcome {
	if (exitCode === 0) {
		return { errors: [], incomplete: false };
	}

	const trimmed = output.trim();
	const lines = trimmed
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0);

	const errors: string[] = [];
	for (const line of lines) {
		if (
			line.includes(TSC_ERROR_PATTERN) ||
			TSC_GLOBAL_ERROR_PATTERN.test(line)
		) {
			errors.push(line);
		}
	}

	if (errors.length === 0) {
		const detail = trimmed ? `: ${trimmed.slice(0, 200)}` : "";
		return {
			errors: [
				`${VERIFY_INCOMPLETE_PREFIX} tsc exited with code ${exitCode} but emitted no parseable diagnostics — verification did not run${detail}`,
			],
			incomplete: true,
		};
	}

	return { errors, incomplete: isIncompleteTypeCheck(errors) };
}

/** Human-readable cause for an abnormal ProcessTermination (#245). */
function describeAbnormalTermination(
	termination: Exclude<ProcessTermination, { kind: "exit" }>
): string {
	switch (termination.kind) {
		case "spawn-error":
			return `spawn failed: ${termination.message}`;
		case "signal":
			return `killed by signal ${termination.signal}`;
		case "aborted":
			return "cancelled";
		case "timeout":
			return "timed out";
		case "output-limit":
			return `${termination.stream} exceeded the output bound`;
		default:
			return "abnormal termination";
	}
}

/**
 * Run TypeScript compiler in noEmit mode and capture structured outcome.
 * Distinguishes a clean project from an incomplete verification (fatal
 * global errors or non-zero exit with no diagnostics).
 */
export async function runTypeCheckDetailed(
	project: ProjectConfig
): Promise<TypeCheckOutcome> {
	return executeTypeCheck(project, false);
}

/** Even --noEmit can persist .tsbuildinfo in incremental and composite projects. */
async function checkWithoutBuildInfo(
	project: ProjectConfig
): Promise<TypeCheckOutcome> {
	return executeTypeCheck(project, true);
}

async function executeTypeCheck(
	project: ProjectConfig,
	discardBuildInfo: boolean
): Promise<TypeCheckOutcome> {
	const tsconfigPath = project.tsconfigPath;
	const cwd = path.dirname(tsconfigPath);
	// Missing explicitly required type packages are fatal compiler inputs. Resolve
	// them before allocating a whole project, and keep the verdict incomplete.
	// Use fresh resolution every time so installs/removals cannot reuse a verdict.
	const missingTypes = (project.compilerOptions.types ?? []).filter(
		(name) =>
			!ts.resolveTypeReferenceDirective(
				name,
				path.join(cwd, "__inferred type names__.ts"),
				{ ...project.compilerOptions, configFilePath: tsconfigPath },
				ts.sys
			).resolvedTypeReferenceDirective
	);
	if (missingTypes.length > 0) {
		return {
			errors: missingTypes.map(
				(name) =>
					`error TS2688: Cannot find type definition file for '${name}'.`
			),
			incomplete: true,
		};
	}
	const localTsc = findLocalTypeScriptBinary(project);
	const args = ["--noEmit", "-p", tsconfigPath, "--pretty", "false"];
	if (
		discardBuildInfo &&
		(project.compilerOptions.incremental || project.compilerOptions.composite)
	) {
		args.push("--tsBuildInfoFile", devNull);
	}
	const runtime = getRuntime();
	let result = await runtime.process.exec(
		[localTsc ?? TSC_EXECUTABLE, ...args],
		{ cwd }
	);
	if (!localTsc && result.termination.kind === "spawn-error") {
		// A CLI launched from an external project can use Resect's own installed dependency.
		const installedTsc = findInstalledTypeScriptScript();
		if (installedTsc) {
			result = await runtime.process.exec(
				[process.execPath, installedTsc, ...args],
				{ cwd }
			);
		}
	}

	// Abnormal or truncated termination must NEVER parse as a clean run
	// (#245): Node used to report spawn failure as exitCode null, and
	// `exitCode ?? 0` turned empty output into a passing typecheck.
	if (result.termination.kind !== "exit" || result.outputTruncated) {
		const cause =
			result.termination.kind === "exit"
				? "output truncated at the byte bound"
				: describeAbnormalTermination(result.termination);
		return {
			errors: [
				`${VERIFY_INCOMPLETE_PREFIX} tsc did not complete (${cause}) — verification did not run`,
			],
			incomplete: true,
		};
	}

	return parseTsCompilerOutput(
		result.stdout + result.stderr,
		result.termination.exitCode
	);
}

/**
 * Run TypeScript compiler in noEmit mode and capture errors.
 * Includes both per-file diagnostics AND fatal global errors (e.g. TS2688).
 * When tsc exits non-zero with no parseable diagnostics, returns a synthetic
 * `VERIFY_INCOMPLETE: ...` error string so callers cannot silently treat
 * fatal failures as a clean project. Prefer `runTypeCheckDetailed` when you
 * need the incompleteness flag separately.
 */
export async function runTypeCheck(project: ProjectConfig): Promise<string[]> {
	const { errors } = await runTypeCheckDetailed(project);
	return errors;
}

/**
 * Simple verification that just checks if tsc passes a complete project run.
 * Returns false for both genuine errors and incomplete verifications.
 */
export async function canTypeCheck(project: ProjectConfig): Promise<boolean> {
	const { errors, incomplete } = await runTypeCheckDetailed(project);
	return errors.length === 0 && !incomplete;
}

/** True for incomplete-verification markers, global errors, or configuration errors. */
export function isIncompleteTypeCheck(errors: readonly string[]): boolean {
	return errors.some(
		(err) =>
			err.startsWith(VERIFY_INCOMPLETE_PREFIX) ||
			TSC_GLOBAL_ERROR_PATTERN.test(err) ||
			TSC_CONFIG_ERROR_PATTERN.test(err)
	);
}

/**
 * Print verification results
 */
export function printVerificationResults(result: VerificationResult): void {
	if (result.verificationIncomplete) {
		logger.error(
			"\n❌ Type checking did not complete — tsc fatalled before per-file checks could run. The before/after delta is not trustworthy."
		);
		if (result.verificationException !== undefined) {
			logger.error(`   ${result.verificationException}`);
		}
		for (const error of result.errorsAfter.slice(0, 5)) {
			logger.error(`   ${error}`);
		}
	} else if (result.success) {
		logger.info("✅ Type checking passed - no new errors introduced");

		if (result.fixedErrors.length > 0) {
			logger.info(`\n🎉 Fixed ${result.fixedErrors.length} existing error(s):`);
			for (const error of result.fixedErrors.slice(0, 5)) {
				logger.info(`   ${error}`);
			}
			if (result.fixedErrors.length > 5) {
				logger.info(`   ... and ${result.fixedErrors.length - 5} more`);
			}
		}
	} else {
		logger.error(
			`\n❌ Type checking failed - ${result.newErrors.length} new error(s) introduced:`
		);
		for (const error of result.newErrors.slice(0, 10)) {
			logger.error(`   ${error}`);
		}
		if (result.newErrors.length > 10) {
			logger.error(`   ... and ${result.newErrors.length - 10} more`);
		}
	}

	logger.info(
		`\nType errors: ${result.errorsAfter.length} total (${result.errorsBefore.length} before, ${result.newErrors.length} new, ${result.fixedErrors.length} fixed)`
	);

	if (
		result.unresolvableDiagnostics &&
		result.unresolvableDiagnostics.length > 0
	) {
		logger.warn(
			`⚠️  ${result.unresolvableDiagnostics.length} unresolvable import(s) detected after changes:`
		);
		for (const diag of result.unresolvableDiagnostics.slice(0, 10)) {
			logger.warn(`   ${diag.file}:${diag.line}: "${diag.specifier}"`);
		}
		if (result.unresolvableDiagnostics.length > 10) {
			logger.warn(
				`   ... and ${result.unresolvableDiagnostics.length - 10} more`
			);
		}
	}
}
