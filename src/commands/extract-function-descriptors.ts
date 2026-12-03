import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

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
	{
		name: "start",
		key: "start",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: extract-function requires --start",
			usageCommand: "extract-function",
		},
		cliHelp: {
			description:
				"Required zero-based UTF-16 start of complete selected statements",
		},
		mcp: {
			required: true,
			description:
				"Zero-based UTF-16 start of the complete statement selection",
			applyNumericConstraints: true,
		},
	},
	{
		name: "end",
		key: "end",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: extract-function requires --end",
			usageCommand: "extract-function",
		},
		cliHelp: {
			description:
				"Required exclusive UTF-16 end of complete selected statements",
		},
		mcp: {
			required: true,
			description: "Exclusive UTF-16 end of the complete statement selection",
			applyNumericConstraints: true,
		},
	},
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
