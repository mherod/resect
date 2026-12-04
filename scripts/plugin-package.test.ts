import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import codexMarketplace from "../.agents/plugins/marketplace.json";
import claudeMarketplace from "../.claude-plugin/marketplace.json";
import pkg from "../package.json";
import claude from "../plugins/resect/.claude-plugin/plugin.json";
import codex from "../plugins/resect/.codex-plugin/plugin.json";
import compatibilityMcp from "../plugins/resect/.mcp.json";
import portableMcp from "../plugins/resect/mcp.json";
import portable from "../plugins/resect/plugin.json";
import { COMMAND_SPECS } from "../src/commands/command-spec.ts";
import { WORKSPACE_REBUILD_GUIDANCE } from "../src/commands/mcp-descriptions.ts";

const repository = fileURLToPath(new URL("..", import.meta.url));
const pluginRoot = join(repository, "plugins/resect");
const skillMetadata = z
	.object({
		name: z
			.string()
			.max(64)
			.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
		description: z
			.string()
			.min(1)
			.max(1024)
			.refine((value) => !/[<>]|\[TODO:/.test(value)),
		metadata: z.object({ "resect-commands": z.string().min(1) }).strict(),
	})
	.strict();
const textResult = z.object({
	isError: z.boolean().optional(),
	content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
});

test("plugin hosts share identity and version and discover the same skills", async () => {
	expect(Bun.semver.satisfies(portable.version, ">=1.0.0")).toBeTrue();
	for (const manifest of [portable, codex, claude]) {
		expect(manifest).toMatchObject({
			name: "resect",
			version: portable.version,
			description: portable.description,
			license: pkg.license,
			author: { name: pkg.author },
		});
	}
	const openai = portable.extensions["com.openai"];
	expect(codex.interface).toEqual(openai.interface);
	expect(codex.requires_local_executor).toBe(openai.requires_local_executor);
	for (const manifest of [codex, claude]) {
		expect(resolve(pluginRoot, manifest.skills)).toBe(
			join(pluginRoot, "skills")
		);
		expect(resolve(pluginRoot, manifest.mcpServers)).toBe(
			join(pluginRoot, ".mcp.json")
		);
	}
	const skills = (await readdir(join(pluginRoot, "skills"))).sort();
	expect(skills).toEqual([
		"analyze",
		"cleanup",
		"refactor",
		"undo",
		"workspace",
	]);
	for (const name of skills) {
		const content = await Bun.file(
			join(pluginRoot, "skills", name, "SKILL.md")
		).text();
		const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
		expect(frontmatter).not.toBeNull();
		const metadata = skillMetadata.parse(
			Bun.YAML.parse(frontmatter?.[1] ?? "")
		);
		expect(metadata.name).toBe(name);
	}
});

test("both marketplace catalogs resolve to the distributable plugin", () => {
	expect(codexMarketplace.name).toBe(claudeMarketplace.name);
	expect(codexMarketplace.plugins).toHaveLength(1);
	expect(claudeMarketplace.plugins).toHaveLength(1);
	for (const entry of [
		...codexMarketplace.plugins,
		...claudeMarketplace.plugins,
	]) {
		const source =
			typeof entry.source === "string" ? entry.source : entry.source.path;
		expect(entry.name).toBe(portable.name);
		expect(source.startsWith("./")).toBeTrue();
		expect(resolve(repository, source)).toBe(pluginRoot);
	}
});

test("portable and compatibility MCP configurations launch the same local server", () => {
	expect(portableMcp.mcpServers).toEqual(compatibilityMcp.mcpServers);
	expect(Object.keys(portableMcp.mcpServers)).toEqual(["resect"]);
	expect(portableMcp.mcpServers.resect.type).toBe("stdio");
	expect(portableMcp.mcpServers.resect.command).toBe(
		basename(pkg.bin["resect-mcp"], ".js")
	);
});

test.each([
	["portable", portableMcp.mcpServers.resect],
	["compatibility", compatibilityMcp.mcpServers.resect],
] as const)(
	"%s plugin launches outside the checkout and previews a refactor",
	async (_format, config) => {
		const fixture = await mkdtemp(join(tmpdir(), "resect-plugin-"));
		const executableDirectory = join(fixture, "bin");
		const source = join(fixture, "value.ts");
		const target = join(fixture, "renamed.ts");
		const consumer = join(fixture, "consumer.ts");
		const project = join(fixture, "tsconfig.json");
		const original = "export const value = 1;\n";
		const originalConsumer =
			'import { value } from "./value";\nexport const result = value;\n';
		const client = new Client({ name: "resect-plugin-test", version: "1.0.0" });
		try {
			await mkdir(executableDirectory);
			await symlink(
				join(repository, pkg.bin["resect-mcp"]),
				join(executableDirectory, "resect-mcp")
			);
			await Bun.write(source, original);
			await Bun.write(consumer, originalConsumer);
			await Bun.write(
				project,
				JSON.stringify({
					compilerOptions: { noEmit: true, strict: true },
					include: ["*.ts"],
				})
			);
			const environment = Object.fromEntries(
				Object.entries(process.env).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string"
				)
			);
			environment.PATH = [
				executableDirectory,
				dirname(process.execPath),
				process.env.PATH ?? "",
			].join(delimiter);
			const transport = new StdioClientTransport({
				command: config.command,
				cwd: fixture,
				env: environment,
				stderr: "pipe",
			});
			await client.connect(transport);
			expect(client.getServerVersion()).toEqual({
				name: "resect",
				version: pkg.version,
			});
			const listed = await client.listTools();
			expect(client.getInstructions()).toContain(WORKSPACE_REBUILD_GUIDANCE);
			for (const name of [
				"analyze-impact",
				"workspace",
				"alias",
				"move",
				"rename",
				"extract-common",
				"inline",
			]) {
				expect(
					listed.tools.find((tool) => tool.name === name)?.description,
					name
				).toContain(WORKSPACE_REBUILD_GUIDANCE);
			}
			expect(listed.tools.map((tool) => tool.name).sort()).toEqual(
				COMMAND_SPECS.map((command) => command.name).sort()
			);
			const preview = textResult.parse(
				await client.callTool({
					name: "move",
					arguments: { source, target, project, dryRun: true, verify: true },
				})
			);
			expect(preview.isError).not.toBe(true);
			const payload = z
				.object({
					success: z.literal(true),
					edits: z.array(z.object({ file: z.string(), newText: z.string() })),
				})
				.parse(JSON.parse(preview.content[0]?.text ?? "null"));
			expect(
				payload.edits.map((edit) => ({
					...edit,
					file: resolve(fixture, edit.file),
				}))
			).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						file: consumer,
						newText: expect.stringContaining("./renamed"),
					}),
				])
			);
			expect(await Bun.file(source).text()).toBe(original);
			expect(await Bun.file(consumer).text()).toBe(originalConsumer);
			expect(await Bun.file(target).exists()).toBeFalse();
			const invalid = await client.callTool({
				name: "move",
				arguments: {
					source: join(fixture, "missing.ts"),
					target,
					project,
					dryRun: true,
				},
			});
			const failure = textResult.parse(invalid);
			expect(JSON.parse(failure.content[0]?.text ?? "null")).toMatchObject({
				success: false,
			});
			expect(await Bun.file(target).exists()).toBeFalse();
		} finally {
			await client.close();
			await rm(fixture, { recursive: true, force: true });
		}
	},
	20_000
);
