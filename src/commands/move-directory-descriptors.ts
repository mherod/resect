import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";
import { EXTENSION_POLICIES, PREFER_STRATEGIES } from "./option-domains.ts";

export const MOVE_DIRECTORY_POSITIONALS = [
	{
		key: "source",
		type: "string",
		mcp: {
			required: true,
			description:
				"Nonempty source-only directory in one selected project and package",
		},
	},
	{
		key: "target",
		type: "string",
		mcp: {
			required: true,
			description:
				"Absent destination directory, or a case-only rename of the selected directory basename",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const MOVE_DIRECTORY_OPTIONS = [
	...MODULE_MUTATION_OPTIONS,
	{
		name: "prefer",
		key: "prefer",
		type: "enum",
		domain: PREFER_STRATEGIES,
		cliHelp: {
			description: "Specifier preference: alias, relative or shortest",
		},
		mcp: { description: "Specifier preference: alias, relative or shortest" },
	},
	{
		name: "extensions",
		key: "extensions",
		type: "enum",
		domain: EXTENSION_POLICIES,
		cliHelp: {
			description: "Specifier extension policy: preserve or explicit",
		},
		mcp: {
			description:
				"Preserve existing extension conventions or emit explicit source extensions",
		},
	},
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: { description: "Unsupported: select one project and package" },
		mcp: {
			description: "Unsupported; true returns InvalidScope without writes",
		},
	},
	{
		name: "transform",
		key: "transform",
		type: "string",
		cliHelp: { description: "Unsupported for directory relocation" },
		mcp: {
			description:
				"Unsupported; supplying a transform returns InvalidScope without writes",
		},
	},
] as const satisfies readonly OptionDescriptor[];
