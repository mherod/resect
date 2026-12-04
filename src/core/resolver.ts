import path from "node:path";
import ts from "typescript";
import type {
	ExtensionPolicy,
	PreferStrategy,
} from "../commands/option-domains.ts";
import type { ProjectConfig } from "../types.ts";
import {
	BUNDLER_ASSET_EXTENSIONS,
	removeExtension,
	TS_JS_VUE_EXTENSIONS,
	VUE_EXTENSION,
} from "./constants.ts";
import {
	collectExportSpecifiers,
	expandEntrypointCandidates,
	subpathBarrelCandidates,
} from "./package-export-targets.ts";
import { isWithinPath } from "./path-utils.ts";
import { shouldPublishMovedModule } from "./test-files.ts";
import type { WorkspaceInfo, WorkspacePackage } from "./workspace.ts";

export type ResolveResult =
	| { kind: "resolved"; path: string }
	| { kind: "external"; specifier: string }
	/**
	 * An existing non-TypeScript asset the bundler owns, such as a stylesheet
	 * imported by a framework entrypoint (#188). Distinct from `resolved` so the
	 * file never becomes a TypeScript dependency-graph node, and distinct from
	 * `unresolvable` so it emits no diagnostic.
	 */
	| { kind: "asset"; path: string; specifier: string }
	| { kind: "unresolvable"; specifier: string; diagnostic: string };

