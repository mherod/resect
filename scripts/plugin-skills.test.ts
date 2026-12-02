import { expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { COMMAND_SPECS } from "../src/commands/command-spec.ts";
import { registerAnalysisTools } from "../src/mcp-tools/register-analysis.ts";
import { registerHygieneTools } from "../src/mcp-tools/register-hygiene.ts";
import { registerMutationTools } from "../src/mcp-tools/register-mutation.ts";

const skillsRoot = fileURLToPath(
	new URL("../plugins/resect/skills", import.meta.url)
);
const coverageMetadata = z.object({
	metadata: z.object({ "resect-commands": z.string().min(1) }),
});
const exampleCall = z
	.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()) })
	.strict();

async function skillDocuments(): Promise<string[]> {
	return Array.fromAsync(
		new Bun.Glob("**/*.md").scan({ cwd: skillsRoot, absolute: true })
	);
}

test("every public command has exactly one primary skill", async () => {
	const commands: string[] = [];
	for (const name of await readdir(skillsRoot)) {
		const content = await Bun.file(join(skillsRoot, name, "SKILL.md")).text();
		const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
		const parsed = coverageMetadata.parse(
			Bun.YAML.parse(frontmatter?.[1] ?? "")
		);
		commands.push(...parsed.metadata["resect-commands"].split(","));
	}
	expect(commands.sort()).toEqual(COMMAND_SPECS.map(({ name }) => name).sort());
});

test("skill references resolve within the portable skill bundle", async () => {
	for (const file of await skillDocuments()) {
		const content = await Bun.file(file).text();
		for (const match of content.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
			const target = resolve(dirname(file), match[1] ?? "");
			const bundledPath = relative(skillsRoot, target);
			expect(isAbsolute(bundledPath), file).toBeFalse();
			expect(bundledPath.startsWith(".."), file).toBeFalse();
			expect((await stat(target)).isFile(), file).toBeTrue();
		}
	}
});

function registeredSchemas(): Map<string, z.ZodRawShape> {
	const schemas = new Map<string, z.ZodRawShape>();
	const recorder = {
		registerTool(name: string, config: { inputSchema?: z.ZodRawShape }) {
			if (!config.inputSchema || schemas.has(name)) {
				throw new Error(`Missing or duplicate schema for ${name}`);
			}
			schemas.set(name, config.inputSchema);
		},
	};
	// Capture real registration inputs without executing handlers or transports.
	const server = recorder as unknown as McpServer;
	registerAnalysisTools(server);
	registerHygieneTools(server);
	registerMutationTools(server);
	return schemas;
}

test("documented MCP calls match registered inputs without unsupported fields", async () => {
	const schemas = registeredSchemas();
	const calls: string[] = [];
	for (const file of await skillDocuments()) {
		const content = await Bun.file(file).text();
		for (const match of content.matchAll(
			/```json mcp-call\r?\n([\s\S]*?)\r?\n```/g
		)) {
			const call = exampleCall.parse(JSON.parse(match[1] ?? ""));
			const schema = schemas.get(call.name);
			if (!schema) {
				throw new Error(`Unknown tool ${call.name} in ${file}`);
			}
			const result = z.object(schema).strict().safeParse(call.arguments);
			expect(
				result.success,
				`${file}: ${result.error?.message ?? ""}`
			).toBeTrue();
			calls.push(call.name);
		}
	}
	expect(calls.length).toBeGreaterThan(0);
});
