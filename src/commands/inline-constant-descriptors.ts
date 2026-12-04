import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

export const INLINE_CONSTANT_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description:
				"Executable TypeScript module containing the selected local constant",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const INLINE_CONSTANT_OPTIONS = [
	{
		name: "position",
		key: "position",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: inline-constant requires --position",
			usageCommand: "inline-constant",
		},
		cliHelp: {
			description:
				"Required zero-based UTF-16 offset inside the declaration or sole read identifier",
		},
		mcp: {
			required: true,
			description:
				"Zero-based UTF-16 offset inside one local const declaration or its sole resolved read",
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
				"Unsupported: constant inlining requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for constant inlining; true returns InvalidScope",
		},
	},
] as const satisfies readonly OptionDescriptor[];
