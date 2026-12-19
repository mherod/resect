/**
 * Registrations for analysis, discovery and dependency tools (#187).
 *
 * Implementations live in `./analysis.ts` except for direct command calls.
 * Dependency fixes default to preview. Keep registration independent of
 * the server so adapters can also run in an analysis worker.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { affected } from "../commands/affected.ts";
import { analyzeImpact } from "../commands/analyze-impact.ts";
import {
	AUDIT_OPTION_DESCRIPTORS,
	AUDIT_POSITIONAL_DESCRIPTORS,
} from "../commands/command-descriptor.ts";
import { mcpDescription } from "../commands/command-spec.ts";
import {
	DEPS_OPTION_DESCRIPTORS,
	DEPS_POSITIONAL_DESCRIPTORS,
	DISCOVER_OPTION_DESCRIPTORS,
	DISCOVER_POSITIONAL_DESCRIPTORS,
	WORKSPACE_OPTION_DESCRIPTORS,
	WORKSPACE_POSITIONAL_DESCRIPTORS,
} from "../commands/directory-descriptors.ts";
import { toZodShape } from "../commands/option-descriptor-zod.ts";
import { auditPackage } from "../commands/package-audit.ts";
import {
	PACKAGE_AUDIT_OPTIONS,
	PACKAGE_AUDIT_POSITIONALS,
} from "../commands/package-audit-descriptors.ts";
import {
	AFFECTED_OPTION_DESCRIPTORS,
	AFFECTED_POSITIONAL_DESCRIPTORS,
	ANALYZE_IMPACT_OPTION_DESCRIPTORS,
	ANALYZE_IMPACT_POSITIONAL_DESCRIPTORS,
	ANALYZE_OPTION_DESCRIPTORS,
	ANALYZE_POSITIONAL_DESCRIPTORS,
	FIND_OPTION_DESCRIPTORS,
	FIND_POSITIONAL_DESCRIPTORS,
} from "../commands/query-descriptors.ts";
import {
	BARREL_OPTION_DESCRIPTORS,
	BARREL_POSITIONAL_DESCRIPTORS,
	SIMILAR_OPTION_DESCRIPTORS,
	SIMILAR_POSITIONAL_DESCRIPTORS,
	UNUSED_OPTION_DESCRIPTORS,
	UNUSED_POSITIONAL_DESCRIPTORS,
} from "../commands/report-descriptors.ts";
import {
	analyzeTool,
	auditTool,
	barrelTool,
	depsTool,
	discoverTool,
	findTool,
	similarTool,
	unusedTool,
	workspaceTool,
} from "./analysis.ts";
import { jsonText, mcpConfig, withErrorHandling } from "./shared.ts";

/** Register every analysis tool on the server. */
export function registerAnalysisTools(server: McpServer): void {
	server.registerTool(
		"find",
		{
			description: mcpDescription("find"),
			inputSchema: toZodShape([
				...FIND_POSITIONAL_DESCRIPTORS,
				...FIND_OPTION_DESCRIPTORS,
			]),
		},
		async ({ query, project, type, ...options }) => {
			return withErrorHandling(async () => {
				return findTool(query, project, type, options);
			});
		}
	);

	server.registerTool(
		"analyze",
		{
			description: mcpDescription("analyze"),
			inputSchema: toZodShape([
				...ANALYZE_POSITIONAL_DESCRIPTORS,
				...ANALYZE_OPTION_DESCRIPTORS,
			]),
		},
		async ({ file, ...options }) => {
			return withErrorHandling(async () => {
				return analyzeTool(file, options);
			});
		}
	);

	server.registerTool(
		"analyze-impact",
		{
			description: mcpDescription("analyze-impact"),
			inputSchema: toZodShape([
				...ANALYZE_IMPACT_POSITIONAL_DESCRIPTORS,
				...ANALYZE_IMPACT_OPTION_DESCRIPTORS,
			]),
		},
		async (options) => {
			return withErrorHandling(async () => {
				return jsonText(await analyzeImpact(options));
			});
		}
	);

	server.registerTool(
		"affected",
		{
			description: mcpDescription("affected"),
			inputSchema: toZodShape([
				...AFFECTED_POSITIONAL_DESCRIPTORS,
				...AFFECTED_OPTION_DESCRIPTORS,
			]),
		},
		async (options) => {
			return withErrorHandling(async () => {
				return jsonText(await affected(options));
			});
		}
	);

	server.registerTool(
		"discover",
		{
			description: mcpDescription("discover"),
			inputSchema: toZodShape([
				...DISCOVER_POSITIONAL_DESCRIPTORS,
				...DISCOVER_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory, ...options }) => {
			return withErrorHandling(async () => {
				return discoverTool(directory, options);
			});
		}
	);

	server.registerTool(
		"workspace",
		{
			description: mcpDescription("workspace"),
			inputSchema: toZodShape([
				...WORKSPACE_POSITIONAL_DESCRIPTORS,
				...WORKSPACE_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory }) => {
			return withErrorHandling(async () => {
				return workspaceTool(directory);
			});
		}
	);

	server.registerTool(
		"deps",
		{
			description: mcpDescription("deps"),
			inputSchema: toZodShape([
				...DEPS_POSITIONAL_DESCRIPTORS,
				...DEPS_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory, ...options }) => {
			return withErrorHandling(async () => {
				return depsTool(directory, options);
			});
		}
	);

	server.registerTool(
		"package-audit",
		{
			description: mcpDescription("package-audit"),
			inputSchema: toZodShape([
				...PACKAGE_AUDIT_POSITIONALS,
				...PACKAGE_AUDIT_OPTIONS,
			]),
		},
		async (options) => {
			return withErrorHandling(async () => {
				const report = await auditPackage(options);
				return { ...jsonText(report), isError: !report.success };
			});
		}
	);

	server.registerTool(
		"audit",
		{
			description: mcpDescription("audit"),
			inputSchema: toZodShape([
				...AUDIT_POSITIONAL_DESCRIPTORS,
				...AUDIT_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory, ...options }) => {
			return withErrorHandling(async () => {
				return auditTool(directory, options);
			});
		}
	);

	server.registerTool(
		"barrel",
		{
			description: mcpDescription("barrel"),
			inputSchema: toZodShape([
				...BARREL_POSITIONAL_DESCRIPTORS,
				...BARREL_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory, ...options }) => {
			return withErrorHandling(async () => {
				return barrelTool(directory, options);
			});
		}
	);

	server.registerTool(
		"unused",
		{
			description: mcpDescription("unused"),
			inputSchema: toZodShape([
				...UNUSED_POSITIONAL_DESCRIPTORS,
				...UNUSED_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory, ...options }) => {
			return withErrorHandling(async () => {
				const defaults = await mcpConfig("unused");
				return unusedTool(directory, {
					...options,
					ignore: options.ignore ?? defaults.ignore,
				});
			});
		}
	);

	server.registerTool(
		"similar",
		{
			description: mcpDescription("similar"),
			inputSchema: toZodShape([
				...SIMILAR_POSITIONAL_DESCRIPTORS,
				...SIMILAR_OPTION_DESCRIPTORS,
			]),
		},
		async ({ directory, ...options }) => {
			return withErrorHandling(async () => {
				return similarTool(directory, options);
			});
		}
	);
}
