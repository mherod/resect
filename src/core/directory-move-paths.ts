import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { ProjectConfig } from "../types.ts";
import { TS_JS_EXTENSIONS } from "./constants.ts";
import { isSameDirectoryCaseOnlyRename } from "./filesystem-case.ts";
import {
	createFileSystemObserver,
	type FileSystemObservation,
	type FileSystemProof,
	inspectSourcePathAncestry,
	observePackageBoundary,
	validateFileSystemProof,
} from "./filesystem-proof.ts";
import {
	createFrameworkGeneratedArtifactClassifier,
	NEXT_CONFIG_FILENAMES,
} from "./generated-artifacts.ts";
import { isWithinPath } from "./path-utils.ts";
import { proposedSourceMembership } from "./project-source-membership.ts";
import { hashPlannedContent } from "./text-changes.ts";

export interface DirectoryTreeEntry {
	path: string;
	kind: "file" | "directory";
}

interface ConfigurationBoundary {
	directory: string;
	names: string[];
}

export interface DirectoryMovePathProof {
	source: string;
	target: string;
	files: { from: string; to: string }[];
	directories: string[];
	caseOnly: boolean;
	tree: DirectoryTreeEntry[];
	filesystem: FileSystemProof;
	configurations: ConfigurationBoundary[];
}

type Observe = (
	file: string,
	content?: boolean
) => Promise<FileSystemObservation>;

const FORBIDDEN_SEGMENTS = new Set([
	".git",
	".resect",
	"node_modules",
	".next",
]);
const CONFIGURATION_NAME = /^(?:ts|js)config(?:\.[^/]+)?\.json$/u;

export async function assertDirectorySourceUnlinked(
	file: string
): Promise<void> {
	if ((await lstat(file)).nlink > 1) {
		throw new Error(`Hard-linked source files are unsupported: ${file}`);
	}
}

/** Inventory real entries without following links. Empty directories are part
 * of the operation and of the later freshness/undo check. */
export async function inspectDirectoryTree(
	root: string,
	observe: Observe = createFileSystemObserver().observe
): Promise<DirectoryTreeEntry[]> {
	const entries: DirectoryTreeEntry[] = [];
	const visit = async (relative: string): Promise<void> => {
		const file = path.join(root, relative);
		const state = await observe(file, true);
		if (state.kind !== "file" && state.kind !== "directory") {
			throw new Error(
				`Unsupported ${state.kind} tree entry (links are forbidden): ${file}`
			);
		}
		entries.push({ path: relative, kind: state.kind });
		if (state.kind === "file") {
			await assertDirectorySourceUnlinked(file);
		} else {
			for (const name of (await readdir(file)).sort()) {
				await visit(path.join(relative, name));
			}
		}
	};
	await visit("");
	return entries;
}

function assertBoundaryPaths(
	source: string,
	target: string,
	project: ProjectConfig
): void {
	if (
		source === project.rootDir ||
		target === project.rootDir ||
		!isWithinPath(project.rootDir, source) ||
		!isWithinPath(project.rootDir, target) ||
		isWithinPath(source, target) ||
		isWithinPath(target, source)
	) {
		throw new Error(
			"Directory roots must be distinct, non-nested descendants of the selected project."
		);
	}
	for (const file of [source, target]) {
		if (file.split(path.sep).some((part) => FORBIDDEN_SEGMENTS.has(part))) {
			throw new Error(
				"Directory movement cannot relocate metadata or dependency paths."
			);
		}
		for (const output of [
			project.compilerOptions.outDir,
			project.compilerOptions.declarationDir,
		]) {
			if (output && isWithinPath(output, file)) {
				throw new Error("Directory movement cannot relocate generated output.");
			}
		}
	}
}

async function configurationNames(directory: string): Promise<string[]> {
	try {
		return (await readdir(directory))
			.filter((name) => CONFIGURATION_NAME.test(name))
			.sort();
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return [];
		}
		throw error;
	}
}

async function inspectConfigurationBoundaries(
	project: ProjectConfig,
	roots: string[],
	observe: Observe
): Promise<ConfigurationBoundary[]> {
	const boundaries = new Map<string, ConfigurationBoundary>();
	for (const root of roots) {
		let directory = path.dirname(root);
		while (directory !== project.rootDir) {
			await observe(directory);
			const names = await configurationNames(directory);
			if (names.length > 0) {
				throw new Error(
					`Directory move crosses a nested configuration boundary: ${directory}`
				);
			}
			boundaries.set(directory, { directory, names });
			directory = path.dirname(directory);
		}
	}
	return [...boundaries.values()];
}

