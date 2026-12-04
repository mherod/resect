import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

export const MOVE_DECLARATION_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description:
				"Source module declaring the selected top-level function, type alias or interface",
		},
	},
	{
		key: "target",
		type: "string",
		mcp: {
			required: true,
			description:
				"New or existing destination module in the same project and package",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const MOVE_DECLARATION_OPTIONS = [
	{
		name: "position",
		key: "position",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: move-declaration requires --position",
			usageCommand: "move-declaration",
		},
		cliHelp: {
			description:
				"Required zero-based UTF-16 offset inside the declaration name",
		},
		mcp: {
			required: true,
			description:
				"Zero-based UTF-16 offset inside the selected top-level declaration name",
			applyNumericConstraints: true,
		},
	},
	{
		name: "with-position",
		key: "additionalPositions",
		type: "number",
		multiple: true,
		integer: true,
		min: 0,
		cliHelp: {
			description:
				"Repeat to explicitly include another top-level declaration by UTF-16 name offset",
		},
		mcp: {
			description:
				"Additional source declaration-name offsets to move atomically with the primary declaration; all local dependencies must be explicitly selected",
			cardinality: "array",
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
				"Unsupported: declaration movement requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for declaration movement; true returns an InvalidScope refusal",
		},
	},
] as const satisfies readonly OptionDescriptor[];
