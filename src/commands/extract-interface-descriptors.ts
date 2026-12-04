import { parseInterfaceMembers } from "../core/interface-extraction-input.ts";
import type {
	CliParseResult,
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

export const EXTRACT_INTERFACE_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description: "Executable TypeScript module containing the selected class",
		},
	},
	{
		key: "name",
		type: "string",
		mcp: { required: true, description: "New same-file interface name" },
	},
] as const satisfies readonly PositionalDescriptor[];

export const EXTRACT_INTERFACE_OPTIONS = [
	{
		name: "position",
		key: "position",
		type: "number",
		integer: true,
		min: 0,
		cliRequired: {
			message: "Error: extract-interface requires --position",
			usageCommand: "extract-interface",
		},
		cliHelp: {
			description:
				"Required zero-based UTF-16 offset inside the class declaration name",
		},
		mcp: {
			required: true,
			description: "Zero-based UTF-16 offset inside the class declaration name",
			applyNumericConstraints: true,
		},
	},
	{
		name: "members",
		key: "members",
		type: "string",
		cliRequired: {
			message: "Error: extract-interface requires --members",
			usageCommand: "extract-interface",
		},
		cliHelp: {
			description:
				"Non-empty JSON array of explicitly selected public instance member names",
		},
		parseCli(raw): CliParseResult<string[]> {
			try {
				return {
					ok: true,
					value: parseInterfaceMembers(
						typeof raw === "string" ? JSON.parse(raw) : raw
					),
				};
			} catch (error) {
				return {
					ok: false,
					message: `Error: --members: ${error instanceof Error ? error.message : String(error)}`,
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
				"Unsupported: interface extraction requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for interface extraction; true returns InvalidScope",
		},
	},
] as const satisfies readonly OptionDescriptor[];
