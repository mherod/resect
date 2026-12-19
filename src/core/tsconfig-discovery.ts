import path from "node:path";
import ts from "typescript";
import type { ProjectConfig, ProjectReference } from "../types.ts";
import { WeightedLruCache } from "./bounded-cache.ts";
import {
	fileMtimeMs,
	mtimesUnchanged,
	samePathSet,
	snapshotMtimes,
} from "./path-utils.ts";

/** Directories to skip during tsconfig discovery */
const SKIP_DIRECTORIES = new Set([
	"node_modules",
	"dist",
	"build",
	".git",
	".claude",
	".codex",
	".next",
	".turbo",
	"coverage",
	".cache",
]);

/** TS18003 "No inputs were found": an empty project is still a valid config. */
const NO_INPUTS_FOUND = 18_003;

export interface TsConfigInfo {
	/** Absolute path to the tsconfig.json file */
	path: string;
	/** Root directory of this config */
	rootDir: string;
	/** Include patterns (raw from config) */
	include: string[];
	/** Exclude patterns (raw from config) */
	exclude: string[];
	/** Resolved file paths this config owns */
	files: string[];
	/** Project references */
	references: ProjectReference[];
	/** Path to extended config (if any) */
	extends?: string;
	/** Whether this is a solution-style config (has references, no files) */
	isSolution: boolean;
	/** Compiler options */
	compilerOptions: ts.CompilerOptions;
	/** Path aliases */
	pathAliases: Map<string, string[]>;
}

export interface ProjectDiscovery {
	/** Configs present in the scan that could not be read or parsed. */
	failedConfigs?: string[];
	/** All discovered tsconfig files */
	configs: TsConfigInfo[];
	/** Map from file path to the tsconfig that owns it */
	fileOwnership: Map<string, TsConfigInfo>;
	/** The root/solution config (if exists) */
	rootConfig?: TsConfigInfo;
}

interface DiscoveryCacheEntry {
	discovery: ProjectDiscovery;
	/** Includes config, ignore and directory membership inputs. */
	mtimes: Map<string, number>;
	/** A re-glob checks for added configs separately from the mtime snapshot. */
	tsconfigPaths: Set<string>;
	lastReglobAt: number;
}

const MAX_DISCOVERY_CACHE_RECORDS = 30_000;
const discoveryCache = new WeightedLruCache<string, DiscoveryCacheEntry>(
	MAX_DISCOVERY_CACHE_RECORDS
);

function discoveryCacheWeight({
	discovery,
	mtimes,
	tsconfigPaths,
}: DiscoveryCacheEntry): number {
	let weight =
		discovery.fileOwnership.size +
		mtimes.size +
		tsconfigPaths.size +
		(discovery.failedConfigs?.length ?? 0);
	for (const config of discovery.configs) {
		// Count overlapping config membership and allow for the scoped ownership
		// map that discoverProjectInput may create for each config.
		weight +=
			1 +
			config.files.length * 2 +
			config.include.length +
			config.exclude.length +
			config.references.length +
			config.pathAliases.size;
		for (const targets of config.pathAliases.values()) {
			weight += targets.length;
		}
	}
	return weight;
}
/**
 * Throttle window (ms) for the cache-hit re-glob that detects newly-added
 * tsconfigs. Bounds the hot-path cost: within the window a cache-hit skips the
 * directory-tree glob, so tight discoverProject loops (unused/audit across many
 * sibling configs) never pay a tree walk per call.
 */
let reglobThrottleMs = 2000;

/** Test-only: override the re-glob throttle window in milliseconds. */
export function setDiscoveryReglobThrottleMs(ms: number): void {
	reglobThrottleMs = ms;
}

/**
 * Discover all tsconfig files in a directory and build ownership maps.
 * Results are cached per resolved path for the lifetime of the process.
 */
