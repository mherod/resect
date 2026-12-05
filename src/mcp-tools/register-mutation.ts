/**
 * Registrations for the mutating refactor tools (#187).
 *
 * Every tool here can write to the worktree. Each defaults to `dryRun: true`
 * and `verify: true`, and that defaulting is applied at the registration so it
 * stays visible beside the schema documenting it — `BATCH-006` and
 * `BATCH-007` in `REQUIREMENTS.md` are schema-level guarantees owned by this
 * file. Implementations live in `./mutating.ts` (plus `extractComponentTool`
 * from `./read-only.ts` and `executeUndo`). This module must not import
 * `../mcp-server.ts` — the dependency direction stays one-way.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
	CHANGE_SIGNATURE_OPTIONS,
	CHANGE_SIGNATURE_POSITIONALS,
} from "../commands/change-signature-descriptors.ts";
import { mcpDescription } from "../commands/command-spec.ts";
import {
	CONVERT_EXPORT_OPTIONS,
	CONVERT_EXPORT_POSITIONALS,
} from "../commands/convert-export-descriptors.ts";
import {
	DELETE_DECLARATION_OPTIONS,
	DELETE_DECLARATION_POSITIONALS,
} from "../commands/delete-declaration-descriptors.ts";
import {
	EXTRACT_CONSTANT_OPTIONS,
	EXTRACT_CONSTANT_POSITIONALS,
} from "../commands/extract-constant-descriptors.ts";
import {
	EXTRACT_FUNCTION_OPTIONS,
	EXTRACT_FUNCTION_POSITIONALS,
} from "../commands/extract-function-descriptors.ts";
import {
	EXTRACT_INTERFACE_OPTIONS,
	EXTRACT_INTERFACE_POSITIONALS,
} from "../commands/extract-interface-descriptors.ts";
import {
	EXTRACT_TYPE_OPTIONS,
	EXTRACT_TYPE_POSITIONALS,
} from "../commands/extract-type-descriptors.ts";
import {
	INLINE_CONSTANT_OPTIONS,
	INLINE_CONSTANT_POSITIONALS,
} from "../commands/inline-constant-descriptors.ts";
import {
	INTRODUCE_PARAMETER_OPTIONS,
	INTRODUCE_PARAMETER_POSITIONALS,
} from "../commands/introduce-parameter-descriptors.ts";
import { MCP_DESCRIPTIONS } from "../commands/mcp-descriptions.ts";
import {
	MOVE_DECLARATION_OPTIONS,
	MOVE_DECLARATION_POSITIONALS,
} from "../commands/move-declaration-descriptors.ts";
import {
	MOVE_MCP_OPTION_DESCRIPTORS,
	MOVE_POSITIONAL_DESCRIPTORS,
} from "../commands/move-descriptors.ts";
import {
	MOVE_DIRECTORY_OPTIONS,
	MOVE_DIRECTORY_POSITIONALS,
} from "../commands/move-directory-descriptors.ts";
import { toZodShape } from "../commands/option-descriptor-zod.ts";
import {
	EXTENSION_POLICIES,
	PREFER_STRATEGIES,
} from "../commands/option-domains.ts";
import {
	executeRefactorBatch,
	recoverRefactorBatchCommand,
	refactorBatchStatus,
	startRefactorBatch,
} from "../commands/refactor-batch.ts";
import { refactorBatchManifestSchema } from "../commands/refactor-batch-input.ts";
import { executeUndo } from "../commands/undo.ts";
import { parseSignatureParameters } from "../core/signature-change-input.ts";
import {
	aliasTool,
	changeSignatureTool,
	convertExportTool,
	deleteDeclarationTool,
	extractCommonTool,
	extractConstantTool,
	extractFunctionTool,
	extractInterfaceTool,
	extractTypeTool,
	inlineConstantTool,
	inlineTool,
	introduceParameterTool,
	moveBatchTool,
	moveDeclarationTool,
	moveDirectoryTool,
	moveTool,
	renameTool,
} from "./mutating.ts";
import { extractComponentTool } from "./read-only.ts";
import { errorText, jsonText, mcpConfig, withErrorHandling } from "./shared.ts";

/**
 * `--rename-specifier` payload shape, shared by the `alias` registration and
 * asserted directly by `src/mcp-schema-parity.test.ts`, which imports it from
 * the server entry; `../mcp-server.ts` re-exports it for that reason.
 */
