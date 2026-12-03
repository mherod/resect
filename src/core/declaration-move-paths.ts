import { readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import type { ProjectConfig } from "../types.ts";
import {
	createFileSystemObserver,
	type FileSystemProof,
	inspectSourcePathAncestry,
} from "./filesystem-proof.ts";
import {
	createFrameworkGeneratedArtifactClassifier,
	NEXT_CONFIG_FILENAMES,
} from "./generated-artifacts.ts";
import type { ModuleMutationRefusal } from "./module-mutation-inventory.ts";
import { isWithinPath } from "./path-utils.ts";
import { includesProposedSource } from "./project-source-membership.ts";
import { hashPlannedContent } from "./text-changes.ts";

export interface DeclarationPathProof {
	filesystem: FileSystemProof;
	targetExists: boolean;
}

const SOURCE_EXTENSION = /\.(?:ts|tsx|mts)$/u;
const DECLARATION_EXTENSION = /\.d\.(?:ts|mts)$/u;
const FORBIDDEN_SEGMENTS = new Set([
	".git",
	".resect",
	"node_modules",
	".next",
]);
const ESM_MODULES = new Set([
	ts.ModuleKind.ES2015,
	ts.ModuleKind.ES2020,
	ts.ModuleKind.ES2022,
	ts.ModuleKind.ESNext,
	ts.ModuleKind.Preserve,
]);

function assertSourcePath(file: string, project: ProjectConfig): void {
	if (!(SOURCE_EXTENSION.test(file) && !DECLARATION_EXTENSION.test(file))) {
		throw new Error(
			"Declaration movement requires a TypeScript ESM source destination."
		);
	}
	if (file.split(path.sep).some((part) => FORBIDDEN_SEGMENTS.has(part))) {
		throw new Error(
			"Declaration movement cannot write metadata or generated dependency paths."
		);
	}
	for (const output of [
		project.compilerOptions.outDir,
		project.compilerOptions.declarationDir,
	]) {
		if (output && isWithinPath(output, file)) {
			throw new Error("Declaration movement cannot write generated output.");
		}
	}
}

function supportsEsm(
	file: string,
	project: ProjectConfig,
	packageText: string | undefined
): boolean {
	const module = project.compilerOptions.module;
	if (module !== undefined && ESM_MODULES.has(module)) {
		return true;
	}
	if (module !== ts.ModuleKind.Node16 && module !== ts.ModuleKind.NodeNext) {
		return false;
	}
	if (file.endsWith(".mts")) {
		return true;
	}
	if (!packageText) {
		return false;
	}
	const manifest: unknown = JSON.parse(packageText);
	return (
		typeof manifest === "object" &&
		manifest !== null &&
		"type" in manifest &&
		manifest.type === "module"
	);
}

/** Bind path/configuration facts separately from compiler-owned source identities. */
export async function proveDeclarationPaths(
	project: ProjectConfig,
	source: string,
	target: string
): Promise<{ proof?: DeclarationPathProof; error?: ModuleMutationRefusal }> {
	const { observations, observe } = createFileSystemObserver();
	const packageFor = async (file: string) => {
		let directory = path.dirname(file);
		for (;;) {
			const manifest = path.join(directory, "package.json");
			const state = await observe(manifest, true);
			if (state.kind !== "absent") {
				if (state.kind !== "file") {
					throw new Error(`Unsupported package manifest: ${manifest}`);
				}
				const text = await readFile(manifest, "utf8");
				if (hashPlannedContent(text) !== state.hash) {
					throw new Error(`Package changed during planning: ${manifest}`);
				}
				JSON.parse(text);
				return { directory, manifest, text };
			}
			const parent = path.dirname(directory);
			if (parent === directory) {
				return {
					directory: project.rootDir,
					manifest: undefined,
					text: undefined,
				};
			}
			directory = parent;
		}
	};

	try {
		assertSourcePath(source, project);
		assertSourcePath(target, project);
		if (source.toLowerCase() === target.toLowerCase()) {
			throw new Error(
				"Source and destination must be distinct, without case-only identity ambiguity."
			);
		}
		const sourcePackage = await packageFor(source);
		const targetPackage = await packageFor(target);
		if (
			sourcePackage.directory !== targetPackage.directory ||
			sourcePackage.manifest !== targetPackage.manifest
		) {
			throw new Error(
				"Source and destination must have the same nearest package boundary."
			);
		}
		if (
			!(
				supportsEsm(source, project, sourcePackage.text) &&
				supportsEsm(target, project, targetPackage.text)
			)
		) {
			throw new Error(
				"Source and destination must preserve ESM module semantics."
			);
		}
		await inspectSourcePathAncestry(source, sourcePackage.directory, observe);
		await inspectSourcePathAncestry(target, targetPackage.directory, observe);
		if (observations.get(source)?.kind !== "file") {
			throw new Error("Selected source does not exist.");
		}
		if (
			observations.get(source)?.identity === observations.get(target)?.identity
		) {
			throw new Error(
				"Source and destination refer to the same file identity."
			);
		}
		if (!project.files.includes(source)) {
			throw new Error("Selected source is outside the configured project.");
		}
		const reads = new Map<string, string | undefined>();
		if (!includesProposedSource(project.tsconfigPath, target, reads)) {
			throw new Error(
				"Destination is excluded by the selected TypeScript configuration."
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
		for (const name of NEXT_CONFIG_FILENAMES) {
			await observe(path.join(project.rootDir, name), true);
		}
		const generated = await createFrameworkGeneratedArtifactClassifier([
			project.tsconfigPath,
		]);
		if (generated.classify(source) || generated.classify(target)) {
			throw new Error(
				"Declaration movement cannot write framework-generated source files."
			);
		}
		return {
			proof: {
				filesystem: { observations: [...observations.values()] },
				targetExists: observations.get(target)?.kind === "file",
			},
		};
	} catch (error) {
		return {
			error: {
				file: target,
				code: "InvalidScope",
				message: error instanceof Error ? error.message : String(error),
			},
		};
	}
}

/** Changed consumers need the same physical-path proof as the selected modules. */
export async function proveDeclarationConsumerPaths(
	project: ProjectConfig,
	files: Iterable<string>,
	proof: FileSystemProof
): Promise<ModuleMutationRefusal | undefined> {
	const { observations, observe } = createFileSystemObserver(proof);
	for (const file of files) {
		try {
			await inspectSourcePathAncestry(file, project.rootDir, observe);
			if (observations.get(file)?.kind !== "file") {
				throw new Error(
					"An affected consumer must remain an existing source file."
				);
			}
		} catch (error) {
			return {
				file,
				code: "IncompleteCoverage",
				message: error instanceof Error ? error.message : String(error),
			};
		}
	}
	proof.observations = [...observations.values()];
	return undefined;
}
