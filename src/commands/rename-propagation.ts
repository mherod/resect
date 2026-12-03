import path from "node:path";
import { isAnalysisWorkerContext } from "../core/analysis-context.ts";
import { planModuleBindingRename } from "../core/lexical-rename.ts";
import { MUTATION_SYNTAX_BATCH_SIZE } from "../core/project-scale.ts";
import {
	buildPropagationInventory,
	type PropagationRefusal,
} from "../core/rename-propagation-inventory.ts";
import { planPropagationRequests } from "../core/rename-propagation-plan.ts";
import { normalizePath } from "../core/resolver.ts";
import { applyTextChanges, hashPlannedContent } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import { createCompactStructuredEdit } from "./mutation-planning.ts";
import type { RenamePlan } from "./rename.ts";

export function refusedPropagationPlan(
	file: string,
	oldName: string,
	newName: string,
	errors: PropagationRefusal[]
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
	const fail = (errors: PropagationRefusal[]) =>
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
	const inventory = await buildPropagationInventory(project);
	const requests = planPropagationRequests(inventory, file, oldName, newName);
	if (requests.errors.length > 0) {
		return fail(requests.errors);
	}
	const plan: RenamePlan = {
		result: {
			success: true,
			renamedSymbol: { file, oldName, newName, propagate: true },
			edits: [],
			updatedReferences: [],
			errors: [],
		},
		writes: [],
		inputs: [...inventory.sources.values()].map((source) => ({
			file: source.file,
			expectedHash: source.hash,
		})),
		scope: {
			tsconfigPath: project.tsconfigPath,
			configSnapshot: inventory.configSnapshot,
			resolutions: inventory.resolutions,
		},
	};
	let parsed = 0;
	for (const [target, request] of [...requests.files].sort(([left], [right]) =>
		left.localeCompare(right)
	)) {
		if (
			isAnalysisWorkerContext() &&
			typeof Bun !== "undefined" &&
			parsed++ % MUTATION_SYNTAX_BATCH_SIZE === 0
		) {
			Bun.gc(true);
		}
		let content: string;
		try {
			content = await getRuntime().fs.readFile(target);
		} catch (error) {
			return fail([
				{
					file: target,
					code: "StaleSource",
					message: error instanceof Error ? error.message : String(error),
				},
			]);
		}
		const hash = inventory.sources.get(target)?.hash;
		if (hashPlannedContent(content) !== hash) {
			return fail([
				{
					file: target,
					code: "StaleSource",
					message: "Source changed during propagation planning.",
				},
			]);
		}
		const binding = planModuleBindingRename(
			target,
			content,
			oldName,
			newName,
			project.compilerOptions,
			request
		);
		if (binding.error) {
			return fail([{ file: target, ...binding.error }]);
		}
		const edit = createCompactStructuredEdit(
			target,
			content,
			applyTextChanges(content, binding.changes)
		);
		if (edit) {
			plan.result.edits.push(edit);
			plan.result.updatedReferences.push(
				...binding.changes.map((change) => ({
					file: target,
					line: content.slice(0, change.start).split("\n").length,
					oldSpecifier: oldName,
					newSpecifier: newName,
				}))
			);
			plan.writes.push({
				file: target,
				expectedHash: hash,
				source: true,
				errorIndex: 0,
			});
		}
	}
	return plan;
}
