import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import { planSignatureOperation } from "../core/signature-change.ts";
import type { SignatureCall } from "../core/signature-change-analysis.ts";
import type { ProjectConfig } from "../types.ts";
import {
	type ModuleMutationPlan,
	type ModuleMutationResult,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";
import { planSignatureMutation } from "./signature-mutation-plan.ts";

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
): ChangeSignaturePlan {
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
): Promise<ChangeSignaturePlan> {
	return planSignatureMutation(file, project, {
		operation: "signature change",
		plan: async (source, inventory) =>
			planSignatureOperation(
				source,
				{ kind: "change", position, parameters },
				inventory,
				project
			),
		refuse: (source, errors, calls) =>
			refusedSignatureChange(source, position, errors, calls),
		result: (source, signature, calls) => ({
			success: true,
			changedSignature: {
				file: source,
				name: signature.target?.name,
				position: signature.target?.position ?? position,
				originalParameters: signature.target?.parameters.map(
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
		}),
	});
}
