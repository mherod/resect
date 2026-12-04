import {
	parseSignatureParameters,
	type SignatureParameter,
} from "../core/signature-change-input.ts";
import type {
	CliParseResult,
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

export const CHANGE_SIGNATURE_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description: "TypeScript module containing the selected named function",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const CHANGE_SIGNATURE_OPTIONS = [
	{
		name: "position",
		key: "position",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: change-signature requires --position",
			usageCommand: "change-signature",
		},
		cliHelp: {
			description:
				"Required zero-based UTF-16 offset inside the function declaration name",
		},
		mcp: {
			required: true,
			description:
				"Zero-based UTF-16 offset inside the function declaration name",
			applyNumericConstraints: true,
		},
	},
	{
		name: "parameters",
		key: "parameters",
		type: "string",
		cliRequired: {
			message: "Error: change-signature requires --parameters",
			usageCommand: "change-signature",
		},
		cliHelp: {
			description:
				"Explicit JSON final parameter mapping: retained from indices, optional names, appended type/arguments",
		},
		parseCli(raw): CliParseResult<SignatureParameter[]> {
			try {
				return {
					ok: true,
					value: parseSignatureParameters(
						typeof raw === "string" ? JSON.parse(raw) : raw
					),
				};
			} catch (error) {
				return {
					ok: false,
					message: `Error: --parameters: ${error instanceof Error ? error.message : String(error)}`,
				};
			}
		},
	},
	...MODULE_MUTATION_OPTIONS,
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description:
				"Unsupported: signature changes require one selected project",
		},
		mcp: { description: "Unsupported; true returns an InvalidScope refusal" },
	},
] as const satisfies readonly OptionDescriptor[];
