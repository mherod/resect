import path from "node:path";
import type ts from "typescript";
import {
	assertSingleLinkSource,
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
	mergeModuleMutationInputs,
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

interface TypedSelectionAdapter<Input, Selection, Details extends object> {
	operation: string;
	oldName: string;
	newName: (input: Input) => string;
	emptyMessage: string;
	analyze: (
		file: string,
		content: string,
		input: Input,
		options: ts.CompilerOptions,
		root: string
	) => TypedSourcePlan<Selection>;
	details: (file: string, input: Input, selection?: Selection) => Details;
}

/** Typed selections share inventory, physical/compiler proof and compact writes. */
export function createTypedSelectionMutationPlanner<
	Input,
	Selection,
	Details extends object,
>(adapter: TypedSelectionAdapter<Input, Selection, Details>) {
	type Result = Details &
		ModuleMutationResult & { errors: ModuleMutationRefusal[] };
	const refuse = (
		file: string,
		input: Input,
		errors: ModuleMutationRefusal[]
	): ModuleMutationPlan<Result> =>
		refuseModuleMutation(adapter.details(file, input), errors);
	const plan = async (
		file: string,
		input: Input,
		project: ProjectConfig
	): Promise<ModuleMutationPlan<Result>> => {
		const source = normalizePath(path.resolve(file));
		const failed = (errors: ModuleMutationRefusal[]) =>
			refuse(source, input, errors);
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
			await assertSingleLinkSource(source);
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
				input,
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
				...adapter.details(source, input, extracted.selection),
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
					newName: adapter.newName(input),
					operation: adapter.operation,
				},
				() => ({ changes: extracted.changes }),
				{
					scope: {
						filesystem: {
							observations: [...observer.observations.values()],
							singleLinkFiles: [source],
						},
					},
				}
			);
			if (!(planned.result.success && planned.inputs && planned.scope)) {
				return planned;
			}
			const inputs = mergeModuleMutationInputs(
				planned.inputs,
				extracted.inputs ?? [],
				"extraction"
			);
			if (!Array.isArray(inputs)) {
				return failed([inputs]);
			}
			planned.inputs = inputs;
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

/** Preserve the established range-call shape over the shared selection owner. */
export function createTypedSourceMutationPlanner<
	Selection,
	Details extends object,
>(adapter: TypedSourceAdapter<Selection, Details>) {
	const planner = createTypedSelectionMutationPlanner<
		{ name: string; start: number; end: number },
		Selection,
		Details
	>({
		...adapter,
		newName: (input) => input.name,
		analyze: (file, content, input, options, root) =>
			adapter.analyze(
				file,
				content,
				input.start,
				input.end,
				input.name,
				options,
				root
			),
		details: (file, input, selection) =>
			adapter.details(file, input.name, input.start, input.end, selection),
	});
	return {
		plan: async (
			file: string,
			name: string,
			start: number,
			end: number,
			project: ProjectConfig
		) => planner.plan(file, { name, start, end }, project),
		refuse: (
			file: string,
			name: string,
			start: number,
			end: number,
			errors: ModuleMutationRefusal[]
		) => planner.refuse(file, { name, start, end }, errors),
	};
}