export const renameSpecifierInputSchema = z
	.string()
	.refine((value) => value.includes("="), "Must be '<from>=<to>'");

const extractionJournalSchema = z
	.boolean()
	.optional()
	.describe(
		"Record successful extraction for undo (default false); requires a clean Git baseline covering every changed file"
	);

function registerRangeMutationTool(
	server: McpServer,
	definition: {
		name:
			| "extract-function"
			| "extract-type"
			| "extract-constant"
			| "introduce-parameter";
		positionals:
			| typeof EXTRACT_FUNCTION_POSITIONALS
			| typeof EXTRACT_TYPE_POSITIONALS
			| typeof EXTRACT_CONSTANT_POSITIONALS
			| typeof INTRODUCE_PARAMETER_POSITIONALS;
		options:
			| typeof EXTRACT_FUNCTION_OPTIONS
			| typeof EXTRACT_TYPE_OPTIONS
			| typeof EXTRACT_CONSTANT_OPTIONS
			| typeof INTRODUCE_PARAMETER_OPTIONS;
		handler: typeof extractFunctionTool;
	}
): void {
	server.registerTool(
		definition.name,
		{
			description: mcpDescription(definition.name),
			inputSchema: {
				...toZodShape(definition.positionals),
				...toZodShape(definition.options),
			},
		},
		async ({
			file,
			name,
			start,
			end,
			project,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			workspace,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig(definition.name);
				return definition.handler({
					file,
					name,
					start,
					end,
					project,
					workspace,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			})
	);
}

/** Register every mutation tool on the server. */
export function registerMutationTools(server: McpServer): void {
	server.registerTool(
		"refactor-batch",
		{
			description: mcpDescription("refactor-batch"),
			inputSchema: {
				action: z.enum(["preview", "start", "status", "recover"]).optional(),
				manifest: refactorBatchManifestSchema.optional(),
				dryRun: z.boolean().optional(),
				id: z.string().optional(),
				root: z.string().optional(),
				checkpoint: z.string().optional(),
			},
		},
		async ({ action, manifest, dryRun, id, root, checkpoint }) =>
			withErrorHandling(async () => {
				const operation = action ?? (dryRun === false ? "start" : "preview");
				if (
					dryRun !== undefined &&
					operation !== "start" &&
					!(dryRun && operation === "preview")
				) {
					return errorText(
						"dryRun and action must request the same operation."
					);
				}
				switch (operation) {
					case "preview":
						return manifest
							? jsonText(await executeRefactorBatch(manifest))
							: errorText("manifest is required.");
					case "start":
						return manifest
							? jsonText(startRefactorBatch(manifest, dryRun))
							: errorText("manifest is required.");
					case "status": {
						const job = id && refactorBatchStatus(id);
						return job
							? jsonText(job)
							: errorText("Unknown refactor batch job.");
					}
					case "recover":
						return root && checkpoint
							? jsonText(await recoverRefactorBatchCommand(root, checkpoint))
							: errorText("root and checkpoint are required.");
					default:
						return errorText("Unknown refactor batch action.");
				}
			})
	);
	server.registerTool(
		"extract-component",
		{
			description: mcpDescription("extract-component"),
			inputSchema: {
				file: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the source file containing the JSX (e.g. 'src/App.tsx')"
					),
				selector: z
					.string()
					.describe(
						"Line range ('L12-40' or '12-40', 1-based inclusive) or a JSX tag/component name ('Card', 'div')"
					),
				newFile: z
					.string()
					.describe(
						"Destination module the extracted component will be written to (e.g. 'src/Card.tsx')"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional project directory or tsconfig.json used for prop analysis, code generation, and verification"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview the located node, generated module and complete source rewrite without writing (default true). Set false to apply the extraction."
					),
				force: z
					.boolean()
					.optional()
					.describe(
						"Override the dirty-worktree guard and call-site conflict check when dryRun=false"
					),
				journal: extractionJournalSchema,
			},
		},
		async ({ file, selector, newFile, project, dryRun, force, journal }) => {
			return withErrorHandling(async () => {
				return extractComponentTool(file, selector, newFile, {
					project,
					dryRun,
					force,
					journal,
				});
			});
		}
	);

	server.registerTool(
		"move",
		{
			description: mcpDescription("move"),
			inputSchema: {
				...toZodShape(MOVE_POSITIONAL_DESCRIPTORS),
				batch: z
					.array(
						z.object({
							source: z.string().min(1),
							target: z.string().min(1),
						})
					)
					.min(1)
					.optional()
					.describe(
						"Sequential source/target pairs executed with one project graph, worktree check, and typecheck gate. Supply instead of source+target"
					),
				...toZodShape(MOVE_MCP_OPTION_DESCRIPTORS),
			},
		},
		async ({
			source,
			target,
			batch,
			project,
			workspace,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			transform,
			prefer,
			extensions,
		}) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("move");
				if (batch) {
					if (source || target) {
						return errorText(
							"Provide either batch or source+target for move, not both."
						);
					}
					return moveBatchTool({
						batch,
						project,
						workspace,
						dryRun: dryRun ?? true,
						force: force ?? false,
						journal: journal ?? false,
						verify: verify ?? defaults.verify ?? true,
						verbose: verbose ?? false,
						transform: transform ?? defaults.transformConfigPath,
						prefer: prefer ?? defaults.prefer,
						extensions,
					});
				}
				if (!(source && target)) {
					return errorText("Move requires source+target or a non-empty batch.");
				}
				return moveTool({
					source,
					target,
					project,
					workspace,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
					transform: transform ?? defaults.transformConfigPath,
					prefer: prefer ?? defaults.prefer,
					extensions,
				});
			});
		}
	);

	server.registerTool(
		"rename",
		{
			description: mcpDescription("rename"),
			inputSchema: {
				file: z
					.string()
					.describe(
						"Absolute or cwd-relative source file path. With position, select a local binding or private class member; otherwise select an export"
					),
				oldName: z
					.string()
					.describe(
						"Current name of the selected binding, or exported symbol when position is omitted"
					),
				newName: z
					.string()
					.describe(
						"New identifier; retain # for hash-private members. Position renames preserve declaration identity and unrelated keys; exported renames check source and importer conflicts"
					),
				position: z
					.number()
					.int()
					.nonnegative()
					.optional()
					.describe(
						"Zero-based UTF-16 offset inside a local binding, private class member or resolved reference identifier. Omit for exported-name mode; cannot be combined with workspace or propagate"
					),
				propagate: z
					.boolean()
					.optional()
					.describe(
						"Rename unaliased consumers and named re-export chains in the selected project, preserving deliberate aliases (default false). Cannot be combined with position or workspace. Incomplete coverage refuses the whole operation"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve the nearest tsconfig that owns the file"
					),
				workspace: z
					.boolean()
					.optional()
					.describe("Scan references across all workspace packages"),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview the rename without writing files (default true). Set false to apply"
					),
				force: z.boolean().optional().describe(MCP_DESCRIPTIONS.force.guard),
				journal: z
					.boolean()
					.optional()
					.describe(
						"Record an applied rename in `.resect/history.json` for a later undo"
					),
				verify: z
					.boolean()
					.optional()
					.describe(
						"Run `tsc --noEmit` before and after and return the diagnostic delta (default true). Ignored when dryRun=true"
					),
				verbose: z
					.boolean()
					.optional()
					.describe("Include extra detail in the result (default false)"),
			},
		},
		async ({
			file,
			oldName,
			newName,
			position,
			propagate,
			project,
			workspace,
			dryRun,
			force,
			journal,
			verify,
			verbose,
		}) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("rename");
				return renameTool({
					file,
					oldName,
					newName,
					position,
					propagate: propagate ?? false,
					project,
					workspace: workspace ?? false,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			});
		}
	);

	server.registerTool(
		"convert-export",
		{
			description: mcpDescription("convert-export"),
			inputSchema: {
				...toZodShape(CONVERT_EXPORT_POSITIONALS),
				...toZodShape(CONVERT_EXPORT_OPTIONS),
			},
		},
		async ({
			file,
			oldName,
			newName,
			project,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			workspace,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("convert-export");
				return convertExportTool({
					file,
					oldName,
					newName,
					project,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
					workspace,
				});
			})
	);

	server.registerTool(
		"inline-constant",
		{
			description: mcpDescription("inline-constant"),
			inputSchema: {
				...toZodShape(INLINE_CONSTANT_POSITIONALS),
				...toZodShape(INLINE_CONSTANT_OPTIONS),
			},
		},
		async (args) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("inline-constant");
				return inlineConstantTool({
					...args,
					dryRun: args.dryRun ?? true,
					force: args.force ?? false,
					journal: args.journal ?? false,
					verify: args.verify ?? defaults.verify ?? true,
					verbose: args.verbose ?? false,
				});
			})
	);

	server.registerTool(
		"delete-declaration",
		{
			description: mcpDescription("delete-declaration"),
			inputSchema: {
				...toZodShape(DELETE_DECLARATION_POSITIONALS),
				...toZodShape(DELETE_DECLARATION_OPTIONS),
			},
		},
		async ({
			file,
			position,
			entrypointGlobs,
			project,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			workspace,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("delete-declaration");
				return deleteDeclarationTool({
					file,
					position,
					entrypointGlobs,
					project,
					workspace,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			})
	);

	server.registerTool(
		"move-directory",
		{
			description: mcpDescription("move-directory"),
			inputSchema: {
				...toZodShape(MOVE_DIRECTORY_POSITIONALS),
				...toZodShape(MOVE_DIRECTORY_OPTIONS),
			},
		},
		async ({
			source,
			target,
			project,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			workspace,
			transform,
			prefer,
			extensions,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("move-directory");
				return moveDirectoryTool({
					source,
					target,
					project,
					workspace,
					transform,
					extensions,
					prefer: prefer ?? defaults.prefer,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			})
	);

	server.registerTool(
		"move-declaration",
		{
			description: mcpDescription("move-declaration"),
			inputSchema: {
				...toZodShape(MOVE_DECLARATION_POSITIONALS),
				...toZodShape(MOVE_DECLARATION_OPTIONS),
			},
		},
		async ({
			file,
			target,
			position,
			additionalPositions,
			project,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			workspace,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("move-declaration");
				return moveDeclarationTool({
					file,
					target,
					position,
					additionalPositions,
					project,
					workspace,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			})
	);

	registerRangeMutationTool(server, {
		name: "extract-constant",
		positionals: EXTRACT_CONSTANT_POSITIONALS,
		options: EXTRACT_CONSTANT_OPTIONS,
		handler: extractConstantTool,
	});
	server.registerTool(
		"extract-interface",
		{
			description: mcpDescription("extract-interface"),
			inputSchema: {
				...toZodShape(EXTRACT_INTERFACE_POSITIONALS),
				...toZodShape(EXTRACT_INTERFACE_OPTIONS),
				members: z
					.array(z.string().min(1))
					.min(1)
					.describe(
						"Explicit public instance member names; duplicates and unsupported members refuse"
					),
			},
		},
		async ({
			file,
			name,
			position,
			members,
			project,
			dryRun,
			force,
			journal,
			verify,
			verbose,
			workspace,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("extract-interface");
				return extractInterfaceTool({
					file,
					name,
					position,
					members,
					project,
					workspace,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			})
	);
	registerRangeMutationTool(server, {
		name: "extract-type",
		positionals: EXTRACT_TYPE_POSITIONALS,
		options: EXTRACT_TYPE_OPTIONS,
		handler: extractTypeTool,
	});
	registerRangeMutationTool(server, {
		name: "extract-function",
		positionals: EXTRACT_FUNCTION_POSITIONALS,
		options: EXTRACT_FUNCTION_OPTIONS,
		handler: extractFunctionTool,
	});

	server.registerTool(
		"change-signature",
		{
			description: mcpDescription("change-signature"),
			inputSchema: {
				...toZodShape(CHANGE_SIGNATURE_POSITIONALS),
				...toZodShape(CHANGE_SIGNATURE_OPTIONS),
				parameters: z
					.array(
						z.union([
							z.strictObject({
								from: z.number().int().nonnegative(),
								name: z.string().optional(),
							}),
							z.strictObject({
								name: z.string(),
								type: z.string(),
								arguments: z.array(
									z.strictObject({
										file: z.string().min(1),
										position: z.number().int().nonnegative(),
										value: z.string(),
									})
								),
							}),
						])
					)
					.describe(
						"Explicit ordered final parameter mapping; original indices or appended typed parameters with a literal per original direct call"
					),
			},
		},
		async ({
			file,
			position,
			parameters,
			project,
			workspace,
			dryRun,
			force,
			journal,
			verify,
			verbose,
		}) =>
			withErrorHandling(async () => {
				const defaults = await mcpConfig("change-signature");
				return changeSignatureTool({
					file,
					position,
					parameters: parseSignatureParameters(parameters),
					project,
					workspace,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					verbose: verbose ?? false,
				});
			})
	);

	registerRangeMutationTool(server, {
		name: "introduce-parameter",
		positionals: INTRODUCE_PARAMETER_POSITIONALS,
		options: INTRODUCE_PARAMETER_OPTIONS,
		handler: introduceParameterTool,
	});

	server.registerTool(
		"undo",
		{
			description: mcpDescription("undo"),
			inputSchema: {
				id: z
					.string()
					.optional()
					.describe(
						"Optional journal entry ID; defaults to the latest applied entry"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview the files that would be restored (default true). Set false to apply"
					),
				force: z
					.boolean()
					.optional()
					.describe(
						"Override unrelated or diverged-work safeguards (default false)"
					),
				verify: z
					.boolean()
					.optional()
					.describe(
						"Run a TypeScript check after applying the undo (default true). Ignored when dryRun=true"
					),
			},
		},
		async ({ id, project, dryRun, force, verify }) => {
			return withErrorHandling(async () => {
				const result = await executeUndo({
					id,
					project,
					dryRun: dryRun ?? true,
					force: force ?? false,
					verify: verify ?? true,
				});
				return jsonText(result);
			});
		}
	);

	server.registerTool(
		"alias",
		{
			description: mcpDescription("alias"),
			inputSchema: {
				target: z
					.string()
					.describe(
						"Absolute or cwd-relative path to a file or directory whose imports should be normalized"
					),
				prefer: z
					.enum(PREFER_STRATEGIES)
					.optional()
					.describe(
						"Normalization strategy: 'alias' = use tsconfig paths, 'relative' = use ./ paths, 'shortest' = pick the shorter option per import. Required unless renameSpecifiers is provided"
					),
				extensions: z
					.enum(EXTENSION_POLICIES)
					.optional()
					.describe(
						"File-extension policy for rewritten specifiers (#175), orthogonal to `prefer`. 'preserve' (default) keeps each importer's existing convention; 'explicit' emits the target file's real extension. Pair with prefer='relative' for `node --experimental-strip-types`, whose loader cannot resolve an extensionless specifier"
					),
				renameSpecifiers: z
					.array(renameSpecifierInputSchema)
					.optional()
					.describe(
						"Specifier rewrite pairs in '<from>=<to>' form, for example '@scope/error=@scope/shared/error'. Rewrites every exact '<from>' match; when '<to>' is non-relative it also redirects other importers that resolve to the same module (e.g. relative './error'). When provided, normalization strategy is skipped"
					),
				workspace: z
					.boolean()
					.optional()
					.describe(
						"Normalize imports across workspace packages, verifying every package. Cannot be combined with renameSpecifiers"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview the rewrite without writing files (default true). Set false to apply"
					),
				force: z.boolean().optional().describe(MCP_DESCRIPTIONS.force.guard),
				journal: z
					.boolean()
					.optional()
					.describe(
						"Record an applied import rewrite in `.resect/history.json` for a later undo"
					),
				verify: z
					.boolean()
					.optional()
					.describe(
						"Run `tsc --noEmit` before and after and return the diagnostic delta (default true). Ignored when dryRun=true"
					),
			},
		},
		async ({
			target,
			prefer,
			extensions,
			renameSpecifiers,
			workspace,
			project,
			dryRun,
			force,
			journal,
			verify,
		}) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("alias");
				return aliasTool({
					target,
					prefer: prefer ?? defaults.prefer,
					extensions,
					renameSpecifiers,
					workspace,
					project,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
				});
			});
		}
	);

	server.registerTool(
		"extract-common",
		{
			description: mcpDescription("extract-common"),
			inputSchema: {
				journal: extractionJournalSchema,
				directory: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the project directory to scan and refactor"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve"
					),
				threshold: z
					.number()
					.optional()
					.describe(
						"Minimum structural similarity to consider for extraction, 0.0–1.0 (default 0.95). Lower = consolidate more loosely-similar functions"
					),
				group: z
					.number()
					.optional()
					.describe(
						"Restrict extraction to a single group by 1-based index from the similar report. Useful for piloting one consolidation at a time"
					),
				output: z
					.string()
					.optional()
					.describe(
						"Path to a shared file where the canonical function should be written (e.g. 'src/shared/helpers.ts'). When omitted, the canonical stays in place at its current file"
					),
				workspace: z
					.boolean()
					.optional()
					.describe(
						"Scan across all packages in a workspace (default false). Required for cross-package consolidation"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview the extraction without writing files (default true). Set false to apply"
					),
				force: z.boolean().optional().describe(MCP_DESCRIPTIONS.force.guard),
				verify: z
					.boolean()
					.optional()
					.describe(
						"Run `tsc --noEmit` before and after and return the diagnostic delta (default true). Ignored when dryRun=true"
					),
				nameThreshold: z
					.number()
					.optional()
					.describe(
						"Also require member NAME similarity (0.0–1.0) to group functions together"
					),
				sameNameOnly: z
					.boolean()
					.optional()
					.describe(
						"Only consolidate functions that share an identical name (strictest grouping)"
					),
				skipSameFile: z
					.boolean()
					.optional()
					.describe(
						"Skip groups whose members all live in one file, leaving only cross-file duplication"
					),
				onlyRelatedTo: z
					.string()
					.optional()
					.describe(
						"Only consolidate groups with a member matching this file, folder, or glob pattern"
					),
				minLines: z
					.number()
					.optional()
					.describe(
						"Ignore functions whose body has fewer than N lines, to skip trivial one-liners"
					),
				skipDirectives: z
					.boolean()
					.optional()
					.describe(
						"Skip functions with compile-time directives (e.g. 'use server', 'use client') that change runtime semantics"
					),
				skipWrappers: z
					.boolean()
					.optional()
					.describe(
						"Skip thin wrapper functions whose body is a single delegating call"
					),
				strict: z
					.boolean()
					.optional()
					.describe(
						"Return the tool result as an error when duplicate groups are found (default false), for CI-style gating"
					),
			},
		},
		async ({
			directory,
			project,
			threshold,
			group,
			output,
			workspace,
			dryRun,
			force,
			journal,
			verify,
			nameThreshold,
			sameNameOnly,
			skipSameFile,
			onlyRelatedTo,
			minLines,
			skipDirectives,
			skipWrappers,
			strict,
		}) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("extract-common");
				return extractCommonTool({
					directory,
					project,
					threshold,
					group,
					output,
					workspace: workspace ?? false,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
					nameThreshold,
					sameNameOnly,
					skipSameFile,
					onlyRelatedTo,
					minLines,
					skipDirectives,
					skipWrappers,
					strict,
				});
			});
		}
	);

	server.registerTool(
		"inline",
		{
			description: mcpDescription("inline"),
			inputSchema: {
				barrelFile: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the pure re-export barrel file to inline (e.g. 'src/shared/index.ts')"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve the nearest tsconfig that owns the barrel file"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview the rewrites without writing files (default true). Set false to actually apply"
					),
				force: z
					.boolean()
					.optional()
					.describe(MCP_DESCRIPTIONS.force.commitBoundary),
				journal: z
					.boolean()
					.optional()
					.describe(
						"Record an applied inline in `.resect/history.json` for a later undo"
					),
				verify: z
					.boolean()
					.optional()
					.describe(
						"Run `tsc --noEmit` before and after and return the diagnostic delta (default true). Ignored when dryRun=true"
					),
			},
		},
		async ({ barrelFile, project, dryRun, force, journal, verify }) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("inline");
				return inlineTool({
					barrelFile,
					project,
					dryRun: dryRun ?? true,
					force: force ?? false,
					journal: journal ?? false,
					verify: verify ?? defaults.verify ?? true,
				});
			});
		}
	);
}