export function discoverProject(
	projectDir: string,
	options?: { freshMembership?: boolean }
): ProjectDiscovery {
	const absoluteDir = path.resolve(projectDir);
	const cached = discoveryCache.get(absoluteDir);
	if (cached && mtimesUnchanged(cached.mtimes)) {
		// Content edits + removals are caught by mtimesUnchanged above. A
		// brand-new tsconfig needs a directory re-glob; throttle it so tight
		// discoverProject loops (unused/audit) don't pay a tree walk per call.
		const now = Date.now();
		if (
			!options?.freshMembership &&
			now - cached.lastReglobAt < reglobThrottleMs
		) {
			return cached.discovery;
		}
		cached.lastReglobAt = now;
		if (
			samePathSet(
				findAllTsConfigs(absoluteDir).tsconfigPaths,
				cached.tsconfigPaths
			)
		) {
			return cached.discovery;
		}
		// tsconfig set changed (addition) — fall through to rebuild.
	}
	const configs: TsConfigInfo[] = [];
	const failedConfigs: string[] = [];
	const fileOwnership = new Map<string, TsConfigInfo>();

	// Find all tsconfig files
	const { tsconfigPaths, ignoreFiles } = findAllTsConfigs(absoluteDir);
	// Snapshot tsconfig mtimes before parsing so an in-place edit invalidates
	// the next lookup rather than being masked by a post-parse timestamp.
	// Ignore files are watched too: changing them changes which directories the
	// walk may enter, so a stale result would silently keep scanning a path the
	// repository now ignores (or keep hiding one it no longer does).
	// The complete `extends` dependency chain is watched as well (#244):
	// effective compiler options depend on inherited configuration files that
	// the glob may not have discovered (outside the walked tree, node_modules
	// presets, or non-tsconfig-named bases), and a stale result would keep
	// serving options the inherited file no longer declares.
	const extendsChain = collectExtendsChainFiles(tsconfigPaths);
	const mtimes = snapshotMtimes([
		...tsconfigPaths,
		...ignoreFiles,
		...extendsChain,
	]);

	// Watch source-directory membership before parsing, including include roots
	// outside this checkout. Source content edits do not change ownership.
	const watchedDirectories = new Set<string>();
	// Parse each config
	for (const tsconfigPath of tsconfigPaths) {
		const info = parseTsConfig(tsconfigPath, mtimes, watchedDirectories);
		if (info) {
			configs.push(info);
		} else {
			failedConfigs.push(tsconfigPath);
		}
	}

	// Sort configs by depth (deepest first) so more specific configs win
	configs.sort((a, b) => {
		const depthA = a.path.split(path.sep).length;
		const depthB = b.path.split(path.sep).length;
		return depthB - depthA;
	});

	// Build file ownership map (most specific config wins)
	for (const config of configs) {
		for (const file of config.files) {
			if (!fileOwnership.has(file)) {
				fileOwnership.set(file, config);
			}
		}
	}

	// Find root config (solution-style or top-level)
	const rootConfig =
		configs.find((c) => c.isSolution) ??
		configs.find((c) => c.path === path.join(absoluteDir, "tsconfig.json"));

	const result: ProjectDiscovery = { configs, fileOwnership, rootConfig };
	if (failedConfigs.length > 0) {
		result.failedConfigs = failedConfigs;
	}
	const entry = {
		discovery: result,
		mtimes,
		tsconfigPaths: new Set(tsconfigPaths),
		lastReglobAt: Date.now(),
	};
	discoveryCache.set(absoluteDir, entry, discoveryCacheWeight(entry));
	return result;
}

/**
 * Find the tsconfig that owns a specific file
 */
export function findOwningConfig(
	filePath: string,
	discovery: ProjectDiscovery
): TsConfigInfo | undefined {
	const absolutePath = path.resolve(filePath);
	return discovery.fileOwnership.get(absolutePath);
}

/**
 * A `project` argument resolved to the source scope it names (#257): a
 * directory keeps multi-config discovery, while an explicit config file owns
 * only its own members, so sibling configs cannot widen the scope.
 */
export type ProjectInputDiscovery =
	| { kind: "directory"; path: string; discovery: ProjectDiscovery }
	| { kind: "config"; path: string; discovery: ProjectDiscovery }
	| { kind: "missing-config"; path: string }
	| { kind: "invalid-config"; path: string; reason: string };

/** Single-config views of cached discovery entries, released with them. */
const configScopeCache = new WeakMap<TsConfigInfo, ProjectDiscovery>();

/**
 * Resolve a directory-or-tsconfig argument. Config files reuse the cached
 * discovery of their directory (falling back to the same parser for names the
 * glob does not match) and never borrow ownership from sibling configs.
 */
export function discoverProjectInput(
	projectPath: string
): ProjectInputDiscovery {
	const absolute = path.resolve(projectPath);
	if (!ts.sys.fileExists(absolute)) {
		// Same convention as resolveTsConfig: a `.json` argument names a config.
		if (absolute.endsWith(".json") && !ts.sys.directoryExists(absolute)) {
			return { kind: "missing-config", path: absolute };
		}
		return {
			kind: "directory",
			path: absolute,
			discovery: discoverProject(absolute),
		};
	}
	const config = selectedConfig(
		absolute,
		discoverProject(path.dirname(absolute))
	);
	if (!config) {
		return {
			kind: "invalid-config",
			path: absolute,
			reason: describeConfigError(absolute),
		};
	}
	let discovery = configScopeCache.get(config);
	if (!discovery) {
		discovery = {
			configs: [config],
			fileOwnership: new Map(config.files.map((file) => [file, config])),
			rootConfig: config,
		};
		configScopeCache.set(config, discovery);
	}
	return { kind: "config", path: absolute, discovery };
}

