import path from "node:path";
import { planModuleBindingRename } from "../core/lexical-rename.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
} from "../core/module-mutation-inventory.ts";
import { planPropagationRequests } from "../core/rename-propagation-plan.ts";
import { normalizePath } from "../core/resolver.ts";
import type { ProjectConfig } from "../types.ts";
import { composeModuleMutationPlan } from "./module-mutation-plan.ts";
import type { RenamePlan } from "./rename.ts";

export function refusedPropagationPlan(
	file: string,
	oldName: string,
	newName: string,
	errors: ModuleMutationRefusal[]
): RenamePlan {
	return {
		result: {
			success: false,
			renamedSymbol: { file, oldName, newName, propagate: true },
			edits: [],
			updatedReferences: [],
			errors,
		},
		writes: [],
	};
}

/** Compose the complete module graph and bounded per-file semantic plans before
 * returning any write. No compiler objects or whole source buffers escape. */
export async function planRenamePropagation(
	filePath: string,
	oldName: string,
	newName: string,
	project: ProjectConfig
): Promise<RenamePlan> {
	const file = normalizePath(path.resolve(filePath));
	const fail = (errors: ModuleMutationRefusal[]) =>
		refusedPropagationPlan(file, oldName, newName, errors);
	if (!project.files.some((candidate) => normalizePath(candidate) === file)) {
		return fail([
			{
				file,
				code: "InvalidScope",
				message: "The selected file is not included in this project.",
			},
		]);
	}
	const inventory = await buildModuleMutationInventory(project);
	const requests = planPropagationRequests(inventory, file, oldName, newName);
	if (requests.errors.length > 0) {
		return fail(requests.errors);
	}
	return composeModuleMutationPlan(
		project,
		inventory,
		{
			success: true,
			renamedSymbol: { file, oldName, newName, propagate: true },
			edits: [],
			updatedReferences: [],
			errors: [],
		},
		requests.files.keys(),
		{ oldName, newName, operation: "propagation" },
		(target, content) =>
			planModuleBindingRename(
				target,
				content,
				oldName,
				newName,
				project.compilerOptions,
				requests.files.get(target) ?? { changes: [] }
			)
	);
}
