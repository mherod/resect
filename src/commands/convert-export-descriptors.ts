import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";

export const CONVERT_EXPORT_POSITIONALS = [
	{
		key: "file",
		type: "string",
		mcp: {
			required: true,
			description: "Source file declaring the selected local export",
		},
	},
	{
		key: "oldName",
		type: "string",
		mcp: {
			required: true,
			description:
				"Current public export name; exactly one of oldName and newName must be default",
		},
	},
	{
		key: "newName",
		type: "string",
		mcp: {
			required: true,
			description:
				"Destination public export name; the non-default name must be an explicit identifier",
		},
	},
] as const satisfies readonly PositionalDescriptor[];

export const CONVERT_EXPORT_OPTIONS = [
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
	{
		name: "workspace",
		key: "workspace",
		type: "boolean",
		cliHelp: {
			description: "Unsupported: conversion requires one selected project",
		},
		mcp: {
			description:
				"Unsupported for conversion; true returns an InvalidScope refusal",
		},
	},
] as const satisfies readonly OptionDescriptor[];
