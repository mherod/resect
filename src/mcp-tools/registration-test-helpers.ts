import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { registerAnalysisTools } from "./register-analysis.ts";
import { registerHygieneTools } from "./register-hygiene.ts";
import { registerMutationTools } from "./register-mutation.ts";

interface RecordedTool {
	description?: string;
	inputSchema: z.ZodRawShape;
	handler: (args: Record<string, unknown>) => Promise<CallToolResult>;
}

/** Observe actual registration without invoking handlers or starting transport. */
export function recordRegisteredTools(): Map<string, RecordedTool> {
	const tools = new Map<string, RecordedTool>();
	const recorder = {
		registerTool(
			name: string,
			config: { description?: string; inputSchema?: z.ZodRawShape },
			handler: RecordedTool["handler"]
		) {
			if (!config.inputSchema || tools.has(name)) {
				throw new Error(`Missing or duplicate schema for tool "${name}"`);
			}
			tools.set(name, {
				description: config.description,
				inputSchema: config.inputSchema,
				handler,
			});
		},
	};
	const server = recorder as unknown as McpServer;
	registerAnalysisTools(server);
	registerHygieneTools(server);
	registerMutationTools(server);
	return tools;
}

export const REGISTRATION_MODULES = [
	"register-analysis.ts",
	"register-hygiene.ts",
	"register-mutation.ts",
] as const;

export async function readRegistrationSource(): Promise<string> {
	const sources = await Promise.all(
		REGISTRATION_MODULES.map(async (module) =>
			Bun.file(path.resolve(import.meta.dir, module)).text()
		)
	);
	return sources.join("\n");
}
