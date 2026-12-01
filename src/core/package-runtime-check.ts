import { randomUUID } from "node:crypto";
import {
	mkdir,
	mkdtemp,
	readdir,
	realpath,
	rm,
	symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getRuntime } from "../runtime/index.ts";
import type { ProcessResult } from "../runtime/types.ts";
import { mapConcurrent } from "./concurrency.ts";
import {
	isTypeExportCondition,
	matchPackageExportSubpath,
	matchPackageExportWildcard,
	type PackageExportManifest,
	type PackageExportTarget,
} from "./package-export-targets.ts";
import { isWithinPath } from "./path-utils.ts";

const NODE_MODES = ["import", "require"] as const;
const NODE_CONDITIONS = new Set([
	"default",
	"module-sync",
	"node",
	"node-addons",
]);
const PACKAGE_NAME = /^(?:@[\w.~+-]+\/)?[\w~+][\w.~+-]*$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const URL_PATH_DELIMITERS = /[%?#*]/g;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_PROBE_OUTPUT_BYTES = 64 * 1024;
const MAX_DIAGNOSTIC_LENGTH = 2400;

// The evaluated program is fixed. The package name and subpath enter Node
// through argv. A distinct marker confirms module evaluation returned.
const PROBE_CODE = `
  import { writeSync } from "node:fs";
  import { createRequire } from "node:module";
  import { fileURLToPath } from "node:url";
  const [specifier, mode, marker] = process.argv.slice(1);
  if (process.release.name !== "node" || process.versions.bun || process.versions.deno) {
    throw new Error("The probe requires Node.js");
  }
  const require = createRequire(import.meta.url);
  let resolved = null;
  try {
    resolved = mode === "import"
      ? fileURLToPath(import.meta.resolve(specifier))
      : require.resolve(specifier);
  } catch (error) {
    if (error?.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
  }
  writeSync(1, "\\n" + marker + JSON.stringify(resolved) + "\\n");
  if (resolved !== null) {
    if (mode === "import") await import(specifier);
    else require(specifier);
    writeSync(1, "\\n" + marker + "loaded\\n");
  }
`;

export type PackageRuntimeMode = (typeof NODE_MODES)[number];

export interface PackageRuntimeCheck extends PackageExportTarget {
	mode?: PackageRuntimeMode;
	status: "passed" | "failed" | "skipped";
	resolved?: string;
	reason?: string;
}

export interface PackageRuntimeReport {
	checks: PackageRuntimeCheck[];
	issues: string[];
	/** True when the manifest cannot enumerate all applicable Node checks. */
	incomplete: boolean;
	/** All applicable Node checks passed and the report covers their surface. */
	success: boolean;
}

export interface PackageRuntimeCheckOptions {
	timeoutMs?: number;
}

interface NodeProbe {
	mode: PackageRuntimeMode;
	branches: PackageExportTarget[];
	entry: PackageExportTarget;
}

interface ProbePlan {
	probes: NodeProbe[];
	skipped: PackageRuntimeCheck[];
	issues: string[];
}

function skipTarget(
	target: PackageExportTarget,
	reason: string,
	mode?: PackageRuntimeMode
): PackageRuntimeCheck {
	return { ...target, mode, status: "skipped", reason };
}

function acceptsMode(condition: string, mode: PackageRuntimeMode): boolean {
	return condition === mode || NODE_CONDITIONS.has(condition);
}

function acceptsNode(conditions: readonly string[]): boolean {
	return NODE_MODES.some((mode) =>
		conditions.every((condition) => acceptsMode(condition, mode))
	);
}

function builtPattern(
	directory: string,
	target: string
): { pattern: string; base: string } | undefined {
	if (!(target.startsWith("./") && target.includes("*"))) {
		return;
	}
	try {
		const packageUrl = pathToFileURL(`${directory}${path.sep}`);
		const absolute = fileURLToPath(new URL(target, packageUrl));
		const pattern = path.relative(directory, absolute);
		const star = pattern.indexOf("*");
		if (star === -1 || pattern.indexOf("*", star + 1) !== -1) {
			return;
		}
		const prefix = pattern.slice(0, star);
		const base = path.resolve(
			directory,
			prefix.endsWith(path.sep) ? prefix : path.dirname(prefix)
		);
		if (isWithinPath(directory, base)) {
			return { pattern, base };
		}
	} catch {
		return;
	}
}

function missingDirectory(error: unknown): boolean {
	const code =
		error instanceof Error && "code" in error ? error.code : undefined;
	return code === "ENOENT" || code === "ENOTDIR";
}

async function discoverPatternSubpaths(
	manifest: PackageExportManifest,
	{ subpath, target }: PackageExportTarget
): Promise<string[]> {
	const built = target && builtPattern(manifest.directory, target);
	if (!built || subpath.indexOf("*") !== subpath.lastIndexOf("*")) {
		throw new Error(
			`Cannot derive concrete subpaths for ${subpath} from ${target}`
		);
	}
	const [packageDirectory, realBase] = await Promise.all([
		canonicalPath(manifest.directory),
		canonicalPath(built.base),
	]);
	if (!isWithinPath(packageDirectory, realBase)) {
		throw new Error(
			`Built wildcard target for ${subpath} points outside the package`
		);
	}
	const directories = [built.base];
	const matches: string[] = [];
	while (directories.length > 0) {
		const directory = directories.pop();
		if (!directory) {
			break;
		}
		try {
			for (const entry of await readdir(directory, { withFileTypes: true })) {
				const file = path.join(directory, entry.name);
				if (entry.isDirectory()) {
					if (entry.name !== "node_modules" && entry.name !== ".git") {
						directories.push(file);
					}
					continue;
				}
				const relativeFile = path.relative(manifest.directory, file);
				const capture = matchPackageExportWildcard(built.pattern, relativeFile);
				if (capture !== undefined) {
					const publicCapture = capture
						.split(path.sep)
						.join("/")
						.replace(URL_PATH_DELIMITERS, (char) =>
							char === "*" ? "%2A" : encodeURIComponent(char)
						);
					matches.push(subpath.replace("*", () => publicCapture));
				}
			}
		} catch (error) {
			if (!missingDirectory(error)) {
				throw error;
			}
		}
	}
	return matches;
}

interface PatternExpansion {
	entry: PackageExportTarget;
	names: string[];
	reason?: string;
}

async function enumerateRuntimeTargets(
	manifest: PackageExportManifest,
	issues: string[]
): Promise<PackageExportTarget[]> {
	const subpaths = new Set<string>();
	const patterns: PackageExportTarget[] = [];
	for (const entry of manifest.targets) {
		if (!entry.subpath.includes("*")) {
			subpaths.add(entry.subpath);
		} else if (entry.target !== null && acceptsNode(entry.conditions)) {
			patterns.push(entry);
		}
	}
	const supported = new Set<string>();
	const unsupported = new Set<string>();
	const discovered = await mapConcurrent<PackageExportTarget, PatternExpansion>(
		patterns,
		async (entry) => ({
			entry,
			names: await discoverPatternSubpaths(manifest, entry),
		}),
		{
			onError: (entry, error) => ({
				entry,
				names: [],
				reason: error instanceof Error ? error.message : String(error),
			}),
		}
	);
	for (const { entry, names, reason } of discovered) {
		if (reason) {
			unsupported.add(entry.subpath);
			issues.push(reason);
		}
		if (names.length > 0) {
			supported.add(entry.subpath);
			for (const subpath of names.sort()) {
				subpaths.add(subpath);
			}
		}
	}
	for (const { subpath } of patterns) {
		if (!(supported.has(subpath) || unsupported.has(subpath))) {
			issues.push(
				`No built files expose concrete subpaths for wildcard export ${subpath}`
			);
			unsupported.add(subpath);
		}
	}
	const concrete = [...subpaths].flatMap((subpath) =>
		matchPackageExportSubpath(manifest.targets, subpath)
	);
	return [
		...concrete,
		...manifest.targets.filter(
			({ subpath }) => subpath.includes("*") && !supported.has(subpath)
		),
	];
}

async function planRuntimeProbes(
	manifest: PackageExportManifest
): Promise<ProbePlan> {
	const entries = new Map<string, PackageExportTarget[]>();
	const skipped: PackageRuntimeCheck[] = [];
	const issues = [...manifest.issues];
	const targets = await enumerateRuntimeTargets(manifest, issues);
	for (const target of targets) {
		if (target.conditions.some(isTypeExportCondition)) {
			skipped.push(
				skipTarget(target, "Type declarations are outside Node runtime checks")
			);
			continue;
		}
		if (!acceptsNode(target.conditions)) {
			skipped.push(
				skipTarget(target, "Branch is outside the default Node conditions")
			);
			continue;
		}
		if (target.subpath.includes("*")) {
			skipped.push(
				skipTarget(
					target,
					"Wildcard branches cannot be loaded without a concrete subpath"
				)
			);
			continue;
		}
		const group = entries.get(target.subpath) ?? [];
		group.push(target);
		entries.set(target.subpath, group);
	}
	const probes: NodeProbe[] = [];
	for (const targets of entries.values()) {
		for (const mode of NODE_MODES) {
			const branches = targets.filter((target) =>
				target.conditions.every((condition) => acceptsMode(condition, mode))
			);
			const entry = branches.find(({ target }) => target !== null);
			if (entry) {
				probes.push({ mode, branches, entry });
			} else if (branches[0]) {
				skipped.push(
					skipTarget(branches[0], "The manifest blocks this Node profile", mode)
				);
			}
		}
	}
	return { probes, skipped, issues };
}

function processFailure(result: ProcessResult): string {
	switch (result.termination.kind) {
		case "exit":
			return (
				result.stderr.trim() ||
				result.stdout.trim() ||
				`Node exited with code ${result.exitCode}`
			).slice(0, MAX_DIAGNOSTIC_LENGTH);
		case "spawn-error":
			return `Could not start Node.js: ${result.termination.message}`.slice(
				0,
				MAX_DIAGNOSTIC_LENGTH
			);
		case "signal":
			return `Node was stopped by ${result.termination.signal}`;
		case "timeout":
			return "Node package load timed out";
		case "output-limit":
			return `Node reached the ${result.termination.stream} output limit while loading the package`;
		case "aborted":
			return "Node package load was cancelled";
		default:
			return "Node package load failed";
	}
}

function readProbeResolution(
	stdout: string,
	marker: string
): string | null | undefined {
	const start = stdout.indexOf(`\n${marker}`);
	if (start < 0) {
		return;
	}
	const payloadStart = start + marker.length + 1;
	const end = stdout.indexOf("\n", payloadStart);
	try {
		const resolved: unknown = JSON.parse(stdout.slice(payloadStart, end));
		return resolved === null || typeof resolved === "string"
			? resolved
			: undefined;
	} catch {
		return;
	}
}

async function canonicalPath(file: string): Promise<string> {
	try {
		return await realpath(file);
	} catch {
		return file;
	}
}

async function findLoadedBranch(
	manifest: PackageExportManifest,
	probe: NodeProbe,
	resolved: string
): Promise<PackageExportTarget | undefined> {
	if (!manifest.hasExports) {
		return probe.entry;
	}
	const packageUrl = pathToFileURL(`${manifest.directory}${path.sep}`);
	const branchPaths = await mapConcurrent(
		probe.branches,
		async ({ target }) => {
			if (!target?.startsWith("./")) {
				return null;
			}
			try {
				return await canonicalPath(fileURLToPath(new URL(target, packageUrl)));
			} catch {
				return null;
			}
		}
	);
	return probe.branches[branchPaths.indexOf(resolved)];
}

async function runNodeProbe(
	manifest: PackageExportManifest,
	consumer: string,
	name: string,
	probe: NodeProbe,
	timeoutMs: number
): Promise<PackageRuntimeCheck> {
	const { mode, entry } = probe;
	const specifier =
		entry.subpath === "." ? name : `${name}${entry.subpath.slice(1)}`;
	const marker = `RESECT_PACKAGE_LOAD_${randomUUID()}=`;
	const result = await getRuntime().process.exec(
		[
			"node",
			"--input-type=module",
			"--eval",
			PROBE_CODE,
			"--",
			specifier,
			mode,
			marker,
		],
		{
			cwd: consumer,
			stdin: "",
			timeoutMs,
			maxOutputBytes: MAX_PROBE_OUTPUT_BYTES,
		}
	);
	const resolution = readProbeResolution(result.stdout, marker);
	if (typeof resolution === "string" && path.isAbsolute(resolution)) {
		return reportResolvedProbe(manifest, probe, resolution, result, marker);
	}
	if (result.termination.kind !== "exit" || result.exitCode !== 0) {
		return { ...entry, mode, status: "failed", reason: processFailure(result) };
	}
	if (resolution === null) {
		const blocked = probe.branches.find(({ target }) => target === null);
		if (blocked) {
			return skipTarget(blocked, "The manifest blocks this Node profile", mode);
		}
		return {
			...entry,
			mode,
			status: "failed",
			reason: "The advertised export is unavailable in this Node profile",
		};
	}
	return {
		...entry,
		mode,
		status: "failed",
		reason: "Node exited before confirming the advertised module loaded",
	};
}

async function reportResolvedProbe(
	manifest: PackageExportManifest,
	probe: NodeProbe,
	resolution: string,
	result: ProcessResult,
	marker: string
): Promise<PackageRuntimeCheck> {
	const { mode, entry } = probe;
	const [packageDirectory, canonicalResolution] = await Promise.all([
		canonicalPath(manifest.directory),
		canonicalPath(resolution),
	]);
	const resolved = path.relative(packageDirectory, canonicalResolution);
	const branch = await findLoadedBranch(manifest, probe, canonicalResolution);
	const check = { ...(branch ?? entry), mode, resolved };
	if (result.termination.kind !== "exit" || result.exitCode !== 0) {
		return { ...check, status: "failed", reason: processFailure(result) };
	}
	if (DECLARATION_FILE.test(resolution)) {
		return {
			...check,
			status: "failed",
			reason: "Node resolved a declaration file as a runtime export",
		};
	}
	if (!branch) {
		return {
			...check,
			status: "failed",
			reason:
				"Node selected a file outside the advertised default Node branches",
		};
	}
	if (!result.stdout.includes(`\n${marker}loaded\n`)) {
		return {
			...check,
			status: "failed",
			reason: "Node exited before confirming the advertised module loaded",
		};
	}
	return { ...check, status: "passed" };
}

function runtimeReport(
	checks: PackageRuntimeCheck[],
	issues: string[]
): PackageRuntimeReport {
	const incomplete = issues.length > 0;
	return {
		checks,
		issues,
		incomplete,
		success: !incomplete && checks.every(({ status }) => status !== "failed"),
	};
}

/** Execute public export loads in fresh Node processes from a scratch consumer. */
export async function checkPackageRuntime(
	manifest: PackageExportManifest,
	options: PackageRuntimeCheckOptions = {}
): Promise<PackageRuntimeReport> {
	const { probes, skipped, issues } = await planRuntimeProbes(manifest);
	if (probes.length === 0) {
		return runtimeReport(skipped, issues);
	}
	const name = manifest.name;
	if (!(name && PACKAGE_NAME.test(name))) {
		return runtimeReport(skipped, [
			...issues,
			"A valid package name is required for public Node resolution",
		]);
	}
	const consumer = await mkdtemp(
		path.join(tmpdir(), "resect-package-runtime-")
	);
	try {
		const consumerLink = path.join(consumer, "node_modules", name);
		await mkdir(path.dirname(consumerLink), { recursive: true });
		await symlink(manifest.directory, consumerLink, "junction");
		const results = await mapConcurrent(probes, async (probe) =>
			runNodeProbe(
				manifest,
				consumer,
				name,
				probe,
				options.timeoutMs ?? DEFAULT_TIMEOUT_MS
			)
		);
		return runtimeReport([...results, ...skipped], issues);
	} finally {
		// `consumer` is our mkdtemp directory. Removing its junction removes only the link.
		await rm(consumer, { recursive: true, force: true });
	}
}
