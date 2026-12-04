import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";
import { rangeSelectionOptions } from "./range-selection-options.ts";

export const EXTRACT_FUNCTION_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description: "TypeScript module containing the selected statements",
		},
	},
	{
		key: "name",
		type: "string",
		mcp: {
			required: true,
			description: "Available identifier for the new same-file helper",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const EXTRACT_FUNCTION_OPTIONS = [
	...rangeSelectionOptions(
		"extract-function",
		"complete selected statements",
		"complete statement selection"
	),
	...MODULE_MUTATION_OPTIONS,
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description:
				"Unsupported: statement extraction requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for statement extraction; true returns an InvalidScope refusal",
		},
	},
] as const satisfies readonly OptionDescriptor[];
