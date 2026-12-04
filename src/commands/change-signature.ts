import path from "node:path";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import {
	parseSignatureParameters,
	type SignatureParameter,
} from "../core/signature-change-input.ts";
import type { MutatingCommandOptions } from "../types.ts";
import {
	type ChangeSignatureResult,
	planChangeSignature,
	refusedSignatureChange,
} from "./change-signature-plan.ts";
import {
	createModuleMutationExecutor,
	type ModuleMutationExecutionContext,
} from "./module-mutation-execution.ts";
import {
	createModuleMutationSerializer,
	runModuleMutationCommand,
} from "./module-mutation-presentation.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

export type { ChangeSignatureResult } from "./change-signature-plan.ts";
export type ChangeSignatureExecutionContext = ModuleMutationExecutionContext;

export interface ChangeSignatureOptions extends MutatingCommandOptions {
	file: string;
	position: number;
	parameters: SignatureParameter[];
	json?: boolean;
	verify?: boolean;
}

export const executeChangeSignature = createModuleMutationExecutor<
	ChangeSignatureOptions,
	ChangeSignatureResult
>({
	operation: "change-signature",
	scopeMessage:
		"Signature changes select one project and cannot expand to workspace scope.",
	prepare(options, project) {
		const file = path.resolve(options.file);
		let parameters: SignatureParameter[] = [];
		let inputError: ModuleMutationRefusal | undefined;
		try {
			parameters = parseSignatureParameters(options.parameters);
		} catch (error) {
			inputError = {
				file,
				code: "UnsupportedTarget",
				message: error instanceof Error ? error.message : String(error),
			};
		}
		const args: Parameters<typeof planChangeSignature> = [
			file,
			options.position,
			parameters,
			project,
		];
		return {
			file,
			localPlan: async () =>
				inputError
					? refusedSignatureChange(file, options.position, [inputError])
					: planChangeSignature(...args),
			workerPlan: async (previewOnly) =>
				inputError
					? refusedSignatureChange(file, options.position, [inputError])
					: runMutationPlanning({
							kind: "change-signature",
							args,
							previewOnly,
							compactWrites: true,
						}),
			refuse: (errors) =>
				refusedSignatureChange(file, options.position, errors),
			journalArgs: {
				file: path.relative(project.rootDir, file),
				position: options.position,
				parameters: JSON.stringify(parameters),
			},
		};
	},
});

export const serializeChangeSignatureOutcome = createModuleMutationSerializer(
	(result: ChangeSignatureResult, root: string) => ({
		changedSignature: {
			...result.changedSignature,
			file: path.relative(root, result.changedSignature.file),
		},
		calls: result.calls.map((call) => ({
			...call,
			file: path.relative(root, call.file),
		})),
		callCount: result.callCount,
	})
);

export async function changeSignatureCommand(
	options: ChangeSignatureOptions
): Promise<void> {
	await runModuleMutationCommand(
		options,
		executeChangeSignature,
		serializeChangeSignatureOutcome,
		{
			action: "change signature",
			pastAction: "Changed signature",
			rollback: "Signature changes were rolled back.",
		}
	);
}
