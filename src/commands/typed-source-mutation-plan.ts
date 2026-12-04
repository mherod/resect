import path from "node:path";
import type ts from "typescript";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
} from "../core/module-mutation-inventory.ts";
import { normalizePath } from "../core/resolver.ts";
import { hashPlannedContent } from "../core/text-changes.ts";
import type { TypedSourcePlan } from "../core/typed-source-plan.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
	type ModuleMutationResult,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";

interface TypedSourceAdapter<Selection, Details extends object> {
	operation: string;
	oldName: string;
	emptyMessage: string;
	analyze: (
		file: string,
		content: string,
		start: number,
		end: number,
		name: string,
		options: ts.CompilerOptions,
		root: string
	) => TypedSourcePlan<Selection>;
	details: (
		file: string,
		name: string,
		start: number,
		end: number,
		selection?: Selection
	) => Details;
}

/** Statement and type extraction share source coverage, physical/compiler input
 * proofs and compact write composition. The adapter owns only its selected AST. */
export function createTypedSourceMutationPlanner<
	Selection,
	Details extends object,
>(adapter: TypedSourceAdapter<Selection, Details>) {
	type Result = Details &
		ModuleMutationResult & { errors: ModuleMutationRefusal[] };
	const refuse = (
		file: string,
		name: string,
		start: number,
		end: number,
		errors: ModuleMutationRefusal[]
	): ModuleMutationPlan<Result> =>
		refuseModuleMutation(adapter.details(file, name, start, end), errors);
	const plan = async (
		file: string,
		name: string,
		start: number,
		end: number,
		project: ProjectConfig
	): Promise<ModuleMutationPlan<Result>> => {
		const source = normalizePath(path.resolve(file));
		const failed = (errors: ModuleMutationRefusal[]) =>
			refuse(source, name, start, end, errors);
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
			await inspectSourcePathAncestry(
				source,
				project.rootDir,
				observer.observe
			);
			const inventory = await buildModuleMutationInventory(
				project,
				adapter.operation
			);
			if (inventory.errors.length > 0) {
				return failed(inventory.errors);
			}
			const content = await getRuntime().fs.readFile(source);
			if (hashPlannedContent(content) !== inventory.sources.get(source)?.hash) {
				return failed([
					{
						file: source,
						code: "StaleSource",
						message: "Selected source changed during extraction planning.",
					},
				]);
			}
			const extracted = adapter.analyze(
				source,
				content,
				start,
				end,
				name,
				project.compilerOptions,
				project.rootDir
			);
			if (extracted.error || !extracted.selection) {
				return failed([
					{
						file: source,
						...(extracted.error ?? {
							code: "UnsupportedTarget",
							message: adapter.emptyMessage,
						}),
					},
				]);
			}
			const result: Result = {
				success: true,
				...adapter.details(source, name, start, end, extracted.selection),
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
					oldName: adapter.oldName,
					newName: name,
					operation: adapter.operation,
				},
				() => ({ changes: extracted.changes }),
				{
					scope: {
						filesystem: { observations: [...observer.observations.values()] },
					},
				}
			);
			if (!(planned.result.success && planned.inputs && planned.scope)) {
				return planned;
			}
			const inputs = new Map(
				planned.inputs.map((input) => [input.file, input])
			);
			for (const input of extracted.inputs ?? []) {
				const previous = inputs.get(input.file);
				if (previous && previous.expectedHash !== input.expectedHash) {
					return failed([
						{
							file: input.file,
							code: "StaleSource",
							message: "A typed dependency changed during extraction planning.",
						},
					]);
				}
				inputs.set(input.file, input);
			}
			planned.inputs = [...inputs.values()];
			planned.scope.compilerContext = extracted.compilerContext;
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
	};
	return { plan, refuse };
}
