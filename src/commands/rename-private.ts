import {
	assertSingleLinkSource,
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	mergeModuleMutationInputs,
} from "../core/module-mutation-inventory.ts";
import { planPrivateMemberRename } from "../core/private-member-rename.ts";
import { hashPlannedContent } from "../core/text-changes.ts";
import type { ProjectConfig } from "../types.ts";
import {
	composeModuleMutationPlan,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";
import type { RenamePlan, RenameResult } from "./rename.ts";

/** Member semantics stay in core; this adapter composes existing coverage,
 * freshness and compact-write owners for the ordinary rename executor. */
export async function planRenamePrivateMember(
	file: string,
	content: string,
	oldName: string,
	newName: string,
	position: number,
	project: ProjectConfig
): Promise<RenamePlan> {
	const details = { renamedSymbol: { file, oldName, newName, position } };
	try {
		const inventory = await buildModuleMutationInventory(
			project,
			"private-member rename"
		);
		if (inventory.errors.length) {
			return refuseModuleMutation(details, inventory.errors);
		}
		if (inventory.sources.get(file)?.hash !== hashPlannedContent(content)) {
			return refuseModuleMutation(details, [
				{
					file,
					code: "StaleSource",
					message:
						"The selected source changed during private-member planning.",
				},
			]);
		}
		const observer = createFileSystemObserver();
		for (const source of inventory.sources.keys()) {
			await inspectSourcePathAncestry(
				source,
				project.rootDir,
				observer.observe
			);
			await assertSingleLinkSource(source);
		}
		const analyzed = planPrivateMemberRename(
			file,
			content,
			position,
			oldName,
			newName,
			project.compilerOptions,
			project.rootDir,
			[...inventory.sources.keys()]
		);
		if (analyzed.error) {
			return refuseModuleMutation(details, [{ file, ...analyzed.error }]);
		}
		const plan = await composeModuleMutationPlan<RenameResult>(
			project,
			inventory,
			{
				...details,
				success: true,
				edits: [],
				updatedReferences: [],
				errors: [],
			},
			analyzed.changes.keys(),
			{ oldName, newName, operation: "private-member rename" },
			(source) => ({ changes: analyzed.changes.get(source) ?? [] }),
			{
				scope: {
					filesystem: {
						observations: [...observer.observations.values()],
						singleLinkFiles: [...inventory.sources.keys()],
					},
				},
			}
		);
		if (!(plan.result.success && plan.inputs && plan.scope)) {
			return plan;
		}
		const inputs = mergeModuleMutationInputs(
			plan.inputs,
			analyzed.inputs ?? [],
			"private-member rename"
		);
		if (!Array.isArray(inputs)) {
			return refuseModuleMutation(details, [inputs]);
		}
		plan.inputs = inputs;
		plan.scope.compilerContext = analyzed.compilerContext;
		return plan;
	} catch (error) {
		return refuseModuleMutation(details, [
			{
				file,
				code: "InvalidSource",
				message: error instanceof Error ? error.message : String(error),
			},
		]);
	}
}
