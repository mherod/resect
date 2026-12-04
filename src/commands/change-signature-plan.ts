import path from "node:path";
import {
	createFileSystemObserver,
	inspectSourcePathAncestry,
} from "../core/filesystem-proof.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
} from "../core/module-mutation-inventory.ts";
import { normalizePath } from "../core/resolver.ts";
import { planSignatureChange } from "../core/signature-change.ts";
import type { SignatureCall } from "../core/signature-change-analysis.ts";
import type { ProjectConfig } from "../types.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
	type ModuleMutationResult,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";

export interface ChangeSignatureResult extends ModuleMutationResult {
	changedSignature: {
		file: string;
		position: number;
		name?: string;
		originalParameters?: string[];
		parameters?: { from?: number; name: string; type?: string }[];
	};
	calls: SignatureCall[];
	callCount: number;
	errors: ModuleMutationRefusal[];
}

export type ChangeSignaturePlan = ModuleMutationPlan<ChangeSignatureResult>;

export function refusedSignatureChange(
	file: string,
	position: number,
	errors: ModuleMutationRefusal[],
	calls: SignatureCall[] = []
): ModuleMutationPlan<ChangeSignatureResult> {
	return refuseModuleMutation(
		{ changedSignature: { file, position }, calls, callCount: calls.length },
		errors
	);
}

export async function planChangeSignature(
	file: string,
	position: number,
	parameters: unknown,
	project: ProjectConfig
): Promise<ModuleMutationPlan<ChangeSignatureResult>> {
	const source = normalizePath(path.resolve(file));
	const refuse = (
		errors: ModuleMutationRefusal[],
		calls: SignatureCall[] = []
	) => refusedSignatureChange(source, position, errors, calls);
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
			"signature change"
		);
		if (inventory.errors.length > 0) {
			return refuse(inventory.errors);
		}
		const signature = await planSignatureChange(
			source,
			position,
			parameters,
			inventory,
			project
		);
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
		const result: ChangeSignatureResult = {
			success: true,
			changedSignature: {
				file: source,
				name: signature.target.name,
				position: signature.target.position,
				originalParameters: signature.target.parameters.map(
					(parameter) => parameter.name
				),
				parameters: signature.parameters?.map((parameter) =>
					"from" in parameter
						? {
								from: parameter.from,
								name:
									parameter.name ??
									signature.target?.parameters[parameter.from]?.name ??
									"",
							}
						: { name: parameter.name, type: parameter.type }
				),
			},
			calls,
			callCount: calls.length,
			edits: [],
			updatedReferences: [],
			errors: [],
		};
		const plan = await composeModuleMutationPlan(
			project,
			inventory,
			result,
			signature.contents.keys(),
			{
				oldName: signature.target.name,
				newName: signature.target.name,
				operation: "signature change",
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
