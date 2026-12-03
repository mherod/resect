import { isAnalysisWorkerContext } from "../core/analysis-context.ts";
import { observeFileSystem } from "../core/filesystem-proof.ts";
import type { RenameRefusal } from "../core/lexical-rename.ts";
import type {
	ModuleMutationInput,
	ModuleMutationInventory,
	ModuleMutationRefusal,
	ModuleMutationScope,
} from "../core/module-mutation-inventory.ts";
import { MUTATION_SYNTAX_BATCH_SIZE } from "../core/project-scale.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	type StructuredEdit,
	type TextChange,
} from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { UpdatedReference } from "../types/move.ts";
import type { ProjectConfig } from "../types.ts";
import { createCompactStructuredEdit } from "./mutation-planning.ts";

export interface ModuleMutationResult {
	success: boolean;
	edits: StructuredEdit[];
	updatedReferences: UpdatedReference[];
	errors: { file: string; message: string; code?: RenameRefusal["code"] }[];
}

export interface ModuleMutationPlan<Result extends ModuleMutationResult> {
	result: Result;
	inputs?: ModuleMutationInput[];
	scope?: ModuleMutationScope;
	writes: {
		file: string;
		content?: string;
		expectedHash?: string;
		expectedAbsent?: boolean;
		source: boolean;
		errorIndex: number;
	}[];
}

/** Refusals preserve operation metadata while discarding every planned effect. */
export function refuseModuleMutation<Details extends object>(
	details: Details,
	errors: ModuleMutationRefusal[]
): ModuleMutationPlan<
	Details & ModuleMutationResult & { errors: ModuleMutationRefusal[] }
> {
	return {
		result: {
			...details,
			success: false,
			edits: [],
			updatedReferences: [],
			errors,
		},
		writes: [],
	};
}

/** Compose plain compact writes from one disposed per-file planner at a time.
 * A refusal discards the entire edit set, including already-planned files. */
export async function composeModuleMutationPlan<
	Result extends ModuleMutationResult,
>(
	project: ProjectConfig,
	inventory: ModuleMutationInventory,
	result: Result,
	files: Iterable<string>,
	names: { oldName: string; newName: string; operation: string },
	planFile: (
		file: string,
		content: string
	) => {
		changes: TextChange[];
		error?: RenameRefusal;
		references?: UpdatedReference[];
	},
	options: {
		createdFiles?: ReadonlySet<string>;
		scope?: Pick<
			ModuleMutationScope,
			"filesystem" | "createdSources" | "plannedResolutions"
		>;
	} = {}
): Promise<ModuleMutationPlan<Result>> {
	const fail = (error: ModuleMutationRefusal): ModuleMutationPlan<Result> =>
		refuseModuleMutation(result, [error]);
	const plan: ModuleMutationPlan<Result> = {
		result,
		writes: [],
		inputs: [...inventory.sources.values()].map((source) => ({
			file: source.file,
			expectedHash: source.hash,
		})),
		scope: {
			...options.scope,
			tsconfigPath: project.tsconfigPath,
			configSnapshot: inventory.configSnapshot,
			resolutions: inventory.resolutions,
			...(names.operation === "propagation"
				? {}
				: { operation: names.operation }),
		},
	};
	let parsed = 0;
	for (const target of [...files].sort((left, right) =>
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
		const created = options.createdFiles?.has(target) === true;
		try {
			if (created) {
				if (
					!options.scope?.filesystem?.observations.some(
						(entry) => entry.file === target && entry.kind === "absent"
					) ||
					(await observeFileSystem(target)).kind !== "absent"
				) {
					return fail({
						file: target,
						code: "StaleSource",
						message: "A new source requires its proven, unchanged absence.",
					});
				}
				content = "";
			} else {
				content = await getRuntime().fs.readFile(target);
			}
		} catch (error) {
			return fail({
				file: target,
				code: "StaleSource",
				message: error instanceof Error ? error.message : String(error),
			});
		}
		const hash = inventory.sources.get(target)?.hash;
		if (!created && hashPlannedContent(content) !== hash) {
			return fail({
				file: target,
				code: "StaleSource",
				message: `Source changed during ${names.operation} planning.`,
			});
		}
		const binding = planFile(target, content);
		if (binding.error) {
			return fail({ file: target, ...binding.error });
		}
		const edit = createCompactStructuredEdit(
			target,
			content,
			applyTextChanges(content, binding.changes)
		);
		if (edit) {
			plan.result.edits.push(edit);
			plan.result.updatedReferences.push(
				...(binding.references ??
					binding.changes.map((change) => ({
						file: target,
						line: content.slice(0, change.start).split("\n").length,
						oldSpecifier: names.oldName,
						newSpecifier: names.newName,
					})))
			);
			plan.writes.push({
				file: target,
				expectedHash: hash,
				...(created ? { expectedAbsent: true } : {}),
				source: !created,
				errorIndex: 0,
			});
		}
	}
	return plan;
}
