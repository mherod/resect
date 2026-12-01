import path from "node:path";
import { getRuntime } from "../runtime/index.ts";
import { normalizeRestrictedDependencies } from "./package-deps.ts";
import { isWithinPath } from "./path-utils.ts";

export const PACKAGE_SOURCE_EXTENSIONS = [
	".ts",
	".tsx",
	".js",
	".jsx",
	".mts",
	".cts",
	".mjs",
	".cjs",
];

export function collectExportSpecifiers(
	value: unknown,
	specifiers: string[]
): void {
	if (typeof value === "string") {
		specifiers.push(value);
		return;
	}
	if (value && typeof value === "object") {
		for (const nested of Object.values(value)) {
			collectExportSpecifiers(nested, specifiers);
		}
	}
}

function addExtensionCandidates(
	basePath: string,
	candidates: Set<string>
): void {
	candidates.add(basePath);
	const declarationBase = basePath.replace(/\.d\.(?:c|m)?ts$/i, "");
	const parsed = path.parse(declarationBase);
	const withoutExtension = parsed.ext
		? path.join(parsed.dir, parsed.name)
		: declarationBase;
	for (const extension of PACKAGE_SOURCE_EXTENSIONS) {
		candidates.add(`${withoutExtension}${extension}`);
	}
	if (!parsed.ext) {
		for (const extension of PACKAGE_SOURCE_EXTENSIONS) {
			candidates.add(path.join(declarationBase, `index${extension}`));
		}
	}
}

