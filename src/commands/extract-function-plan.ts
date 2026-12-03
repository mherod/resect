import path from "node:path";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import { planFunctionExtraction } from "../core/function-extraction.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
} from "../core/module-mutation-inventory.ts";
import { normalizePath } from "../core/resolver.ts";
import { hashPlannedContent } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import type { ExtractFunctionResult } from "./extract-function.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";

export type ExtractFunctionPlan = ModuleMutationPlan<ExtractFunctionResult>;

export function refusedFunctionExtraction(
	file: string,
	name: string,
	start: number,
	end: number,
	errors: ModuleMutationRefusal[]
): ExtractFunctionPlan {
	return refuseModuleMutation(
		{ extractedFunction: { file, name, start, end } },
		errors
	);
}

export async function planExtractFunction(
	file: string,
	name: string,
	start: number,
	end: number,
	project: ProjectConfig
): Promise<ExtractFunctionPlan> {
	const source = normalizePath(path.resolve(file));
	const refuse = (errors: ModuleMutationRefusal[]) =>
		refusedFunctionExtraction(source, name, start, end, errors);
	if (
		!/\.(?:[cm]?ts|tsx)$/u.test(source) ||
		/\.d\.[cm]?ts$/u.test(source) ||
		!project.files.map(normalizePath).includes(source)
	) {
		return refuse([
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
			"statement extraction"
		);
		if (inventory.errors.length > 0) {
			return refuse(inventory.errors);
		}
		const content = await getRuntime().fs.readFile(source);
		if (hashPlannedContent(content) !== inventory.sources.get(source)?.hash) {
			return refuse([
				{
					file: source,
					code: "StaleSource",
					message: "Selected source changed during extraction planning.",
				},
			]);
		}
		const extracted = planFunctionExtraction(
			source,
			content,
			start,
			end,
			name,
			project.compilerOptions,
			project.rootDir
		);
		if (extracted.error || !extracted.selection) {
			return refuse([
				{
					file: source,
					...(extracted.error ?? {
						code: "UnsupportedTarget",
						message: "No supported statement extraction was produced.",
					}),
				},
			]);
		}
		const result: ExtractFunctionResult = {
			success: true,
			extractedFunction: { file: source, ...extracted.selection },
			edits: [],
			updatedReferences: [],
			errors: [],
		};
		const plan = await composeModuleMutationPlan(
			project,
			inventory,
			result,
			[source],
			{
				oldName: "selected statements",
				newName: name,
				operation: "statement extraction",
			},
			() => ({ changes: extracted.changes }),
			{
				scope: {
					filesystem: { observations: [...observer.observations.values()] },
				},
			}
		);
		if (!(plan.result.success && plan.inputs && plan.scope)) {
			return plan;
		}
		const inputs = new Map(plan.inputs.map((input) => [input.file, input]));
		for (const input of extracted.inputs ?? []) {
			const existing = inputs.get(input.file);
			if (existing && existing.expectedHash !== input.expectedHash) {
				return refuse([
					{
						file: input.file,
						code: "StaleSource",
						message: "A typed dependency changed during extraction planning.",
					},
				]);
			}
			inputs.set(input.file, input);
		}
		plan.inputs = [...inputs.values()];
		plan.scope.compilerContext = extracted.compilerContext;
		return plan;
	} catch (error) {
		return refuse([
			{
				file: source,
				code: "InvalidSource",
				message: error instanceof Error ? error.message : String(error),
			},
		]);
	}
}
