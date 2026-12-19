import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type {
	WorkspaceCoverage,
	WorkspacePackageScan,
	WorkspaceScanEntry,
} from "../types/workspace-coverage.ts";
import type { ProjectConfig } from "../types.ts";
import { isWithinPath } from "./path-utils.ts";
import type { ProjectLoader } from "./project.ts";
import type { ProjectGraphResult } from "./project-context.ts";
import { normalizePath } from "./resolver.ts";
import { selectedConfig, type TsConfigInfo } from "./tsconfig-discovery.ts";
import type { WorkspaceInfo } from "./workspace.ts";

export function comparePaths(left: string, right: string): number {
	if (left === right) {
		return 0;
	}
	return left < right ? -1 : 1;
}

function byPath(a: WorkspaceScanEntry, b: WorkspaceScanEntry): number {
	return comparePaths(a.path, b.path);
}

export function initialCoverage(directory: string): WorkspaceCoverage {
	return {
		outcome: "failure",
		reportRoot: normalizePath(path.resolve(directory)),
		workspaceRoot: null,
		packages: [],
		configs: [],
		scannedFiles: 0,
		errors: [],
	};
}

export function reportDirectory(directory: string): string {
	const absolute = normalizePath(realpathSync(directory));
	if (!statSync(absolute).isDirectory()) {
		throw new Error(`Expected a directory: ${directory}`);
	}
	return absolute;
}

/**
 * A root tsconfig may reach into an excluded member. A manifest below a
 * selected root starts a new boundary even if no workspace glob selected it.
 * Null means an excluded nested package. Undefined preserves shared reference
 * inputs outside all selected roots as evidence without a local owner.
 */
function packageScope(packages: readonly WorkspacePackageScan[]) {
	const roots = new Set(packages.map((pkg) => pkg.path));
	const directories = new Map<string, string | null | undefined>();
	function lookup(dir: string): string | null | undefined {
		if (roots.has(dir)) {
			return dir;
		}
		if (directories.has(dir)) {
			return directories.get(dir);
		}
		const parent = path.dirname(dir);
		const inherited = parent === dir ? undefined : lookup(parent);
		const owner =
			inherited && existsSync(path.join(dir, "package.json"))
				? null
				: inherited;
		directories.set(dir, owner);
		return owner;
	}
	return lookup;
}

export function packageOwner(packages: readonly WorkspacePackageScan[]) {
	const lookup = packageScope(packages);
	return (file: string) =>
		lookup(normalizePath(path.resolve(file))) ?? undefined;
}

function packageEntry(root: string, name?: string): WorkspacePackageScan {
	return {
		path: root,
		manifest: path.join(root, "package.json"),
		name,
		status: "omitted",
		scannedFiles: 0,
		reason: "No usable TypeScript configuration",
	};
}

function fail(entry: WorkspaceScanEntry, reason: string) {
	entry.status = "failed";
	entry.reason = reason;
}

function scanned(entry: WorkspaceScanEntry) {
	if (entry.status !== "failed") {
		entry.status = "scanned";
		entry.reason = undefined;
	}
}

function selectPackages(
	coverage: WorkspaceCoverage,
	workspace: WorkspaceInfo | null,
	unavailable: string[],
	base?: string
) {
	const entries = new Map<string, WorkspacePackageScan>();
	if (base) {
		entries.set(
			base,
			packageEntry(
				base,
				base === workspace?.root ? workspace.rootPackage?.name : undefined
			)
		);
	}
	for (const pkg of workspace?.packages ?? []) {
		const root = reportDirectory(pkg.path);
		if (workspace && !isWithinPath(workspace.root, root)) {
			throw new Error(`Member outside workspace: ${pkg.path}`);
		}
		entries.set(root, packageEntry(root, pkg.name));
	}
	for (const manifest of unavailable) {
		const root = path.dirname(manifest);
		const item = packageEntry(root);
		fail(item, "Package manifest is unreadable, invalid or has no name");
		entries.set(root, item);
	}
	coverage.packages = [...entries.values()].sort(byPath);
}

