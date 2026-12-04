import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";
import { rangeSelectionOptions } from "./range-selection-options.ts";

export const EXTRACT_CONSTANT_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description: "TypeScript module containing the selected whole expression",
		},
	},
	{
		key: "name",
		type: "string",
		mcp: {
			required: true,
			description: "Available identifier for the same-block local constant",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const EXTRACT_CONSTANT_OPTIONS = [
	...rangeSelectionOptions(
		"extract-constant",
		"complete selected whole expression",
		"complete expression selection"
	),
	...MODULE_MUTATION_OPTIONS,
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description:
				"Unsupported: constant extraction requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for constant extraction; true returns an InvalidScope refusal",
		},
	},
] as const satisfies readonly OptionDescriptor[];
