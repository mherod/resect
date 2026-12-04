import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";
import { rangeSelectionOptions } from "./range-selection-options.ts";

export const INTRODUCE_PARAMETER_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description:
				"TypeScript module containing the selected constant expression",
		},
	},
	{
		key: "name",
		type: "string",
		mcp: {
			required: true,
			description: "Available identifier for the new typed parameter",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const INTRODUCE_PARAMETER_OPTIONS = [
	...rangeSelectionOptions(
		"introduce-parameter",
		"one complete selected expression",
		"complete expression selection"
	),
	...MODULE_MUTATION_OPTIONS,
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description:
				"Unsupported: parameter introduction requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for parameter introduction; true returns an InvalidScope refusal",
		},
	},
] as const satisfies readonly OptionDescriptor[];