/** Existing source candidates for direct and conventional emitted entrypoints. */
export function expandEntrypointCandidates(
	packageRoot: string,
	specifier: string,
	sourceDir: string | undefined
): string[] {
	if (
		specifier.includes("*") ||
		path.isAbsolute(specifier) ||
		/^[a-z]+:/i.test(specifier)
	) {
		return [];
	}
	const relativeSpecifier = specifier.replace(/^\.\//, "");
	const candidates = new Set<string>();
	addExtensionCandidates(
		path.resolve(packageRoot, relativeSpecifier),
		candidates
	);
	if (sourceDir) {
		const [firstPart, ...rest] = relativeSpecifier.split(/[\\/]/);
		if (firstPart && ["dist", "build", "lib"].includes(firstPart)) {
			addExtensionCandidates(
				path.resolve(packageRoot, sourceDir, ...rest),
				candidates
			);
		}
	}
	return [...candidates];
}

/** Candidate source barrels keyed by their dedicated public export, without I/O. */
export function subpathBarrelCandidates(
	packageRoot: string,
	exports: unknown,
	sourceDir: string | undefined
): Map<string, string[]> {
	const result = new Map<string, string[]>();
	if (!exports || typeof exports !== "object" || Array.isArray(exports)) {
		return result;
	}
	const sourceRoot = path.resolve(packageRoot, sourceDir ?? ".");
	for (const [key, value] of Object.entries(exports)) {
		if (!key.startsWith("./") || key.includes("*")) {
			continue;
		}
		const targets: string[] = [];
		collectExportSpecifiers(value, targets);
		const candidates = new Set<string>();
		for (const target of targets) {
			for (const candidate of expandEntrypointCandidates(
				packageRoot,
				target,
				sourceDir
			)) {
				if (
					isWithinPath(sourceRoot, candidate) &&
					["index.ts", "index.tsx", "index.js"].includes(
						path.basename(candidate)
					)
				) {
					candidates.add(candidate);
				}
			}
		}
		result.set(key, [...candidates]);
	}
	return result;
}

export interface PackageExportTarget {
	subpath: string;
	conditions: string[];
	target: string | null;
}

export function isTypeExportCondition(condition: string): boolean {
	return condition === "types" || condition.startsWith("types@");
}

/** Capture a single nonempty Node exports wildcard. */
export function matchPackageExportWildcard(
	pattern: string,
	value: string
): string | undefined {
	const star = pattern.indexOf("*");
	if (star === -1 || pattern.indexOf("*", star + 1) !== -1) {
		return undefined;
	}
	const prefix = pattern.slice(0, star);
	const suffix = pattern.slice(star + 1);
	if (
		value.length > prefix.length + suffix.length &&
		value.startsWith(prefix) &&
		value.endsWith(suffix)
	) {
		return value.slice(prefix.length, value.length - suffix.length);
	}
	return undefined;
}

/** Pick the exact export or the longest matching prefix, then longest pattern. */
export function matchPackageExportSubpath(
	targets: readonly PackageExportTarget[],
	subpath: string
): PackageExportTarget[] {
	const exact = targets.filter((target) => target.subpath === subpath);
	if (exact.length > 0) {
		return exact;
	}
	let best:
		| { pattern: string; value: string; prefixLength: number }
		| undefined;
	for (const { subpath: pattern } of targets) {
		const value = matchPackageExportWildcard(pattern, subpath);
		const prefixLength = pattern.indexOf("*");
		if (
			value !== undefined &&
			(!best ||
				prefixLength > best.prefixLength ||
				(prefixLength === best.prefixLength &&
					pattern.length > best.pattern.length))
		) {
			best = { pattern, value, prefixLength };
		}
	}
	if (!best) {
		return [];
	}
	const { pattern, value } = best;
	return targets
		.filter((target) => target.subpath === pattern)
		.map((entry) => ({
			...entry,
			subpath,
			target: entry.target?.replaceAll("*", () => value) ?? null,
		}));
}

export interface PackageExportManifest {
	directory: string;
	name: string | null;
	hasExports: boolean;
	targets: PackageExportTarget[];
	issues: string[];
	restrictedDependencies: string[];
}

type ManifestReader = (
	file: string
) => string | undefined | Promise<string | undefined>;

export async function loadPackageExportManifest(
	directory: string,
	readFile: ManifestReader = async (file) => getRuntime().fs.readFile(file)
): Promise<PackageExportManifest> {
	const report: PackageExportManifest = {
		directory: path.resolve(directory),
		name: null,
		hasExports: false,
		targets: [],
		issues: [],
		restrictedDependencies: [],
	};
	const file = path.join(report.directory, "package.json");
	let manifest: unknown;
	try {
		const text = await readFile(file);
		manifest = text === undefined ? undefined : JSON.parse(text);
	} catch (error) {
		report.issues.push(`Could not read ${file}: ${String(error)}`);
		return report;
	}
	if (!isObject(manifest)) {
		report.issues.push(`Expected a package manifest object in ${file}`);
		return report;
	}
	report.name = typeof manifest.name === "string" ? manifest.name : null;
	const restrictions = manifest.restrictedDependencies;
	report.restrictedDependencies = normalizeRestrictedDependencies(restrictions);
	if (
		restrictions !== undefined &&
		(!Array.isArray(restrictions) ||
			restrictions.some((entry) => typeof entry !== "string" || !entry.trim()))
	) {
		report.issues.push(
			`Expected restrictedDependencies to list package names in ${file}`
		);
	}
	// Node treats a null top-level exports field like an absent field.
	report.hasExports =
		manifest.exports !== undefined && manifest.exports !== null;
	if (report.hasExports) {
		collectExports(manifest.exports, report);
	} else {
		const main = typeof manifest.main === "string" ? manifest.main : "index.js";
		const target = main.startsWith("./") ? main : `./${main}`;
		report.targets.push({ subpath: ".", conditions: [], target });
	}
	return report;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectExports(value: unknown, report: PackageExportManifest): void {
	if (
		isObject(value) &&
		Object.keys(value).some((key) => key.startsWith("."))
	) {
		for (const [subpath, target] of Object.entries(value)) {
			if (subpath === "." || subpath.startsWith("./")) {
				collectTargets(target, subpath, [], report);
			} else {
				report.issues.push(`Invalid package export subpath ${subpath}`);
			}
		}
		return;
	}
	collectTargets(value, ".", [], report);
}

function collectTargets(
	value: unknown,
	subpath: string,
	conditions: string[],
	report: PackageExportManifest
): void {
	if (value === null || typeof value === "string") {
		report.targets.push({ subpath, conditions, target: value });
		return;
	}
	if (Array.isArray(value)) {
		if (value.length === 0) {
			report.targets.push({ subpath, conditions, target: null });
		}
		for (const item of value) {
			collectTargets(item, subpath, conditions, report);
		}
		return;
	}
	if (isObject(value)) {
		for (const [condition, target] of Object.entries(value)) {
			collectTargets(target, subpath, [...conditions, condition], report);
		}
		return;
	}
	report.issues.push(`Invalid package export target for ${subpath}`);
}