/** One source selection, with a distinct record for each canonical build input. */
export interface SelectedConfig {
	receipt: WorkspaceScanEntry;
	project?: ProjectConfig;
	packages: Set<WorkspacePackageScan>;
	references: string[];
}

interface Selection {
	loader: ProjectLoader;
	workspaceRoot: string | null;
	requests: Map<string, SelectedConfig>;
	visiting: Set<string>;
}

function readConfig(
	canonical: string,
	context: Selection,
	known?: TsConfigInfo
): SelectedConfig {
	const receipt: WorkspaceScanEntry = {
		path: canonical,
		status: "omitted",
		scannedFiles: 0,
	};
	const selection: SelectedConfig = {
		receipt,
		packages: new Set(),
		references: [],
	};
	const { workspaceRoot, loader } = context;
	if (workspaceRoot && !isWithinPath(workspaceRoot, canonical)) {
		fail(receipt, "Configuration points outside the workspace");
		return selection;
	}
	try {
		const info =
			known?.path === canonical
				? known
				: selectedConfig(canonical, loader.discover(path.dirname(canonical)));
		if (!info) {
			fail(receipt, "Missing, unreadable or invalid TypeScript configuration");
			return selection;
		}
		selection.references = info.references.map((ref) =>
			ref.path.endsWith(".json") &&
			!statSync(ref.path, { throwIfNoEntry: false })?.isDirectory()
				? ref.path
				: path.join(ref.path, "tsconfig.json")
		);
		if (
			!info.references.length ||
			(!info.isSolution && info.files.length > 0)
		) {
			selection.project = loader.projectForConfig(info);
		}
	} catch (error) {
		fail(receipt, String(error));
	}
	return selection;
}

/** A shared reference contributes to every referring package but builds only one graph. */
function registerConfig(
	config: string,
	pkg: WorkspacePackageScan,
	context: Selection,
	known?: TsConfigInfo
) {
	const canonical = normalizePath(realpathOrMissing(path.resolve(config)));
	const { requests, visiting } = context;
	let selected = requests.get(canonical);
	if (!selected) {
		selected = readConfig(canonical, context, known);
		requests.set(canonical, selected);
	}
	if (visiting.has(canonical)) {
		fail(selected.receipt, "Circular project reference");
		return;
	}
	if (selected.packages.has(pkg)) {
		return;
	}
	selected.packages.add(pkg);
	visiting.add(canonical);
	for (const ref of selected.references) {
		registerConfig(ref, pkg, context);
	}
	visiting.delete(canonical);
}

function realpathOrMissing(file: string) {
	try {
		return realpathSync(file);
	} catch {
		return file;
	}
}

export function selectReportConfigs(
	coverage: WorkspaceCoverage,
	loader: ProjectLoader,
	workspace: WorkspaceInfo | null,
	unavailable: string[],
	resolved: string | null,
	explicit: boolean
): SelectedConfig[] {
	coverage.workspaceRoot = workspace?.root ?? null;
	const base = resolved ? path.dirname(resolved) : undefined;
	const boundary = workspace?.root ?? base;
	if (boundary && !isWithinPath(boundary, coverage.reportRoot)) {
		throw new Error(
			`Directory is outside the selected project or workspace: ${boundary}`
		);
	}
	const outside = workspace && base && !isWithinPath(workspace.root, base);
	if (outside && explicit) {
		throw new Error(`Project outside the selected workspace: ${base}`);
	}
	const selected = outside ? null : resolved;
	if (!workspace) {
		coverage.fallback = "no-workspace";
	} else if (!(workspace.packages.length || unavailable.length)) {
		coverage.fallback = "empty-workspace";
	}
	selectPackages(
		coverage,
		workspace,
		unavailable,
		selected ? path.dirname(selected) : undefined
	);
	const explicitInfo =
		selected && explicit
			? selectedConfig(selected, loader.discover(path.dirname(selected)))
			: undefined;
	if (explicitInfo === null) {
		throw new Error(`Could not parse selected project: ${selected}`);
	}
	const owner = packageOwner(coverage.packages);
	const requests = new Map<string, SelectedConfig>();
	const context = {
		loader,
		workspaceRoot: coverage.workspaceRoot,
		requests,
		visiting: new Set<string>(),
	};
	for (const pkg of coverage.packages) {
		if (pkg.status === "failed") {
			continue;
		}
		try {
			const discovery = loader.discover(pkg.path);
			for (const info of discovery.configs) {
				if (owner(info.path) === pkg.path) {
					registerConfig(info.path, pkg, context, info);
				}
			}
			for (const file of discovery.failedConfigs ?? []) {
				if (owner(file) === pkg.path) {
					registerConfig(file, pkg, context);
				}
			}
			if (selected && path.dirname(selected) === pkg.path) {
				registerConfig(selected, pkg, context, explicitInfo);
			}
		} catch (error) {
			fail(pkg, String(error));
		}
	}
	// Solution-only inputs delegate to their references and have no sources to verify.
	const entries = [...requests.values()]
		.filter((v) => v.project !== undefined || v.receipt.status === "failed")
		.sort((a, b) => byPath(a.receipt, b.receipt));
	coverage.configs = entries.map((v) => v.receipt);
	return entries;
}