/** Reuse a known selection or parse a nonstandard config name without widening it. */
export function selectedConfig(
	absolute: string,
	discovery: ProjectDiscovery
): TsConfigInfo | null {
	const config = discovery.configs.find(
		(candidate) => path.resolve(candidate.path) === absolute
	);
	if (config || discovery.failedConfigs?.includes(absolute)) {
		return config ?? null;
	}
	return parseTsConfig(absolute, new Map(), new Set());
}

/** First read or parse diagnostic for a config that parseTsConfig rejected. */
function describeConfigError(tsconfigPath: string): string {
	const configFile = ts.readConfigFile(tsconfigPath, (f) => ts.sys.readFile(f));
	const diagnostic =
		configFile.error ??
		ts
			.parseJsonConfigFileContent(
				configFile.config,
				ts.sys,
				path.dirname(tsconfigPath)
			)
			.errors.find((error) => error.code !== NO_INPUTS_FOUND);
	return diagnostic
		? ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
		: "unreadable configuration";
}

/**
 * True when a candidate directory is its own checkout rather than part of the
 * scanned one. A linked worktree carries a `.git` file pointing at the parent's
 * administrative directory; a nested clone carries a `.git` directory. Either
 * way its tsconfigs belong to a different project and must not be scanned. The
 * scan root is never tested, so discovering a repository root still works.
 */
function isSeparateCheckout(candidate: string): boolean {
	const gitEntry = path.join(candidate, ".git");
	return ts.sys.fileExists(gitEntry) || ts.sys.directoryExists(gitEntry);
}

/** Ignored paths reported by `git check-ignore`, resolved against `cwd`. */
function checkIgnored(cwd: string, paths: string[]): Set<string> {
	if (paths.length === 0) {
		return new Set();
	}
	try {
		const result = Bun.spawnSync({
			cmd: ["git", "check-ignore", "--stdin"],
			cwd,
			stdin: new TextEncoder().encode(`${paths.join("\n")}\n`),
			stdout: "pipe",
			stderr: "pipe",
		});
		// 0 = at least one path ignored, 1 = none ignored, >1 = real error.
		if (result.exitCode !== 0) {
			return new Set();
		}
		return new Set(
			result.stdout
				.toString()
				.split("\n")
				.filter((line) => line.length > 0)
				.map((line) => path.resolve(cwd, line))
		);
	} catch {
		return new Set();
	}
}

function isIgnoredPath(cwd: string, candidate: string): boolean {
	return checkIgnored(cwd, [candidate]).has(path.resolve(candidate));
}

/**
 * Batched ignore oracle for discovery.
 *
 * A fixed directory-name denylist cannot express repository ignore rules, so an
 * ignored nested checkout gets walked, re-analysed, and reported. Git is the
 * authority here, but one `git check-ignore` per visited directory would cost
 * more than the walk it saves — so the returned predicate takes a whole BFS
 * level at once, giving one spawn per level plus one probe per discovery.
 *
 * Outside a Git work tree (or when Git is unavailable) it reports nothing
 * ignored, leaving SKIP_DIRECTORIES as the sole boundary.
 */
function createIgnoreOracle(rootDir: string): (dirs: string[]) => Set<string> {
	const empty = () => new Set<string>();
	let insideWorkTree = false;
	try {
		const probe = Bun.spawnSync({
			cmd: ["git", "rev-parse", "--is-inside-work-tree"],
			cwd: rootDir,
			stdout: "pipe",
			stderr: "pipe",
		});
		insideWorkTree =
			probe.exitCode === 0 && probe.stdout.toString().trim() === "true";
	} catch {
		return empty;
	}
	if (!insideWorkTree) {
		return empty;
	}
	// An explicitly selected root wins over the ignore rules that cover it:
	// pointing discovery at an ignored checkout must still resolve that
	// checkout's own configs instead of pruning its every subdirectory.
	if (isIgnoredPath(rootDir, rootDir)) {
		return empty;
	}

	return (dirs: string[]): Set<string> => checkIgnored(rootDir, dirs);
}

interface TsConfigScan {
	tsconfigPaths: string[];
	/** Ignore files observed during the walk, watched for cache invalidation. */
	ignoreFiles: string[];
}