export async function inspectDirectoryDestination(
	source: string,
	target: string,
	observe: Observe
): Promise<boolean> {
	const sourceState = await observe(source);
	if (sourceState.kind !== "directory") {
		throw new Error("The selected source must be an existing real directory.");
	}
	const destination = await observe(target);
	const caseOnly = isSameDirectoryCaseOnlyRename(source, target);
	if (destination.kind === "absent") {
		return caseOnly;
	}
	if (
		caseOnly &&
		destination.kind === "directory" &&
		destination.identity === sourceState.identity
	) {
		const names = await readdir(path.dirname(source));
		if (
			names.includes(path.basename(source)) &&
			!names.includes(path.basename(target))
		) {
			return true;
		}
	}
	throw new Error(
		"The directory destination already exists; merging trees is unsupported."
	);
}

async function inspectMembership(
	project: ProjectConfig,
	files: DirectoryMovePathProof["files"],
	observe: Observe
): Promise<void> {
	const sources = new Set(project.files);
	if (files.some(({ from }) => !sources.has(from))) {
		throw new Error(
			"Every moved source must belong to the selected project membership."
		);
	}
	const reads = new Map<string, string | undefined>();
	const proposed = proposedSourceMembership(
		project.tsconfigPath,
		files.map(({ to }) => to),
		reads,
		new Set(files.map(({ from }) => from))
	);
	if (files.some(({ to }) => !proposed.has(to))) {
		throw new Error(
			"A directory destination is excluded by the selected TypeScript configuration."
		);
	}
	for (const [file, content] of reads) {
		const state = await observe(file, true);
		if (
			content === undefined
				? state.kind !== "absent"
				: state.hash !== hashPlannedContent(content)
		) {
			throw new Error(`Configuration changed during planning: ${file}`);
		}
	}
}

export async function inspectDirectoryMove(
	sourceInput: string,
	targetInput: string,
	project: ProjectConfig
): Promise<DirectoryMovePathProof> {
	const source = path.resolve(sourceInput);
	const target = path.resolve(targetInput);
	assertBoundaryPaths(source, target, project);
	const { observations, observe } = createFileSystemObserver();
	const caseOnly = await inspectDirectoryDestination(source, target, observe);
	const tree = await inspectDirectoryTree(source, observe);
	const files: DirectoryMovePathProof["files"] = [];
	const directories: string[] = [];
	for (const entry of tree) {
		if (
			entry.path.split(path.sep).some((part) => FORBIDDEN_SEGMENTS.has(part))
		) {
			throw new Error(`Unsupported metadata tree entry: ${entry.path}`);
		}
		if (entry.kind === "directory") {
			directories.push(entry.path);
			continue;
		}
		if (!TS_JS_EXTENSIONS.test(entry.path)) {
			throw new Error(`Unsupported non-source tree entry: ${entry.path}`);
		}
		const from = path.join(source, entry.path);
		const to = path.join(target, entry.path);
		await inspectSourcePathAncestry(from, project.rootDir, observe);
		if (!caseOnly) {
			await inspectSourcePathAncestry(to, project.rootDir, observe);
		}
		files.push({ from, to });
	}
	if (files.length === 0) {
		throw new Error("Directory movement requires a nonempty source tree.");
	}
	const sourcePackage = await observePackageBoundary(
		source,
		project.rootDir,
		observe
	);
	const targetPackage = await observePackageBoundary(
		target,
		project.rootDir,
		observe
	);
	if (
		sourcePackage.directory !== targetPackage.directory ||
		sourcePackage.manifest !== targetPackage.manifest
	) {
		throw new Error(
			"Source and destination must have the same nearest package boundary."
		);
	}
	const configurations = await inspectConfigurationBoundaries(
		project,
		[source, target],
		observe
	);
	await inspectMembership(project, files, observe);
	for (const name of NEXT_CONFIG_FILENAMES) {
		await observe(path.join(project.rootDir, name), true);
	}
	const generated = await createFrameworkGeneratedArtifactClassifier([
		project.tsconfigPath,
	]);
	if (
		files.some(
			({ from, to }) => generated.classify(from) ?? generated.classify(to)
		)
	) {
		throw new Error(
			"Directory movement cannot relocate framework-generated sources."
		);
	}
	return {
		source,
		target,
		files,
		directories,
		caseOnly,
		tree,
		configurations,
		filesystem: { observations: [...observations.values()] },
	};
}

export async function validateDirectoryMovePaths(
	proof: DirectoryMovePathProof
): Promise<void> {
	const stale = await validateFileSystemProof(proof.filesystem);
	if (stale) {
		throw new Error(`${stale.message} ${stale.file}`);
	}
	if (
		JSON.stringify(await inspectDirectoryTree(proof.source)) !==
		JSON.stringify(proof.tree)
	) {
		throw new Error("Directory tree membership changed after planning.");
	}
	for (const { directory, names } of proof.configurations) {
		if (
			JSON.stringify(await configurationNames(directory)) !==
			JSON.stringify(names)
		) {
			throw new Error(
				"Directory configuration boundary changed after planning."
			);
		}
	}
}