const RESOURCE_SUFFIX_START = /[?#]/u;
// NUL cannot occur in file paths, so it safely marks an export target wildcard.
const EXPORT_WILDCARD_MARKER = "\0";

// TypeScript marks pnpm links as external even when their targets are workspace sources.
function resolveWorkspacePackageFile(
	specifier: string,
	resolvedFile: string,
	context?: ResolutionContext
): string | undefined {
	const roots = context?.workspacePackageRoots;
	if (!roots) {
		return undefined;
	}
	const name = packageNameFromSpecifier(specifier);
	const root = name && roots.get(name);
	if (!root) {
		return undefined;
	}
	const host = context.host;
	const target = host.realpath?.(resolvedFile) ?? resolvedFile;
	const canonicalRoot = host.realpath?.(root) ?? root;
	if (!isWithinPath(canonicalRoot, target)) {
		return undefined;
	}
	const relative = path.relative(canonicalRoot, target);
	return relative.split(path.sep).includes("node_modules")
		? undefined
		: path.join(root, relative);
}

/**
 * Build-scoped module-resolution state shared across every specifier resolved
 * during one dependency-graph build (#247). Bundles TypeScript's optional
 * `ModuleResolutionCache` with the host it must stay consistent with, so
 * ordinary import/export, barrel, and unresolvable scanning reuse one cache
 * instead of repeating filesystem probes per reference.
 *
 * Lifetime contract: create one context per graph build (or per verification
 * pass) and drop it with the build. Never retain a context across filesystem
 * mutations or compiler-option changes — staleness is invisible to the cache.
 */
export interface ResolutionContext {
	workspacePackageRoots?: ReadonlyMap<string, string>;
	/** Shared TypeScript resolver cache for `ts.resolveModuleName`. */
	cache: ts.ModuleResolutionCache;
	/** Host used for both TS resolution and the non-module file fallbacks. */
	host: ts.ModuleResolutionHost;
}

/**
 * Create a build-scoped {@link ResolutionContext} for a project. `host`
 * defaults to `ts.sys`; tests pass an instrumented wrapper to count
 * filesystem probes.
 */
export function createResolutionContext(
	project: ProjectConfig,
	host: ts.ModuleResolutionHost = ts.sys,
	workspacePackageRoots?: ReadonlyMap<string, string>
): ResolutionContext {
	const getCanonicalFileName = (fileName: string) =>
		ts.sys.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase();
	return {
		host,
		workspacePackageRoots,
		cache: ts.createModuleResolutionCache(
			project.rootDir,
			getCanonicalFileName,
			project.compilerOptions
		),
	};
}

/** Preserve the compiler's concrete identity when an external dependency is relocated. */
export function resolvedModuleIdentity(
	specifier: string,
	fromFile: string,
	project: ProjectConfig,
	context: ResolutionContext,
	resolutionMode?: ts.ResolutionMode
): string | undefined {
	const resolved = ts.resolveModuleName(
		specifier,
		fromFile,
		project.compilerOptions,
		context.host,
		context.cache,
		undefined,
		resolutionMode
	).resolvedModule;
	return resolved ? normalizePath(resolved.resolvedFileName) : undefined;
}

/** Existence probe that honors an optional resolution host (falls back to `ts.sys`). */
function hostFileExists(
	absolutePath: string,
	context?: ResolutionContext
): boolean {
	return (context?.host ?? ts.sys).fileExists(absolutePath);
}

/**
 * Return the filesystem portion of a bundler module specifier. Query and
 * fragment suffixes control how the bundler loads the resource, but they are
 * not part of the path on disk.
 */
function resourcePathFromSpecifier(specifier: string): string {
	const suffixStart = specifier.search(RESOURCE_SUFFIX_START);
	return suffixStart === -1 ? specifier : specifier.slice(0, suffixStart);
}

/**
 * Resolve a bare, alias-style specifier to an existing file via the project's
 * `paths` mapping. Shared by the `.vue` and bundler-asset fallbacks, which both
 * need alias expansion that `ts.resolveModuleName` does not perform for
 * non-TypeScript extensions.
 */
function resolveExistingFileByAlias(
	specifier: string,
	project: ProjectConfig,
	context?: ResolutionContext
): string | null {
	const baseUrl = project.compilerOptions.baseUrl ?? project.rootDir;
	for (const [alias, paths] of project.pathAliases) {
		const isWildcard = alias.endsWith("/*");
		const prefix = isWildcard ? alias.slice(0, -1) : alias;
		if (!specifier.startsWith(prefix)) {
			continue;
		}
		const remainder = isWildcard ? specifier.slice(prefix.length) : "";
		for (const pathPattern of paths) {
			const resolvedPattern = pathPattern.endsWith("/*")
				? pathPattern.slice(0, -1)
				: pathPattern;
			const absolutePath = path.resolve(baseUrl, resolvedPattern + remainder);
			if (hostFileExists(absolutePath, context)) {
				return absolutePath;
			}
		}
	}
	return null;
}

/**
 * Locate an existing file for a specifier TypeScript module resolution cannot
 * handle, covering both relative/absolute paths and alias expansion.
 */
function findExistingNonModuleFile(
	specifier: string,
	fromFile: string,
	project: ProjectConfig,
	context?: ResolutionContext
): string | null {
	const resourcePath = resourcePathFromSpecifier(specifier);
	if (isRelativeImport(resourcePath) || path.isAbsolute(resourcePath)) {
		const absolutePath = path.resolve(path.dirname(fromFile), resourcePath);
		return hostFileExists(absolutePath, context) ? absolutePath : null;
	}
	if (isBareImport(resourcePath)) {
		return resolveExistingFileByAlias(resourcePath, project, context);
	}
	return null;
}

/**
 * Resolve a module specifier to a structured result distinguishing
 * resolved paths, external packages, and unresolvable specifiers.
 */
export function resolveModuleSpecifier(
	specifier: string,
	fromFile: string,
	project: ProjectConfig,
	context?: ResolutionContext,
	resolutionMode?: ts.ResolutionMode
): ResolveResult {
	const resourcePath = resourcePathFromSpecifier(specifier);
	const result = ts.resolveModuleName(
		specifier,
		fromFile,
		project.compilerOptions,
		context?.host ?? ts.sys,
		context?.cache,
		undefined,
		resolutionMode
	);

	const resolved = result.resolvedModule;
	if (resolved) {
		if (resolved.isExternalLibraryImport) {
			const workspacePath = resolveWorkspacePackageFile(
				specifier,
				resolved.resolvedFileName,
				context
			);
			if (workspacePath) {
				return { kind: "resolved", path: workspacePath };
			}
			return { kind: "external", specifier };
		}
		return { kind: "resolved", path: resolved.resolvedFileName };
	}

	// .vue specifiers are not resolved by ts.resolveModuleName — handle directly
	if (VUE_EXTENSION.test(resourcePath)) {
		const vuePath = findExistingNonModuleFile(
			specifier,
			fromFile,
			project,
			context
		);
		if (vuePath) {
			return { kind: "resolved", path: vuePath };
		}
		return {
			kind: "unresolvable",
			specifier,
			diagnostic: `Cannot resolve "${specifier}" from ${fromFile}`,
		};
	}

	// Stylesheets and SQL files are bundler-owned assets, not TypeScript modules
	// (#188). An existing one resolves to `asset` so no diagnostic fires and no
	// graph node is created; a missing relative one still falls through to
	// `unresolvable`. Filesystem lookup ignores bundler queries such as `?raw`.
	if (BUNDLER_ASSET_EXTENSIONS.test(resourcePath)) {
		const assetPath = findExistingNonModuleFile(
			specifier,
			fromFile,
			project,
			context
		);
		if (assetPath) {
			return { kind: "asset", path: assetPath, specifier };
		}
	}

	// Bare specifiers without ./ or ../ are external packages
	if (isBareImport(specifier)) {
		return { kind: "external", specifier };
	}

	return {
		kind: "unresolvable",
		specifier,
		diagnostic: `Cannot resolve "${specifier}" from ${fromFile}`,
	};
}

/**
 * Calculate the new import specifier after a file move
 */
export function calculateNewSpecifier(
	oldSpecifier: string,
	fromFile: string,
	oldTargetPath: string,
	newTargetPath: string,
	project: ProjectConfig,
	prefer?: PreferStrategy,
	extensions: ExtensionPolicy = "preserve",
	workspace?: WorkspaceInfo
): string {
	if (prefer === "relative") {
		return calculateRelativeSpecifier(
			fromFile,
			newTargetPath,
			oldSpecifier,
			extensions
		);
	}

	const aliasMatch = matchPathAlias(oldSpecifier, project);
	let updated = aliasMatch
		? updateAliasedSpecifier(
				oldSpecifier,
				aliasMatch,
				oldTargetPath,
				newTargetPath,
				fromFile,
				project,
				extensions
			)
		: null;
	if (!aliasMatch && prefer) {
		updated = findAliasForPath(newTargetPath, project);
	}

	const targetPackage = workspace
		? resolvePackageSubpath(newTargetPath, workspace)?.pkg
		: undefined;
	if (
		targetPackage &&
		removeExtension(path.basename(newTargetPath)) === "index" &&
		isWithinPath(targetPackage.path, fromFile) &&
		[oldSpecifier, updated].some(
			(specifier) =>
				specifier !== null &&
				packageNameFromSpecifier(specifier) === targetPackage.name
		)
	) {
		// A barrel filename does not declare a public /index export. Reuse an
		// existing spelling or directory convention only when the export map agrees.
		const candidates = [
			oldSpecifier,
			updated,
			updated?.replace(/\/index$/, ""),
		];
		const declared = prefer
			? candidates.find(
					(candidate) =>
						candidate &&
						isDeclaredPackageTarget(candidate, newTargetPath, targetPackage)
				)
			: undefined;
		updated =
			declared ??
			calculateRelativeSpecifier(
				fromFile,
				newTargetPath,
				oldSpecifier,
				extensions
			);
	}

	if (prefer === "alias") {
		if (updated !== null) {
			return updated;
		}
		return calculateRelativeSpecifier(
			fromFile,
			newTargetPath,
			oldSpecifier,
			extensions
		);
	}

	if (prefer === "shortest") {
		const relativeSpecifier = calculateRelativeSpecifier(
			fromFile,
			newTargetPath,
			oldSpecifier,
			extensions
		);
		if (updated && updated.length < relativeSpecifier.length) {
			return updated;
		}
		return relativeSpecifier;
	}

	// Default behavior (prefer === undefined):
	// If the old specifier was a path alias: update aliased specifier
	if (updated !== null) {
		// A deliberate relative self-import must survive final policy selection.
		// updateAliasedSpecifier already tries other aliases when its scope changes.
		return updated;
	}

	// For relative imports: preserve relative import style
	if (isRelativeImport(oldSpecifier)) {
		return calculateRelativeSpecifier(
			fromFile,
			newTargetPath,
			oldSpecifier,
			extensions
		);
	}

	// For bare specifiers (packages), return unchanged
	return oldSpecifier;
}

/** Preserve an aliased dependency's identity under the moved file's config. */
export function resolveMovedAliasSpecifier(
	oldSpecifier: string,
	proposedSpecifier: string,
	fromFile: string,
	targetPath: string,
	project: ProjectConfig,
	workspace: WorkspaceInfo,
	extensions?: ExtensionPolicy,
	context?: ResolutionContext
): string | null {
	const targetPackage = resolvePackageSubpath(targetPath, workspace)?.pkg;
	const host = context?.host ?? ts.sys;
	const canonicalPath = (file: string) =>
		normalizePath(host.realpath?.(file) ?? file);
	const canonicalTarget = canonicalPath(targetPath);
	const canonicalPackage = targetPackage
		? { ...targetPackage, path: canonicalPath(targetPackage.path) }
		: undefined;
	const importingPackage = findPackageForPath(fromFile, workspace);
	const crossesPackage = !(
		importingPackage && isWithinPath(importingPackage.packagePath, targetPath)
	);
	const candidates = [
		proposedSpecifier,
		oldSpecifier,
		findAliasForPath(targetPath, project),
		targetPackage ? findExplicitFileExport(targetPackage, targetPath) : null,
		targetPackage ? findWildcardFileExport(targetPackage, targetPath) : null,
		crossesPackage
			? null
			: calculateRelativeSpecifier(
					fromFile,
					targetPath,
					oldSpecifier,
					extensions
				),
	];
	for (const candidate of candidates) {
		if (!candidate || (crossesPackage && isRelativeImport(candidate))) {
			continue;
		}
		const resolved = ts.resolveModuleName(
			candidate,
			fromFile,
			project.compilerOptions,
			host,
			context?.cache
		).resolvedModule;
		if (!resolved) {
			continue;
		}
		if (canonicalPath(resolved.resolvedFileName) === canonicalTarget) {
			return candidate;
		}
		// A public entry can resolve to its built declaration rather than source.
		// Both files must belong to the same declared target; merely finding a
		// same-spelled alias or same-named export does not establish identity.
		if (
			canonicalPackage &&
			isDeclaredPackageTarget(candidate, canonicalTarget, canonicalPackage) &&
			isDeclaredPackageTarget(
				candidate,
				canonicalPath(resolved.resolvedFileName),
				canonicalPackage,
				false
			)
		) {
			return candidate;
		}
	}
	return null;
}

/**
 * Find a path alias that can be used to import the given absolute file path
 */
export function findAliasForPath(
	targetPath: string,
	project: ProjectConfig
): string | null {
	const baseUrl = project.compilerOptions.baseUrl ?? project.rootDir;
	const normalizedTarget = normalizePath(targetPath);

	// Try each path alias to see if it covers the target
	// Prioritize wildcard aliases over exact matches for paths with subpaths
	const candidates: Array<{
		alias: string;
		result: string;
		isWildcard: boolean;
	}> = [];

	for (const [alias, paths] of project.pathAliases) {
		const isWildcard = alias.endsWith("/*");

		for (const pathPattern of paths) {
			const resolvedPattern = pathPattern.endsWith("/*")
				? pathPattern.slice(0, -1)
				: pathPattern;

			const absolutePattern = normalizePath(
				path.resolve(baseUrl, resolvedPattern)
			);

			if (normalizedTarget.startsWith(absolutePattern)) {
				const remainder = removeExtension(
					normalizedTarget.slice(absolutePattern.length).replace(/^\//, "")
				);

				// For wildcard aliases, use them if there's a remainder
				// For exact aliases, only use if there's NO remainder (exact match)
				if (isWildcard && remainder) {
					const aliasPrefix = alias.slice(0, -1); // Remove /*
					candidates.push({
						alias,
						result: aliasPrefix + remainder,
						isWildcard: true,
					});
				} else if (!(isWildcard || remainder)) {
					// Exact match - target is exactly at the alias root
					candidates.push({
						alias,
						result: alias,
						isWildcard: false,
					});
				}
			}
		}
	}

	// Prefer wildcard matches over exact matches (more specific)
	const wildcardMatch = candidates.find((c) => c.isWildcard);
	if (wildcardMatch) {
		return wildcardMatch.result;
	}

	const exactMatch = candidates.find((c) => !c.isWildcard);
	if (exactMatch) {
		return exactMatch.result;
	}

	return null;
}

/**
 * Check if a specifier matches any path alias
 */
export function matchPathAlias(
	specifier: string,
	project: ProjectConfig
): { alias: string; paths: string[]; remainder: string } | null {
	for (const [alias, paths] of project.pathAliases) {
		// Handle exact matches and wildcard patterns
		if (alias.endsWith("/*")) {
			const prefix = alias.slice(0, -1); // Remove trailing *
			if (specifier.startsWith(prefix)) {
				return {
					alias,
					paths,
					remainder: specifier.slice(prefix.length),
				};
			}
		} else if (specifier === alias) {
			return { alias, paths, remainder: "" };
		}
	}

	return null;
}

/** Coverage checks must distinguish a missing configured alias from a package,
 * including TypeScript's single wildcard in the middle of a pattern. */
export function matchesConfiguredPathAlias(
	specifier: string,
	project: ProjectConfig
): boolean {
	for (const pattern of project.pathAliases.keys()) {
		const wildcard = pattern.indexOf("*");
		if (wildcard === -1) {
			if (specifier === pattern) {
				return true;
			}
		} else if (
			specifier.length >= pattern.length - 1 &&
			specifier.startsWith(pattern.slice(0, wildcard)) &&
			specifier.endsWith(pattern.slice(wildcard + 1))
		) {
			return true;
		}
	}
	return false;
}

/**
 * Update an aliased import specifier after a file move
 */
function updateAliasedSpecifier(
	oldSpecifier: string,
	aliasMatch: { alias: string; paths: string[]; remainder: string },
	oldTargetPath: string,
	newTargetPath: string,
	fromFile: string,
	project: ProjectConfig,
	extensions: ExtensionPolicy
): string {
	const baseUrl = project.compilerOptions.baseUrl ?? project.rootDir;
	const normalizedNewTarget = normalizePath(newTargetPath);

	// Find which path pattern matched the old target
	for (const pathPattern of aliasMatch.paths) {
		const resolvedPattern = pathPattern.endsWith("/*")
			? pathPattern.slice(0, -1)
			: pathPattern;

		const absolutePattern = normalizePath(
			path.resolve(baseUrl, resolvedPattern)
		);

		if (oldTargetPath.startsWith(absolutePattern)) {
			// Check if the NEW target is ALSO within this alias scope
			if (normalizedNewTarget.startsWith(absolutePattern)) {
				// New target is in the same alias scope - update the remainder.
				// Strip any leading slash before joining so a wildcard alias prefix
				// that already ends in "/" (e.g. "@/*" -> "@/") doesn't produce a
				// double slash (#160).
				const newRemainder = removeExtension(
					normalizedNewTarget.slice(absolutePattern.length).replace(/^\//, "")
				);

				const aliasPrefix = aliasMatch.alias.endsWith("/*")
					? aliasMatch.alias.slice(0, -1)
					: aliasMatch.alias;

				const aliased = newRemainder
					? `${aliasPrefix}${aliasPrefix.endsWith("/") ? "" : "/"}${newRemainder}`
					: aliasPrefix;

				// An alias that resolves to the root's own barrel `index`
				// (`<alias>/index`) is (almost) never an exported subpath, so it
				// fails to resolve (TS2307).
				if (aliased.endsWith("/index")) {
					// #121: the importing file now lives inside this alias's own
					// root — a self-referential barrel import. Rewrite it as a
					// relative import to the (sibling) target instead.
					if (isWithinPath(absolutePattern, fromFile)) {
						return calculateRelativeSpecifier(
							fromFile,
							newTargetPath,
							oldSpecifier,
							extensions
						);
					}
					// #122: the importer is outside the alias root (e.g. an
					// unrelated package's barrel). The bare alias resolves to the
					// same barrel from any location, so drop the redundant `/index`
					// and leave the package specifier untouched.
					return aliased.slice(0, -"/index".length);
				}

				return aliased;
			}
			// New target is OUTSIDE this alias scope - need a different approach
			break;
		}
	}

	// The new target is not in the same alias scope
	// Try to find a different alias that covers the new location
	const crossPackageAlias = findAliasForPath(newTargetPath, project);
	if (crossPackageAlias) {
		return crossPackageAlias;
	}

	// Last resort: fall back to relative path from the importing file
	return calculateRelativeSpecifier(
		fromFile,
		newTargetPath,
		oldSpecifier,
		extensions
	);
}

/** Validate an existing spelling against declared targets, not permissive app aliases. */
function isDeclaredPackageTarget(
	specifier: string,
	targetPath: string,
	pkg: WorkspacePackage,
	everyCondition = true
): boolean {
	if (packageNameFromSpecifier(specifier) !== pkg.name) {
		return false;
	}
	if (!pkg.exports || typeof pkg.exports !== "object") {
		return false;
	}
	const subpath = specifier.slice(pkg.name.length + 1);
	const key = subpath ? `./${subpath}` : ".";
	const match = selectPackageExport(pkg, key);
	if (!match) {
		return false;
	}
	const targets: string[] = [];
	collectExportSpecifiers(match.value, targets);
	const matchesTarget = (target: string) =>
		expandEntrypointCandidates(
			pkg.path,
			target.replaceAll("*", () => match.replacement),
			pkg.srcDir
		).some(
			(candidate) => normalizePath(candidate) === normalizePath(targetPath)
		);
	return (
		targets.length > 0 &&
		(everyCondition
			? targets.every(matchesTarget)
			: targets.some(matchesTarget))
	);
}

/**
 * Calculate a relative import specifier from one file to another.
 *
 * Both `fromFile` and `toFile` are resolved to absolute paths before computing
 * the relative specifier. This is defensive against callers that may pass a
 * cwd-relative path (e.g. when an upstream resolver returned an unnormalized
 * path) — anchoring on absolute paths is the only way to guarantee the
 * resulting specifier resolves back to the same file. See issue #67.
 */
export function calculateRelativeSpecifier(
	fromFile: string,
	toFile: string,
	oldSpecifier?: string,
	extensions: ExtensionPolicy = "preserve"
): string {
	const absFromFile = path.isAbsolute(fromFile)
		? fromFile
		: path.resolve(fromFile);
	const absToFile = path.isAbsolute(toFile) ? toFile : path.resolve(toFile);
	const fromDir = path.dirname(absFromFile);
	// `path.relative` yields platform separators, so on Windows this is
	// `..\lib\locale`. A module specifier is a string literal: backslashes read
	// as escapes, not separators, and the `/index` collapse below would miss.
	// Module specifiers are always POSIX-style.
	let relativePath = path
		.relative(fromDir, absToFile)
		.split(path.sep)
		.join("/");

	// Extension policy (#175). `preserve` (the default) mirrors the original
	// specifier's style: if the old specifier carried a .ts/.tsx/etc extension,
	// keep it; otherwise strip. `explicit` keeps the target file's real
	// extension regardless of what the old specifier looked like, for consumers
	// whose loader needs fully-specified ESM paths — `node
	// --experimental-strip-types` cannot resolve an extensionless `../lib/locale`.
	const keepExtension =
		extensions === "explicit" ||
		(oldSpecifier ? TS_JS_VUE_EXTENSIONS.test(oldSpecifier) : false);

	if (!keepExtension) {
		relativePath = removeExtension(relativePath);
	}

	// Handle index files. A specifier that still carries its extension never
	// matches here, so `./dir/index.ts` is left intact under both an
	// extension-preserving source specifier and `explicit` — collapsing it to
	// `./dir` would drop the extension the policy exists to emit.
	if (relativePath.endsWith("/index") || relativePath === "index") {
		relativePath = relativePath.replace(/\/?index$/, "") || ".";
	}

	// Ensure it starts with ./ or ../
	if (!relativePath.startsWith(".")) {
		relativePath = `./${relativePath}`;
	}

	return relativePath;
}

/**
 * Check if a specifier is a relative import
 */
export function isRelativeImport(specifier: string): boolean {
	return specifier.startsWith("./") || specifier.startsWith("../");
}

/**
 * Check if a specifier is a bare/package import
 */
export function isBareImport(specifier: string): boolean {
	return !(isRelativeImport(specifier) || path.isAbsolute(specifier));
}

/**
 * Normalize a file path (resolve symlinks, normalize slashes)
 */
export function normalizePath(filePath: string): string {
	return path.normalize(filePath).replace(/\\/g, "/");
}

/**
 * Find which package a file belongs to in a workspace
 */
export function findPackageForPath(
	filePath: string,
	workspace: WorkspaceInfo
): { packageName: string; packagePath: string } | null {
	const normalizedPath = normalizePath(filePath);

	for (const pkg of workspace.packages) {
		const normalizedPkgPath = normalizePath(pkg.path);
		if (normalizedPath.startsWith(`${normalizedPkgPath}/`)) {
			return { packageName: pkg.name, packagePath: pkg.path };
		}
	}

	return null;
}

/**
 * Extract the npm package name from a bare module specifier.
 *
 * `"lodash"` → `"lodash"`; `"lodash/fp"` → `"lodash"`;
 * `"@scope/pkg"` → `"@scope/pkg"`; `"@scope/pkg/sub"` → `"@scope/pkg"`.
 * Returns `null` for relative/absolute specifiers (not packages).
 */
export function packageNameFromSpecifier(specifier: string): string | null {
	if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
		return null;
	}
	const parts = specifier.split("/");
	if (specifier.startsWith("@")) {
		// Scoped package: name is the first two segments (@scope/name).
		return parts.length >= 2 && parts[0] && parts[1]
			? `${parts[0]}/${parts[1]}`
			: null;
	}
	const name = parts[0];
	return name && name.length > 0 ? name : null;
}

/**
 * Check if two paths are in different workspace packages
 */
export function isCrossPackageMove(
	sourcePath: string,
	targetPath: string,
	workspace: WorkspaceInfo
): boolean {
	const sourcePackage = findPackageForPath(sourcePath, workspace);
	const targetPackage = findPackageForPath(targetPath, workspace);

	if (!(sourcePackage && targetPackage)) {
		return false;
	}

	return sourcePackage.packageName !== targetPackage.packageName;
}

/**
 * Find an explicit, dedicated `exports` entry (non-root, non-wildcard) whose key
 * maps to the given src-relative subpath. Returns the sub-path import specifier
 * (e.g. "@scope/utils/cn") or null when no dedicated entry matches.
 *
 * This is what lets a package's explicit sub-path export win over a root-barrel
 * re-export when both could resolve the moved file (issue #93).
 */
function findExplicitSubpathExport(
	pkg: WorkspacePackage,
	srcSubpath: string
): string | null {
	if (!(pkg.exports && typeof pkg.exports === "object")) {
		return null;
	}

	for (const exportKey of Object.keys(pkg.exports)) {
		// The root entry maps to the barrel; wildcards are handled separately as
		// a lower-priority fallback. Only dedicated named sub-paths win here.
		if (exportKey === "." || exportKey.includes("*")) {
			continue;
		}

		const normalizedKey = exportKey.replace(/^\.\//, "");
		if (
			normalizedKey === srcSubpath ||
			normalizedKey === `${srcSubpath}/index`
		) {
			return `${pkg.name}/${normalizedKey}`;
		}
	}

	return null;
}

/** Match authored file targets when a move cannot rely on adding barrel exports. */
function findExplicitFileExport(
	pkg: WorkspacePackage,
	targetPath: string
): string | null {
	if (!pkg.exports) {
		return null;
	}
	const entries: [string, unknown][] =
		typeof pkg.exports === "object" &&
		Object.keys(pkg.exports).some((key) => key.startsWith("."))
			? Object.entries(pkg.exports)
			: [[".", pkg.exports]];
	const normalizedTarget = normalizePath(targetPath);
	for (const [key, value] of entries) {
		if (!(key === "." || key.startsWith("./")) || key.includes("*")) {
			continue;
		}
		const specifiers: string[] = [];
		collectExportSpecifiers(value, specifiers);
		for (const specifier of specifiers) {
			const candidates = expandEntrypointCandidates(
				pkg.path,
				specifier,
				pkg.srcDir
			);
			if (
				candidates.some(
					(candidate) => normalizePath(candidate) === normalizedTarget
				)
			) {
				return key === "." ? pkg.name : `${pkg.name}/${key.slice(2)}`;
			}
		}
	}
	return null;
}

/** Escape regex metacharacters so a literal string can be embedded in a RegExp. */
function escapeRegExpChars(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build a RegExp matching a package.json `exports` wildcard key (e.g. "./*.js",
 * "./[locale]/*") against a subpath. Node's exports semantics allow at most one
 * "*" per key; keys with zero or more than one are rejected (returns null)
 * rather than silently matching the wrong thing or throwing on unescaped
 * regex metacharacters like "[", "(", "+" (#130).
 */
function buildWildcardExportPattern(exportKey: string): RegExp | null {
	const starCount = exportKey.split("*").length - 1;
	if (starCount !== 1) {
		return null;
	}
	const normalizedKey = exportKey.replace(/^\.\//, "");
	const [prefix = "", suffix = ""] = normalizedKey.split("*");
	return new RegExp(
		`^${escapeRegExpChars(prefix)}(.+)${escapeRegExpChars(suffix)}$`
	);
}

/** Exact entries, including null exclusions, win before the most specific pattern. */
function selectPackageExport(
	pkg: WorkspacePackage,
	key: string
): { key: string; value: unknown; replacement: string } | null {
	const entries = Object.entries(pkg.exports ?? {});
	const exact = entries.find(([exportKey]) => exportKey === key);
	if (exact) {
		return { key, value: exact[1], replacement: "" };
	}
	let selected: { key: string; value: unknown; replacement: string } | null =
		null;
	for (const [exportKey, value] of entries) {
		const replacement = buildWildcardExportPattern(exportKey)?.exec(
			key.slice(2)
		)?.[1];
		if (!replacement) {
			continue;
		}
		if (
			!selected ||
			exportKey.indexOf("*") > selected.key.indexOf("*") ||
			(exportKey.indexOf("*") === selected.key.indexOf("*") &&
				exportKey.length > selected.key.length)
		) {
			selected = { key: exportKey, value, replacement };
		}
	}
	return selected;
}

/** Invert authored targets instead of assuming public keys mirror source paths. */
function findWildcardFileExport(
	pkg: WorkspacePackage,
	targetPath: string
): string | null {
	const normalizedTarget = normalizePath(targetPath);
	for (const [key, value] of Object.entries(pkg.exports ?? {})) {
		if (!(key.startsWith("./") && buildWildcardExportPattern(key))) {
			continue;
		}
		const targets: string[] = [];
		collectExportSpecifiers(value, targets);
		for (const target of targets) {
			const candidates = expandEntrypointCandidates(
				pkg.path,
				target.replaceAll("*", EXPORT_WILDCARD_MARKER),
				pkg.srcDir
			);
			for (const candidate of candidates) {
				const [prefix = "", ...suffixes] = normalizePath(candidate).split(
					EXPORT_WILDCARD_MARKER
				);
				if (suffixes.length === 0) {
					continue;
				}
				const pattern = new RegExp(
					`^${escapeRegExpChars(prefix)}(?<subpath>.+)${suffixes.map(escapeRegExpChars).join("\\k<subpath>")}$`
				);
				const replacement = pattern.exec(normalizedTarget)?.groups?.subpath;
				if (!replacement) {
					continue;
				}
				const specifier = `${pkg.name}/${key.slice(2).replace("*", () => replacement)}`;
				if (isDeclaredPackageTarget(specifier, targetPath, pkg)) {
					return specifier;
				}
			}
		}
	}
	return null;
}

/**
 * Resolve the package that owns `targetPath` and the file's package-relative
 * subpaths. `subpath` is the path within the package (extension stripped);
 * `srcSubpath` additionally strips a leading "src/" so it lines up with how
 * packages declare their dist-based `exports`. Returns null when no workspace
 * package owns the file.
 */
function resolvePackageSubpath(
	targetPath: string,
	workspace: WorkspaceInfo
): { pkg: WorkspacePackage; subpath: string; srcSubpath: string } | null {
	const targetPackage = findPackageForPath(targetPath, workspace);
	if (!targetPackage) {
		return null;
	}

	const pkg = workspace.packages.find(
		(p) => p.name === targetPackage.packageName
	);
	if (!pkg) {
		return null;
	}

	const relativePath = path.relative(pkg.path, normalizePath(targetPath));
	const subpath = removeExtension(relativePath);
	const srcSubpath = subpath.replace(/^src\//, "");
	return { pkg, subpath, srcSubpath };
}

export interface SubpathExportMatch {
	/** Owning package name, e.g. "@scope/utils" */
	packageName: string;
	/** Normalized export key, e.g. "cn" */
	exportKey: string;
	/** Full import specifier, e.g. "@scope/utils/cn" */
	specifier: string;
}

/** Select one existing, unambiguous public barrel that covers the destination. */
export function findSubpathBarrelForFile(
	targetPath: string,
	workspace: WorkspaceInfo
): { barrelPath: string; specifier: string } | null {
	const resolved = resolvePackageSubpath(targetPath, workspace);
	if (!resolved) {
		return null;
	}
	const { pkg } = resolved;
	const barrels = new Set(pkg.barrelFiles?.map(normalizePath));
	let selected: { barrelPath: string; specifier: string } | null = null;
	for (const [key, candidates] of subpathBarrelCandidates(
		pkg.path,
		pkg.exports,
		pkg.srcDir
	)) {
		const matches = candidates.filter((candidate) =>
			barrels.has(normalizePath(candidate))
		);
		const barrelPath = matches.length === 1 ? matches[0] : undefined;
		if (
			!barrelPath ||
			normalizePath(barrelPath) === normalizePath(targetPath)
		) {
			continue;
		}
		const directory = path.dirname(barrelPath);
		if (!isWithinPath(directory, targetPath)) {
			continue;
		}
		const specifier = `${pkg.name}/${key.slice(2)}`;
		const selectedDepth = selected
			? path.dirname(selected.barrelPath).length
			: -1;
		if (
			directory.length > selectedDepth ||
			(directory.length === selectedDepth &&
				selected &&
				specifier < selected.specifier)
		) {
			selected = { barrelPath, specifier };
		}
	}
	return selected;
}

/**
 * If `targetPath` is covered by a dedicated, non-wildcard `exports` sub-path
 * entry of its owning package, return that match. This is the signal behind
 * issue #93: consumers can (and by convention should) import the file via its
 * dedicated sub-path rather than collapsing through the package root barrel.
 * Returns null when no workspace package owns the file or it has no dedicated
 * sub-path entry.
 */
export function findSubpathExportForFile(
	targetPath: string,
	workspace: WorkspaceInfo
): SubpathExportMatch | null {
	const resolved = resolvePackageSubpath(targetPath, workspace);
	if (!resolved) {
		return null;
	}
	const specifier = findExplicitSubpathExport(
		resolved.pkg,
		resolved.srcSubpath
	);
	if (!specifier) {
		return null;
	}
	return {
		packageName: resolved.pkg.name,
		exportKey: specifier.slice(resolved.pkg.name.length + 1),
		specifier,
	};
}

/**
 * For cross-package moves, determine the best import specifier from the destination package.
 *
 * When addingToBarrel is true, route through the most specific existing public
 * barrel that the move will update, falling back to the package's root barrel.
 *
 * A dedicated sub-path `exports` entry that maps to the moved file takes
 * precedence over the root barrel, so consumers keep their sub-path convention.
 */
export function findCrossPackageImport(
	targetPath: string,
	workspace: WorkspaceInfo,
	addingToBarrel = true
): string | null {
	return resolveCrossPackageImport(targetPath, workspace, {
		addingToBarrel,
		existingRootBarrel: true,
	});
}

/** Internal move routing keeps consumer imports aligned with barrel publication. */
export function findCrossPackageMoveImport(
	sourcePath: string,
	targetPath: string,
	workspace: WorkspaceInfo
): string | null {
	const publish = shouldPublishMovedModule(sourcePath, targetPath);
	return resolveCrossPackageImport(targetPath, workspace, {
		addingToBarrel: publish,
		existingRootBarrel: publish,
	});
}

function resolveCrossPackageImport(
	targetPath: string,
	workspace: WorkspaceInfo,
	policy: { addingToBarrel: boolean; existingRootBarrel: boolean }
): string | null {
	const { addingToBarrel, existingRootBarrel } = policy;
	const resolved = resolvePackageSubpath(targetPath, workspace);
	if (!resolved) {
		return null;
	}
	const { pkg, subpath, srcSubpath } = resolved;

	// A dedicated sub-path export wins over the root barrel: if the package
	// explicitly exposes this file (e.g. "./cn"), consumers expect
	// "@scope/utils/cn" rather than collapsing to the package root just because
	// index.ts re-exports it (issue #93).
	const explicitExport = existingRootBarrel
		? findExplicitSubpathExport(pkg, srcSubpath)
		: (findExplicitFileExport(pkg, targetPath) ??
			findWildcardFileExport(pkg, targetPath));
	if (explicitExport) {
		return explicitExport;
	}

	const subpathBarrel = addingToBarrel
		? findSubpathBarrelForFile(targetPath, workspace)
		: null;
	if (subpathBarrel) {
		return subpathBarrel.specifier;
	}

	// If we're adding to the root barrel AND it exists, use the package name.
	// The export will be added to the barrel, so consumers can import from the package.
	// Without a barrel file, we must fall through to subpath imports to avoid broken imports.
	// If it's in the src directory, it will be exported from the barrel.
	const hasBarrel = pkg.barrelFiles?.some((barrel) => {
		const directory = path.dirname(barrel);
		return (
			directory === pkg.path ||
			directory === path.join(pkg.path, pkg.srcDir ?? "src")
		);
	});
	if (
		addingToBarrel &&
		hasBarrel &&
		pkg.srcDir &&
		subpath.startsWith(`${pkg.srcDir}/`)
	) {
		return pkg.name;
	}

	// Handle wildcard exports (lowest-priority "exports" match): a "./*" entry
	// maps any sub-path, but only after the explicit and barrel preferences above.
	if (existingRootBarrel && pkg.exports && typeof pkg.exports === "object") {
		for (const [exportKey, exportValue] of Object.entries(pkg.exports)) {
			if (!exportKey.includes("*")) {
				continue;
			}

			if (typeof exportValue !== "string" || !exportValue) {
				continue;
			}
			const srcSubpathNoExt = srcSubpath.replace(/\/index$/, "");
			const pattern = buildWildcardExportPattern(exportKey);
			if (pattern && srcSubpathNoExt.match(pattern)) {
				return `${pkg.name}/${srcSubpathNoExt}`;
			}
		}
	}

	// Check if the package has a src directory that maps to main export
	if (pkg.srcDir && subpath.startsWith(`${pkg.srcDir}/`)) {
		const srcRelative = subpath.slice(pkg.srcDir.length + 1);
		// If it's the index file, use package name directly
		if (srcRelative === "index" || srcRelative === "") {
			return pkg.name;
		}
		// Legacy non-publishing callers can use an existing root re-export.
		// Skipped test moves must not assume that this barrel exposes the new file.
		if (existingRootBarrel && hasBarrel) {
			return pkg.name;
		}
		return `${pkg.name}/${subpath}`;
	}

	// Default: just use package name + subpath
	return subpath ? `${pkg.name}/${subpath}` : pkg.name;
}