/** Only canonical sources may contribute findings. Never widen scope through an alias. */
function collectSources(
	graph: ProjectGraphResult["graph"],
	coverage: WorkspaceCoverage,
	receipt: WorkspaceScanEntry,
	unique: Set<string>,
	scope: ReturnType<typeof packageScope>
) {
	const files = new Set<string>();
	const skipped = [...graph.skippedFiles];
	for (const file of graph.imports.keys()) {
		if (!unique.has(file)) {
			try {
				if (
					normalizePath(realpathSync(file)) !== file ||
					(coverage.workspaceRoot &&
						!isWithinPath(coverage.workspaceRoot, file))
				) {
					skipped.push(file);
					continue;
				}
			} catch {
				skipped.push(file);
				continue;
			}
			if (scope(path.dirname(file)) === null) {
				continue;
			}
			unique.add(file);
		}
		files.add(file);
	}
	receipt.scannedFiles = files.size;
	if (skipped.length) {
		fail(
			receipt,
			`Unable to scan canonical workspace sources: ${skipped.sort(comparePaths).join(", ")}`
		);
	} else {
		scanned(receipt);
	}
	return files;
}

/** Account for usable files even when a configuration had to skip some sources. */
export function finishCoverage(
	coverage: WorkspaceCoverage,
	entries: SelectedConfig[],
	graphs: ProjectGraphResult[]
) {
	const unique = new Set<string>();
	const scope = packageScope(coverage.packages);
	const membership = new Map<WorkspacePackageScan, Set<string>>();
	const byConfig = new Map(
		graphs.map(({ graph, tsconfigPath }) => [tsconfigPath, graph])
	);
	for (const { receipt, packages } of entries) {
		const graph = byConfig.get(receipt.path);
		if (graph) {
			const files = collectSources(graph, coverage, receipt, unique, scope);
			for (const pkg of packages) {
				let members = membership.get(pkg);
				if (!members) {
					members = new Set();
					membership.set(pkg, members);
				}
				for (const file of files) {
					members.add(file);
				}
				pkg.scannedFiles = members.size;
				scanned(pkg);
			}
		}
		if (receipt.status === "failed") {
			for (const pkg of packages) {
				fail(pkg, `${receipt.path}: ${receipt.reason}`);
			}
		}
	}
	coverage.scannedFiles = unique.size;
	if (
		!(
			graphs.length &&
			(unique.size ||
				coverage.configs.some((item) => item.status === "scanned"))
		)
	) {
		coverage.errors.push(
			"No usable project in the selected workspace or directory"
		);
		return unique;
	}
	coverage.outcome =
		coverage.packages.every((item) => item.status === "scanned") &&
		!coverage.configs.some((item) => item.status === "failed")
			? "success"
			: "partial";
	return unique;
}
