import path from "node:path";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationInventory,
	type ModuleMutationRefusal,
} from "../core/module-mutation-inventory.ts";
import { normalizePath } from "../core/resolver.ts";
import type { SignatureChangePlan } from "../core/signature-change.ts";
import type { SignatureCall } from "../core/signature-change-analysis.ts";
import type { ProjectConfig } from "../types.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
	type ModuleMutationResult,
} from "./module-mutation-plan.ts";

interface SignaturePlanAdapter<Result extends ModuleMutationResult> {
	operation: string;
	plan: (
		source: string,
		inventory: ModuleMutationInventory
	) => Promise<SignatureChangePlan>;
	result: (
		source: string,
		signature: SignatureChangePlan,
		calls: SignatureCall[]
	) => Result;
	refuse: (
		source: string,
		errors: ModuleMutationRefusal[],
		calls: SignatureCall[]
	) => ModuleMutationPlan<Result>;
}

/** Signature operations share complete coverage, physical paths and typed-input composition. */
export async function planSignatureMutation<
	Result extends ModuleMutationResult,
>(
	file: string,
	project: ProjectConfig,
	adapter: SignaturePlanAdapter<Result>
): Promise<ModuleMutationPlan<Result>> {
	const source = normalizePath(path.resolve(file));
	const refuse = (
		errors: ModuleMutationRefusal[],
		calls: SignatureCall[] = []
	) => adapter.refuse(source, errors, calls);
	if (
		!(
			project.files.map(normalizePath).includes(source) &&
			/\.(?:[cm]?ts|tsx)$/u.test(source)
		) ||
		/\.d\.[cm]?ts$/u.test(source)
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
		const inventory = await buildModuleMutationInventory(
			project,
			adapter.operation
		);
		if (inventory.errors.length > 0) {
			return refuse(inventory.errors);
		}
		const signature = await adapter.plan(source, inventory);
		const calls = signature.calls.map(
			({ file: callFile, position: callPosition, line, callee }) => ({
				file: callFile,
				position: callPosition,
				line,
				callee,
			})
		);
		if (signature.errors.length > 0 || !signature.target) {
			return refuse(signature.errors, calls);
		}
		const observer = createFileSystemObserver();
		for (const target of signature.contents.keys()) {
			await inspectSourcePathAncestry(
				target,
				project.rootDir,
				observer.observe
			);
		}
		const result = adapter.result(source, signature, calls);
		const plan = await composeModuleMutationPlan(
			project,
			inventory,
			result,
			signature.contents.keys(),
			{
				oldName: signature.target.name,
				newName: signature.target.name,
				operation: adapter.operation,
			},
			(target, content) => ({
				changes: [
					{
						start: 0,
						end: content.length,
						newText: signature.contents.get(target) ?? content,
					},
				],
			}),
			{
				scope: {
					filesystem: { observations: [...observer.observations.values()] },
				},
			}
		);
		if (plan.result.success && plan.scope && plan.inputs) {
			const inputs = new Map(plan.inputs.map((input) => [input.file, input]));
			for (const input of signature.inputs) {
				const previous = inputs.get(input.file);
				if (previous && previous.expectedHash !== input.expectedHash) {
					return refuse(
						[
							{
								file: input.file,
								code: "StaleSource",
								message: "A typed input changed during signature planning.",
							},
						],
						calls
					);
				}
				inputs.set(input.file, input);
			}
			plan.inputs = [...inputs.values()];
			plan.scope.compilerContext = signature.compilerContext;
		}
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
