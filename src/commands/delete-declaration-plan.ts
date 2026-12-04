import path from "node:path";
import { planDeclarationDeletion } from "../core/declaration-deletion.ts";
import { evaluateDeclarationEntrypoints } from "../core/export-liveness.ts";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
	mergeModuleMutationInputs,
	outsideModuleInputs,
} from "../core/module-mutation-inventory.ts";
import { normalizePath } from "../core/resolver.ts";
import { hashPlannedContent } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import type { DeleteDeclarationResult } from "./delete-declaration.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";

export type DeleteDeclarationPlan = ModuleMutationPlan<DeleteDeclarationResult>;

function deletionDetails(
	file: string,
	position: number
): Omit<
	DeleteDeclarationResult,
	"success" | "edits" | "updatedReferences" | "errors"
> {
	return {
		selectedDeclaration: { file, position },
		coverage: { complete: false, scannedFiles: 0 },
		references: [],
		protection: {
			exported: false,
			checked: false,
			packageEntrypoint: false,
			packageBinEntrypoint: false,
			conventionEntrypoint: false,
			traceReasons: [],
		},
	};
}

export function refusedDeclarationDeletion(
	file: string,
	position: number,
	errors: ModuleMutationRefusal[]
): DeleteDeclarationPlan {
	return refuseModuleMutation(deletionDetails(file, position), errors);
}

export async function planDeleteDeclaration(
	file: string,
	position: number,
	project: ProjectConfig,
	entrypointGlobs?: readonly string[]
): Promise<DeleteDeclarationPlan> {
	const source = normalizePath(path.resolve(file));
	const details = deletionDetails(source, position);
	const failed = (errors: ModuleMutationRefusal[]) =>
		refuseModuleMutation(details, errors);
	if (
		!/\.(?:[cm]?ts|tsx)$/u.test(source) ||
		/\.d\.[cm]?ts$/u.test(source) ||
		!project.files.map(normalizePath).includes(source)
	) {
		return failed([
			{
				file: source,
				code: "InvalidScope",
				message:
					"Select an executable TypeScript source in the selected project.",
			},
		]);
	}
	try {
		const observer = createFileSystemObserver();
		await inspectSourcePathAncestry(source, project.rootDir, observer.observe);
		const inventory = await buildModuleMutationInventory(
			project,
			"declaration deletion"
		);
		details.coverage.scannedFiles = inventory.sources.size;
		const coverageErrors = [
			...inventory.errors,
			...outsideModuleInputs(inventory),
		];
		if (coverageErrors.length) {
			return failed(coverageErrors);
		}
		const content = await getRuntime().fs.readFile(source);
		if (hashPlannedContent(content) !== inventory.sources.get(source)?.hash) {
			return failed([
				{
					file: source,
					code: "StaleSource",
					message: "Selected source changed during deletion planning.",
				},
			]);
		}
		const deletion = planDeclarationDeletion(
			source,
			content,
			position,
			project.compilerOptions,
			project.rootDir
		);
		details.selectedDeclaration = {
			...details.selectedDeclaration,
			...deletion.selection,
		};
		details.references = deletion.references;
		const { proof, ...protection } = await evaluateDeclarationEntrypoints(
			source,
			project,
			entrypointGlobs
		);
		details.protection = {
			...protection,
			checked: true,
			exported: deletion.exported,
		};
		details.coverage.complete = protection.traceReasons.length === 0;
		if (deletion.error || !deletion.selection) {
			return failed([
				{
					file: source,
					...(deletion.error ?? {
						code: "UnsupportedTarget",
						message: "No supported declaration was selected.",
					}),
				},
			]);
		}
		// A malformed consumer can name a private binding even though it is not
		// part of the module's public identity. Retain that attempted reference.
		for (const usage of inventory.consumers.get(source) ?? []) {
			for (const binding of usage.bindings) {
				if (binding.imported === deletion.selection.name) {
					details.references.push({
						file: usage.file,
						start: binding.start,
						end: binding.end,
						documentation: false,
					});
				}
			}
		}
		if (
			details.references.length ||
			protection.packageEntrypoint ||
			protection.packageBinEntrypoint ||
			protection.conventionEntrypoint ||
			protection.traceReasons.length
		) {
			return failed([
				{
					file: source,
					code: protection.traceReasons.length
						? "IncompleteCoverage"
						: "UnsupportedTarget",
					message:
						protection.traceReasons[0] ??
						(details.references.length
							? "A remaining consumer names the selected declaration."
							: "The selected source is a protected entrypoint."),
				},
			]);
		}
		const result: DeleteDeclarationResult = {
			success: true,
			...details,
			edits: [],
			updatedReferences: [],
			errors: [],
		};
		const planned = await composeModuleMutationPlan(
			project,
			inventory,
			result,
			[source],
			{
				oldName: deletion.selection.name,
				newName: "",
				operation: "declaration deletion",
			},
			() => ({ changes: deletion.changes }),
			{
				scope: {
					filesystem: { observations: [...observer.observations.values()] },
				},
			}
		);
		if (!(planned.result.success && planned.inputs && planned.scope)) {
			return planned;
		}
		const inputs = mergeModuleMutationInputs(
			planned.inputs,
			deletion.inputs ?? [],
			"declaration deletion"
		);
		if (!Array.isArray(inputs)) {
			return failed([inputs]);
		}
		planned.inputs = inputs;
		planned.scope.compilerContext = deletion.compilerContext;
		planned.scope.declarationEntrypoints = proof;
		return planned;
	} catch (error) {
		return failed([
			{
				file: source,
				code: "InvalidSource",
				message: error instanceof Error ? error.message : String(error),
			},
		]);
	}
}