/**
 * Find all tsconfig.json files in a directory tree.
 *
 * Walks breadth-first one level at a time so the ignore oracle can filter a
 * whole level in a single batch.
 */
function findAllTsConfigs(dir: string): TsConfigScan {
	const tsconfigPaths: string[] = [];
	const ignoreFiles: string[] = [];
	const isIgnored = createIgnoreOracle(dir);
	let level = [dir];

	while (level.length > 0) {
		const candidates: string[] = [];

		for (const current of level) {
			// Check for tsconfig.json in current directory
			const tsconfigPath = path.join(current, "tsconfig.json");
			if (ts.sys.fileExists(tsconfigPath)) {
				tsconfigPaths.push(tsconfigPath);
			}

			// Also check for tsconfig.*.json variants
			const files = ts.sys.readDirectory(current, [".json"], [], [], 1);
			for (const file of files) {
				const basename = path.basename(file);
				if (
					basename.startsWith("tsconfig.") &&
					basename.endsWith(".json") &&
					basename !== "tsconfig.json"
				) {
					tsconfigPaths.push(file);
				}
			}

			// Watch this directory's ignore rules so edits invalidate the cache.
			const gitignorePath = path.join(current, ".gitignore");
			if (ts.sys.fileExists(gitignorePath)) {
				ignoreFiles.push(gitignorePath);
			}

			// Collect subdirectories (skip node_modules, dist, etc.)
			const entries = ts.sys.getDirectories(current);
			for (const entry of entries) {
				if (shouldSkipDirectory(entry)) {
					continue;
				}
				const child = path.join(current, entry);
				if (isSeparateCheckout(child)) {
					continue;
				}
				candidates.push(child);
			}
		}

		const ignored = isIgnored(candidates);
		level = candidates.filter((candidate) => !ignored.has(candidate));
	}

	return { tsconfigPaths, ignoreFiles };
}

function shouldSkipDirectory(name: string): boolean {
	return SKIP_DIRECTORIES.has(name);
}

/**
 * Resolve one raw `extends` value from a tsconfig to an existing file path.
 * Handles relative/absolute specifiers with TypeScript's implicit `.json`
 * suffix, and bare package specifiers (e.g. "@tsconfig/node20/tsconfig.json")
 * through node_modules-style resolution from the extending config. Returns
 * null when the target cannot be found; a broken extends already fails the
 * parse, so there is nothing to watch.
 */
function resolveExtendsTarget(
	specifier: string,
	fromDir: string
): string | null {
	if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
		const resolved = path.resolve(fromDir, specifier);
		for (const candidate of [resolved, `${resolved}.json`]) {
			if (ts.sys.fileExists(candidate)) {
				return candidate;
			}
		}
		return null;
	}
	const result = ts.resolveModuleName(
		specifier,
		path.join(fromDir, "tsconfig.json"),
		{
			moduleResolution: ts.ModuleResolutionKind.NodeNext,
			resolveJsonModule: true,
		},
		ts.sys
	);
	return result.resolvedModule?.resolvedFileName ?? null;
}

/**
 * Collect every configuration file reachable through `extends` from the given
 * tsconfigs (#244). Effective compiler options inherit from these files, so
 * discovery freshness must include them even when they live outside the
 * globbed tree. Cycle-guarded; already-globbed configs are excluded from the
 * result since the caller snapshots them anyway.
 */
function collectExtendsChainFiles(tsconfigPaths: string[]): string[] {
	const globbed = new Set(tsconfigPaths);
	const visited = new Set<string>();
	const chain = new Set<string>();
	const queue = [...tsconfigPaths];

	while (queue.length > 0) {
		const configPath = queue.pop();
		if (!configPath || visited.has(configPath)) {
			continue;
		}
		visited.add(configPath);
		const configFile = ts.readConfigFile(configPath, (f) => ts.sys.readFile(f));
		if (configFile.error) {
			continue;
		}
		const rawExtends: unknown = configFile.config.extends;
		let specifiers: string[] = [];
		if (typeof rawExtends === "string") {
			specifiers = [rawExtends];
		} else if (Array.isArray(rawExtends)) {
			specifiers = rawExtends.filter((s): s is string => typeof s === "string");
		}
		for (const specifier of specifiers) {
			const target = resolveExtendsTarget(specifier, path.dirname(configPath));
			if (!target || visited.has(target)) {
				continue;
			}
			if (!globbed.has(target)) {
				chain.add(target);
			}
			queue.push(target);
		}
	}

	return [...chain];
}

/**
 * Parse a tsconfig file into TsConfigInfo
 */
