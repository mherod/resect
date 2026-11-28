import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";

const HELP_COLUMN = 22;

export const PACKAGE_AUDIT_OPTIONS = [
	{
		name: "project",
		key: "project",
		type: "string",
		short: "p",
		cliHelp: {
			description: "Path to the project or tsconfig",
			column: HELP_COLUMN,
		},
		mcp: { description: "Path to the project directory or tsconfig" },
	},
	{
		name: "move-source",
		key: "moveSource",
		type: "string",
		cliHelp: { description: "Source of a proposed move", column: HELP_COLUMN },
		mcp: { description: "Source of a proposed move, paired with moveTarget" },
	},
	{
		name: "move-target",
		key: "moveTarget",
		type: "string",
		cliHelp: {
			description: "Destination of a proposed move",
			column: HELP_COLUMN,
		},
		mcp: {
			description: "Destination of a proposed move, paired with moveSource",
		},
	},
	{
		name: "node",
		key: "node",
		type: "boolean",
		cliHelp: {
			description: "Execute built exports in fresh Node processes",
			column: HELP_COLUMN,
		},
		mcp: {
			description:
				"Explicitly opt into executing the built package in Node. Only enable for trusted code.",
		},
	},
	{
		name: "strict",
		key: "strict",
		type: "boolean",
		cliHelp: {
			description: "Fail on restricted runtime imports or incomplete coverage",
			column: HELP_COLUMN,
		},
		mcp: {
			description:
				"Return an error on restricted runtime imports or incomplete coverage",
		},
	},
	{
		name: "json",
		key: "json",
		type: "boolean",
		cliHelp: {
			description: "Output the structured audit report",
			column: HELP_COLUMN,
		},
	},
] as const satisfies readonly OptionDescriptor[];

export const PACKAGE_AUDIT_POSITIONALS = [
	{
		key: "directory",
		type: "string",
		mcp: {
			required: true,
			description: "Directory containing the package.json to audit",
		},
	},
] as const satisfies readonly PositionalDescriptor[];
