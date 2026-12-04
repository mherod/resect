import type { OptionDescriptor } from "./command-descriptor.ts";

/** Range-based mutations share exact numeric validation on CLI and MCP. */
export function rangeSelectionOptions(
	command: string,
	selected: string,
	selection: string
) {
	return [
		{
			name: "start",
			key: "start",
			type: "number",
			integer: true,
			min: 0,
			cliRequired: {
				message: `Error: ${command} requires --start`,
				usageCommand: command,
			},
			cliHelp: {
				description: `Required zero-based UTF-16 start of ${selected}`,
			},
			mcp: {
				required: true,
				description: `Zero-based UTF-16 start of the ${selection}`,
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
				message: `Error: ${command} requires --end`,
				usageCommand: command,
			},
			cliHelp: { description: `Required exclusive UTF-16 end of ${selected}` },
			mcp: {
				required: true,
				description: `Exclusive UTF-16 end of the ${selection}`,
				applyNumericConstraints: true,
			},
		},
	] as const satisfies readonly OptionDescriptor[];
}