function parseTsConfig(
	tsconfigPath: string,
	mtimes: Map<string, number>,
	watchedDirectories: Set<string>
): TsConfigInfo | null {
	const configFile = ts.readConfigFile(tsconfigPath, (f) => ts.sys.readFile(f));
	if (configFile.error) {
		return null;
	}

	const rootDir = path.dirname(tsconfigPath);

	const parsed = ts.parseJsonConfigFileContent(
		configFile.config,
		{
			...ts.sys,
			readDirectory(root, extensions, excludes, includes, depth) {
				for (const include of includes) {
					const wildcard = include.search(/[*?]/);
					const prefix = wildcard < 0 ? include : include.slice(0, wildcard);
					const directory =
						wildcard < 0 && !path.extname(prefix)
							? path.resolve(root, prefix)
							: path.dirname(
									path.resolve(
										root,
										wildcard < 0 ? prefix : `${prefix}placeholder`
									)
								);
					const explicitSpecialDirectory = include
						.split(/[\\/]/)
						.some(
							(segment) =>
								segment === "node_modules" ||
								(segment.startsWith(".") && segment !== "." && segment !== "..")
						);
					watchSourceDirectories(
						directory,
						mtimes,
						watchedDirectories,
						explicitSpecialDirectory
					);
				}
				return ts.sys.readDirectory(
					root,
					extensions,
					excludes,
					includes,
					depth
				);
			},
		},
		rootDir
	);

	// Ignore "No inputs were found" errors
	const realErrors = parsed.errors.filter((e) => e.code !== NO_INPUTS_FOUND);
	if (realErrors.length > 0) {
		return null;
	}

	const include: string[] = configFile.config.include ?? [];
	const exclude: string[] = configFile.config.exclude ?? [];

	const references: ProjectReference[] = (
		configFile.config.references ?? []
	).map((ref: { path: string; prepend?: boolean; circular?: boolean }) => ({
		path: path.resolve(rootDir, ref.path),
		prepend: ref.prepend,
		circular: ref.circular,
	}));

	const extendsPath =
		typeof configFile.config.extends === "string"
			? path.resolve(rootDir, configFile.config.extends)
			: undefined;

	// A solution config typically has references but no include/files of its own
	const isSolution =
		references.length > 0 && include.length === 0 && !configFile.config.files;

	const pathAliases = new Map<string, string[]>();
	if (parsed.options.paths) {
		for (const [alias, paths] of Object.entries(parsed.options.paths)) {
			pathAliases.set(alias, paths);
		}
	}

	return {
		path: tsconfigPath,
		rootDir,
		include,
		exclude,
		files: parsed.fileNames,
		references,
		extends: extendsPath,
		isSolution,
		compilerOptions: parsed.options,
		pathAliases,
	};
}

/** Watch directory entries, not source contents, so additions invalidate ownership. */
function watchSourceDirectories(
	directory: string,
	mtimes: Map<string, number>,
	visited: Set<string>,
	includeSpecialDirectories: boolean
): void {
	if (!ts.sys.directoryExists(directory)) {
		let existing = path.dirname(directory);
		while (
			!ts.sys.directoryExists(existing) &&
			path.dirname(existing) !== existing
		) {
			existing = path.dirname(existing);
		}
		if (!mtimes.has(existing)) {
			mtimes.set(existing, fileMtimeMs(existing));
		}
		return;
	}
	if (!mtimes.has(directory)) {
		mtimes.set(directory, fileMtimeMs(directory));
	}
	const real = ts.sys.realpath?.(directory) ?? directory;
	const visitKey = `${real}:${includeSpecialDirectories}`;
	if (visited.has(visitKey)) {
		return;
	}
	visited.add(visitKey);
	for (const child of ts.sys.getDirectories(directory)) {
		// Explicit include roots inside node_modules are still watched; broad
		// TypeScript wildcards exclude dependency and hidden directories.
		if (
			!includeSpecialDirectories &&
			(child === "node_modules" || child.startsWith("."))
		) {
			continue;
		}
		watchSourceDirectories(
			path.join(directory, child),
			mtimes,
			visited,
			includeSpecialDirectories
		);
	}
}

/**
 * Convert TsConfigInfo to ProjectConfig for use with existing APIs
 */
export function toProjectConfig(info: TsConfigInfo): ProjectConfig {
	return {
		rootDir: info.rootDir,
		tsconfigPath: info.path,
		compilerOptions: info.compilerOptions,
		pathAliases: info.pathAliases,
		include: info.include,
		exclude: info.exclude,
		files: info.files,
		references: info.references.length > 0 ? info.references : undefined,
	};
}
