import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";
import { rangeSelectionOptions } from "./range-selection-options.ts";

export const EXTRACT_TYPE_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description: "TypeScript module containing the selected inline type",
		},
	},
	{
		key: "name",
		type: "string",
		mcp: {
			required: true,
			description: "Available identifier for the private same-file type alias",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const EXTRACT_TYPE_OPTIONS = [
	...rangeSelectionOptions(
		"extract-type",
		"complete selected inline type",
		"complete inline type selection"
	),
	...MODULE_MUTATION_OPTIONS,
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description: "Unsupported: type extraction requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for type extraction; true returns an InvalidScope refusal",
		},
	},
] as const satisfies readonly OptionDescriptor[];
