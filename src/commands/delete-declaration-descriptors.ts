import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

export const DELETE_DECLARATION_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description:
				"Executable TypeScript module containing the explicitly selected private declaration",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const DELETE_DECLARATION_OPTIONS = [
	{
		name: "position",
		key: "position",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: delete-declaration requires --position",
			usageCommand: "delete-declaration",
		},
		cliHelp: {
			description:
				"Required zero-based UTF-16 offset inside the declaration name",
		},
		mcp: {
			required: true,
			description:
				"Zero-based UTF-16 offset inside one private top-level function, type alias or interface name",
			applyNumericConstraints: true,
		},
	},
	{
		name: "entrypoint-globs",
		key: "entrypointGlobs",
		type: "string",
		multiple: true,
		cliHelp: {
			description:
				"Additional protected entrypoint glob; repeat for multiple patterns",
		},
		mcp: {
			description:
				"Additional entrypoint glob patterns protected from deletion",
			cardinality: "array",
		},
	},
	...MODULE_MUTATION_OPTIONS,
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description: "Unsupported: deletion requires one selected project",
		},
		mcp: { description: "Unsupported for deletion; true returns InvalidScope" },
	},
] as const satisfies readonly OptionDescriptor[];
