import path from "node:path";
import {
	assertDirectorySourceUnlinked,
	type DirectoryMovePathProof,
	inspectDirectoryMove,
	validateDirectoryMovePaths,
} from "../core/directory-move-paths.ts";
import {
	type DeclarationEntrypointProof,
	evaluateSourceEntrypoints,
} from "../core/export-liveness.ts";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationInventory,
	type ModuleMutationRefusal,
	type ModuleMutationResolution,
	moduleMutationProof,
	outsideModuleInputs,
	scanModuleMutationEdges,
	validateModuleMutationInputs,
} from "../core/module-mutation-inventory.ts";
import { loadProjectDirect } from "../core/project.ts";
import { createResolutionContext, normalizePath } from "../core/resolver.ts";
import { createSourceFileFromText } from "../core/source-file.ts";
import { hashPlannedContent } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import {
	type ModuleMutationPlan,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";
import type {
	DirectoryMovePreferences,
	MoveDirectoryResult,
} from "./move-directory-types.ts";
import { MoveSession } from "./move-session.ts";
import { buildMoveGraph } from "./move-workspace.ts";
import { createCompactStructuredEdit } from "./mutation-planning.ts";

export interface MoveDirectoryPlan
	extends ModuleMutationPlan<MoveDirectoryResult> {
	paths?: DirectoryMovePathProof;
	entrypoints?: DeclarationEntrypointProof[];
}

export function refusedDirectoryMove(
	source: string,
	target: string,
	errors: ModuleMutationRefusal[]
): MoveDirectoryPlan {
	return refuseModuleMutation(
		{
			movedDirectory: { from: source, to: target },
			movedFiles: [],
			directories: [],
			coverage: { complete: false, scannedFiles: 0 },
		},
		errors
	);
}

function matchingResolution(
	before: ModuleMutationResolution,
	after: ModuleMutationResolution | undefined,
	translate: (file: string) => string
): boolean {
	return (
		before.kind === after?.kind &&
		before.type === after.type &&
		before.typeOnly === after.typeOnly &&
		before.identity === after.identity &&
		(before.target ? translate(before.target) : undefined) === after.target
	);
}

async function consolidateDirectoryPlan(
	project: ProjectConfig,
	inventory: ModuleMutationInventory,
	paths: DirectoryMovePathProof,
	session: MoveSession,
	entrypoints: DeclarationEntrypointProof[]
): Promise<MoveDirectoryPlan> {
	const proof = moduleMutationProof(project, inventory, "directory movement");
	const plannedResolutions: ModuleMutationResolution[] = [];
	const observer = createFileSystemObserver(paths.filesystem);
	const plan: MoveDirectoryPlan = {
		...proof,
		paths,
		entrypoints,
		writes: [],
		result: {
			success: true,
			movedDirectory: { from: paths.source, to: paths.target },
			movedFiles: paths.files,
			directories: paths.directories,
			coverage: { complete: true, scannedFiles: inventory.sources.size },
			edits: [],
			updatedReferences: [],
			errors: [],
		},
	};
	proof.scope.createdSources = paths.files.map(({ to }) => to);
	proof.scope.removedSources = paths.files.map(({ from }) => from);
	proof.scope.plannedResolutions = plannedResolutions;
	const resolution = createResolutionContext(project, session.resolutionHost);
	for (const source of inventory.sources.values()) {
		await inspectSourcePathAncestry(
			source.file,
			project.rootDir,
			observer.observe
		);
		await assertDirectorySourceUnlinked(source.file);
		const file = session.translateBeforeFile(source.file);
		const original = await getRuntime().fs.readFile(source.file);
		if (hashPlannedContent(original) !== source.hash) {
			throw new Error(
				`Source changed during directory planning: ${source.file}`
			);
		}
		const content = await session.context.readFile(file);
		const parsed = createSourceFileFromText(file, content);
		const final = scanModuleMutationEdges(parsed, project, resolution);
		if (final.error) {
			throw new Error(final.error.message);
		}
		if (
			final.resolutions.length !== source.resolutions.length ||
			source.resolutions.some(
				(before, index) =>
					!matchingResolution(
						before,
						final.resolutions[index],
						session.translateBeforeFile
					)
			)
		) {
			throw new Error(
				`Final module references do not preserve their original identities: ${file}`
			);
		}
		plannedResolutions.push(...final.resolutions);
		const edit = createCompactStructuredEdit(file, original, content);
		if (!edit) {
			continue;
		}
		plan.result.edits.push(edit);
		plan.writes.push({
			file,
			expectedHash: source.hash,
			source: true,
			errorIndex: 0,
		});
		let usageIndex = 0;
		for (const [index, before] of source.resolutions.entries()) {
			const usage =
				before.kind === "resolved" ? source.usages[usageIndex++] : undefined;
			const after = final.resolutions[index];
			if (after && before.specifier !== after.specifier) {
				plan.result.updatedReferences.push({
					file,
					line: usage?.line ?? edit.line,
					oldSpecifier: before.specifier,
					newSpecifier: after.specifier,
				});
			}
		}
	}
	paths.filesystem.observations = [...observer.observations.values()];
	return plan;
}

export async function planMoveDirectory(
	sourceInput: string,
	targetInput: string,
	project: ProjectConfig,
	preferences: DirectoryMovePreferences = {}
): Promise<MoveDirectoryPlan> {
	const source = normalizePath(path.resolve(sourceInput));
	const target = normalizePath(path.resolve(targetInput));
	try {
		const paths = await inspectDirectoryMove(source, target, project);
		const inventory = await buildModuleMutationInventory(
			project,
			"directory movement"
		);
		const errors = [...inventory.errors, ...outsideModuleInputs(inventory)];
		if (errors.length) {
			return refusedDirectoryMove(source, target, errors);
		}
		const protection = await evaluateSourceEntrypoints(
			paths.files.map(({ from }) => from),
			project,
			source
		);
		if (
			protection.some(
				(entry) =>
					entry.packageEntrypoint ||
					entry.packageBinEntrypoint ||
					entry.conventionEntrypoint ||
					entry.traceReasons.length
			)
		) {
			throw new Error(
				protection.flatMap((entry) => entry.traceReasons)[0] ??
					"The moved tree contains a protected entrypoint."
			);
		}
		const session = new MoveSession(
			project,
			await buildMoveGraph(project, []),
			true,
			undefined,
			[],
			paths.files.map(({ to }) => to)
		);
		for (const { from, to } of paths.files) {
			const moved = await session.move(from, to, preferences);
			if (!moved.success) {
				return refusedDirectoryMove(
					source,
					target,
					moved.errors.map((error) => ({
						file: error.file,
						message: error.message,
						code: "UnsupportedTarget",
					}))
				);
			}
		}
		const plan = await consolidateDirectoryPlan(
			project,
			inventory,
			paths,
			session,
			protection.map(({ proof }) => proof)
		);
		await validateDirectoryMovePlan(plan);
		return plan;
	} catch (error) {
		return refusedDirectoryMove(source, target, [
			{
				file: source,
				code: "IncompleteCoverage",
				message: error instanceof Error ? error.message : String(error),
			},
		]);
	}
}

export async function validateDirectoryMovePlan(
	plan: MoveDirectoryPlan
): Promise<void> {
	if (!(plan.paths && plan.inputs && plan.scope && plan.entrypoints)) {
		throw new Error(
			"Directory movement requires a complete tree and source proof."
		);
	}
	await validateDirectoryMovePaths(plan.paths);
	for (const input of plan.inputs) {
		await assertDirectorySourceUnlinked(input.file);
	}
	const stale = await validateModuleMutationInputs(plan.inputs, plan.scope);
	if (stale) {
		throw new Error(`${stale.message} ${stale.file}`);
	}
	const current = await evaluateSourceEntrypoints(
		plan.entrypoints.map(({ file }) => file),
		loadProjectDirect(plan.scope.tsconfigPath),
		plan.paths.source
	);
	if (
		current.some(
			({ proof }, index) =>
				proof.fingerprint !== plan.entrypoints?.[index]?.fingerprint
		)
	) {
		throw new Error("Entrypoint protection changed after directory planning.");
	}
}
