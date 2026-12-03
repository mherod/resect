import type { OptionDescriptor } from "./command-descriptor.ts";

export const MODULE_MUTATION_OPTIONS = [
	{
		name: "project",
		key: "project",
		type: "string",
		short: "p",
		cliHelp: { description: "Project directory or tsconfig.json" },
		mcp: {
			description:
				"Optional project directory or tsconfig.json; defaults to the nearest owning project",
		},
	},
	{
		name: "dry-run",
		key: "dryRun",
		type: "boolean",
		short: "n",
		cliHelp: { description: "Preview exact edits without writing files" },
		mcp: {
			description: "Preview without writing (default true); set false to apply",
		},
	},
	{
		name: "force",
		key: "force",
		type: "boolean",
		cliHelp: {
			description: "Allow a dirty worktree; never override semantic refusals",
		},
		mcp: {
			description:
				"Allow a dirty worktree (default false); never override semantic safety",
		},
	},
	{
		name: "journal",
		key: "journal",
		type: "boolean",
		cliHelp: { description: "Record a successful apply for resect undo" },
		mcp: {
			description:
				"Record a successful apply for undo (default false); requires a clean tracked baseline",
		},
	},
	{
		name: "json",
		key: "json",
		type: "boolean",
		cliHelp: { description: "Emit the structured report as JSON" },
	},
	{
		name: "verbose",
		key: "verbose",
		type: "boolean",
		cliHelp: { description: "Show each updated reference" },
		mcp: { description: "Include detailed presentation (default false)" },
	},
	{
		name: "verify",
		key: "verify",
		type: "boolean",
		cliHelp: { description: "Enable before/after type checking (default)" },
		mcp: {
			description:
				"Run before/after type checking and recover on new diagnostics (default true)",
		},
	},
	{
		name: "no-verify",
		key: "noVerify",
		type: "boolean",
		cliHelp: { description: "Disable before/after type checking" },
	},
] as const satisfies readonly OptionDescriptor[];
