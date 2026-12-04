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

export interface IntroduceParameterResult extends ModuleMutationResult {
	introducedParameter: {
		file: string;
		name: string;
		start: number;
		end: number;
		type?: string;
		value?: string;
		function?: { name: string; position: number };
	};
	calls: SignatureCall[];
	callCount: number;
	errors: ModuleMutationRefusal[];
}

export type IntroduceParameterPlan =
	ModuleMutationPlan<IntroduceParameterResult>;

export function refusedParameterIntroduction(
	file: string,
	name: string,
	start: number,
	end: number,
	errors: ModuleMutationRefusal[],
	calls: SignatureCall[] = []
): IntroduceParameterPlan {
	return refuseModuleMutation(
		{
			introducedParameter: { file, name, start, end },
			calls,
			callCount: calls.length,
		},
		errors
	);
}

export async function planIntroduceParameter(
	file: string,
	name: string,
	start: number,
	end: number,
	project: ProjectConfig
): Promise<IntroduceParameterPlan> {
	return planSignatureMutation(file, project, {
		operation: "parameter introduction",
		plan: async (source, inventory) =>
			planSignatureOperation(
				source,
				{ kind: "introduce", name, start, end },
				inventory,
				project
			),
		refuse: (source, errors, calls) =>
			refusedParameterIntroduction(source, name, start, end, errors, calls),
		result: (source, signature, calls) => {
			const selected = signature.introduction;
			if (!(selected && signature.target)) {
				throw new Error(
					"The selected expression and function must have a complete introduction plan."
				);
			}
			return {
				success: true,
				introducedParameter: {
					file: source,
					name,
					start,
					end,
					type: selected.type,
					value: selected.value,
					function: {
						name: signature.target.name,
						position: signature.target.position,
					},
				},
				calls,
				callCount: calls.length,
				edits: [],
				updatedReferences: [],
				errors: [],
			};
		},
	});
}
