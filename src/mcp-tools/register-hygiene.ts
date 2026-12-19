/**
 * Registrations for the codebase-hygiene tools (#187).
 *
 * Fixes default to previews. Keep those defaults here beside the schemas.
 * Implementations live in `./hygiene.ts` and stay independent of the server.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { mcpDescription } from "../commands/command-spec.ts";
import {
	FILENAME_CASING_STYLES,
	PREFER_STRATEGIES,
} from "../commands/option-domains.ts";
import { ALL_TIDY_FIX_CATEGORIES } from "../commands/tidy.ts";
import {
	mockCleanupTool,
	namingTool,
	organiseTool,
	testRelocationTool,
	tidyTool,
} from "./hygiene.ts";
import { mcpConfig, withErrorHandling } from "./shared.ts";

/** Register every hygiene tool on the server. */
export function registerHygieneTools(server: McpServer): void {
	server.registerTool(
		"tidy",
		{
			description: mcpDescription("tidy"),
			inputSchema: {
				directory: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the project directory to scan"
					),
				experimental: z
					.boolean()
					.optional()
					.describe("Required opt-in while tidy is experimental in resect 1.x"),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve the tsconfig for `directory`"
					),
				scope: z
					.string()
					.optional()
					.describe(
						"Only return findings whose source file is under this subtree"
					),
				workspace: z
					.boolean()
					.optional()
					.describe("Scan across all workspace packages where supported"),
				dryRun: z
					.boolean()
					.optional()
					.describe("Preview only by default; set false to apply tidy fixes"),
				fix: z
					.boolean()
					.optional()
					.describe(
						"Plan or apply fixes (default true for compatibility); set false for an analysis-only report regardless of dryRun"
					),
				out: z
					.string()
					.optional()
					.describe(
						"Optional output file for the JSON report. Explicitly writes this report artifact even during a dry run"
					),
				force: z
					.boolean()
					.optional()
					.describe("Allow mutation when the git worktree is dirty"),
				journal: z
					.boolean()
					.optional()
					.describe(
						"Record an applied fix batch in `.resect/history.json` for a later undo"
					),
				fixCategories: z
					.array(z.enum(ALL_TIDY_FIX_CATEGORIES))
					.optional()
					.describe(
						"Fix categories to apply. Omit for safe defaults: dead-exports and alias-normalisation"
					),
				aliasPrefer: z
					.enum(PREFER_STRATEGIES)
					.optional()
					.describe(
						"Strategy for the alias-normalisation fix category. Required to apply it; omitting it skips alias-normalisation."
					),
				maxChanges: z
					.number()
					.int()
					.positive()
					.optional()
					.describe("Abort mutation if planned changes exceed this limit"),
				fanOutThreshold: z
					.number()
					.optional()
					.describe("Flag files importing more than N distinct modules"),
				fanInThreshold: z
					.number()
					.optional()
					.describe("Flag files imported by more than N distinct files"),
				exportThreshold: z
					.number()
					.optional()
					.describe("Flag files exporting more than N symbols"),
			},
		},
		async ({ directory, aliasPrefer, ...options }) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("tidy");
				return tidyTool(directory, {
					...options,
					aliasPrefer: aliasPrefer ?? defaults.prefer,
				});
			});
		}
	);

	server.registerTool(
		"naming",
		{
			description: mcpDescription("naming"),
			inputSchema: {
				directory: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the project directory to scan"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve the tsconfig for `directory`"
					),
				workspace: z
					.boolean()
					.optional()
					.describe("Scan across workspace packages where available"),
				minSiblings: z
					.number()
					.optional()
					.describe("Minimum files in a directory before auditing (default 3)"),
				majorityThreshold: z
					.number()
					.optional()
					.describe(
						"Required majority ratio from 0.0 to 1.0 before reporting outliers (default 0.6)"
					),
				case: z
					.enum(FILENAME_CASING_STYLES)
					.optional()
					.describe(
						"Require every filename to use this casing, regardless of directory majority"
					),
				includeTests: z
					.boolean()
					.optional()
					.describe("Include *.test.* and *.spec.* files in the audit"),
				fix: z
					.boolean()
					.optional()
					.describe(
						"Apply renames for all flagged files. Defaults to false (read-only). Requires a clean git worktree unless force=true."
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"When fix=true, preview planned renames without writing files (default true for MCP safety)"
					),
				force: z
					.boolean()
					.optional()
					.describe(
						"Bypass the dirty-worktree guard when fix=true. Rollback is disabled when force=true on a dirty tree."
					),
				includeIgnored: z
					.boolean()
					.optional()
					.describe(
						"Analyse git-ignored files too (#202). Off by default: a gitignored build directory is not a naming convention anyone maintains. Set true only to deliberately analyse generated output"
					),
			},
		},
		async ({
			directory,
			project,
			workspace,
			minSiblings,
			majorityThreshold,
			case: targetCase,
			includeTests,
			includeIgnored,
			fix,
			dryRun,
			force,
		}) => {
			return withErrorHandling(async () => {
				return namingTool(directory, {
					project,
					workspace,
					minSiblings,
					majorityThreshold,
					case: targetCase,
					includeTests,
					includeIgnored,
					fix,
					dryRun: fix ? (dryRun ?? true) : undefined,
					force,
				});
			});
		}
	);

	server.registerTool(
		"organise",
		{
			description: mcpDescription("organise"),
			inputSchema: {
				directory: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the project directory to scan"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve."
					),
				ignore: z
					.string()
					.optional()
					.describe(
						"Glob pattern to exclude files from candidate set (e.g. '*.generated.ts')"
					),
				workspace: z
					.boolean()
					.optional()
					.describe(
						"Use sibling context and report coverage, keeping findings within this directory and its packages."
					),
			},
		},
		async ({ directory, project, ignore, workspace }) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("organise");
				return organiseTool(directory, {
					project,
					ignore: ignore ?? defaults.ignore,
					workspace,
				});
			});
		}
	);

	server.registerTool(
		"test-relocation",
		{
			description: mcpDescription("test-relocation"),
			inputSchema: {
				directory: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the project directory to scan"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve the tsconfig for `directory`"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe("Preview relocations without writing files (default true)"),
				workspace: z
					.boolean()
					.optional()
					.describe(
						"Include workspace package graphs when finding tests and their subjects"
					),
				fix: z
					.boolean()
					.optional()
					.describe(
						"Allow repairs (default true for compatibility); false always returns a report without moving tests"
					),
				force: z
					.boolean()
					.optional()
					.describe("Override dirty-worktree guard when dryRun=false"),
				verbose: z
					.boolean()
					.optional()
					.describe("Include extra move detail where available"),
				conventionThreshold: z
					.number()
					.optional()
					.describe(
						"Required __tests__ majority ratio from 0.0 to 1.0 before suggesting __tests__ placement (default 0.7)"
					),
			},
		},
		async ({
			directory,
			project,
			dryRun,
			force,
			verbose,
			conventionThreshold,
			workspace,
			fix,
		}) => {
			return withErrorHandling(async () => {
				return testRelocationTool(directory, {
					project,
					dryRun,
					force,
					verbose,
					conventionThreshold,
					workspace,
					fix,
				});
			});
		}
	);

	server.registerTool(
		"mock-cleanup",
		{
			description: mcpDescription("mock-cleanup"),
			inputSchema: {
				directory: z
					.string()
					.describe(
						"Absolute or cwd-relative path to the project directory to scan"
					),
				project: z
					.string()
					.optional()
					.describe(
						"Optional path to the project root or tsconfig.json. Omit to auto-resolve the tsconfig for `directory`"
					),
				dryRun: z
					.boolean()
					.optional()
					.describe(
						"Preview orphan mock keys without writing files (default true)"
					),
				fix: z
					.boolean()
					.optional()
					.describe(
						"Allow repairs (default true for compatibility); false always returns a report without editing mock factories"
					),
				force: z
					.boolean()
					.optional()
					.describe(
						"Override the single-project dirty-worktree guard. Workspace fixes always require a clean tree."
					),
				verify: z
					.boolean()
					.optional()
					.describe(
						"Run `tsc --noEmit` before and after and roll back on regression (default true). Ignored when dryRun=true"
					),
				workspace: z
					.boolean()
					.optional()
					.describe(
						"Resolve sibling exports and report workspace coverage. Fixes require complete coverage and verification."
					),
			},
		},
		async ({ directory, project, dryRun, force, verify, fix, workspace }) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("mock-cleanup");
				return mockCleanupTool(directory, {
					workspace,
					project,
					dryRun,
					force,
					verify: verify ?? defaults.verify,
					fix,
				});
			});
		}
	);
}
