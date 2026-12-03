import type {
	OptionDescriptor,
	PositionalDescriptor,
} from "./command-descriptor.ts";
import { MODULE_MUTATION_OPTIONS } from "./module-mutation-options.ts";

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
	...MODULE_MUTATION_OPTIONS,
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
