import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { z } from "zod";
import {
	makeProject,
	parseMcpTextPayload,
} from "../commands/__test-helpers.ts";
import { recordRegisteredTools } from "./registration-test-helpers.ts";

const registered = recordRegisteredTools();
const declaration = "export function selected() { return 1; }\n";
const sources = {
	"source.ts": declaration,
	"barrel.ts": 'export { selected } from "./source";\n',
	"consumer.ts":
		'import { selected } from "./barrel"; export const result = selected();\n',
	"notes.txt": "pending user work\n",
};

const cases = [
	{
		name: "module move",
		tool: "move",
		args: (file: (name: string) => string) => ({
			source: file("source.ts"),
			target: file("nested/target.ts"),
		}),
	},
	{
		name: "batch move",
		tool: "move",
		args: (file: (name: string) => string) => ({
			batch: [{ source: file("source.ts"), target: file("nested/target.ts") }],
		}),
	},
	{
		name: "rename",
		tool: "rename",
		args: (file: (name: string) => string) => ({
			file: file("source.ts"),
			oldName: "selected",
			newName: "renamed",
		}),
	},
	{
		name: "specifier rewrite",
		tool: "alias",
		args: (file: (name: string) => string) => ({
			target: file("consumer.ts"),
			renameSpecifiers: ["./barrel=./source"],
		}),
	},
	{
		name: "barrel inline",
		tool: "inline",
		args: (file: (name: string) => string) => ({
			barrelFile: file("barrel.ts"),
		}),
	},
	{
		name: "declaration move",
		tool: "move-declaration",
		args: (file: (name: string) => string) => ({
			file: file("source.ts"),
			target: file("nested/target.ts"),
			position: declaration.indexOf("selected"),
		}),
	},
] as const;

for (const operation of cases) {
	test(`[BDD:PREV-001] dirty ${operation.name} previews preserve files and index; apply still refuses`, async () => {
		const fixture = await makeProject({
			name: "dirty-mcp-preview",
			files: sources,
			tsconfig: "bundler",
			git: true,
			outsideRepo: true,
		});
		const dirty = `${declaration}// unsaved refactoring work\n`;
		await Bun.write(fixture.path("source.ts"), dirty);
		await Bun.write(fixture.path("notes.txt"), "unrelated user edit\n");
		const staged = Bun.spawnSync(["git", "add", "--", "notes.txt"], {
			cwd: fixture.dir,
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(staged.exitCode).toBe(0);
		await Bun.write(fixture.path("untracked.txt"), "retain untracked work\n");
		const index = await Bun.file(fixture.path(".git/index")).arrayBuffer();
		const entries = await readdir(fixture.dir);
		const registration = registered.get(operation.tool);
		if (!registration) {
			throw new Error(`Missing registration: ${operation.tool}`);
		}
		const input = {
			...operation.args(fixture.path),
			project: fixture.path("tsconfig.json"),
			journal: true,
			verify: true,
		};
		for (const mode of [{}, { dryRun: true }]) {
			const preview = await registration.handler(
				z.object(registration.inputSchema).parse({ ...input, ...mode })
			);
			expect(preview.isError, JSON.stringify(preview)).not.toBe(true);
			const report = parseMcpTextPayload<{
				dryRun: boolean;
				success?: boolean;
			}>(preview);
			expect(report.dryRun).toBe(true);
			expect(report.success).not.toBe(false);
			expect(JSON.stringify(report)).toContain(
				operation.tool === "rename" ? "renamed" : "source"
			);
		}
		const applied = await registration.handler(
			z.object(registration.inputSchema).parse({ ...input, dryRun: false })
		);
		expect(applied.isError).toBe(true);
		expect(applied.content[0]).toMatchObject({
			type: "text",
			text: expect.stringContaining("Working tree has uncommitted changes"),
		});
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(dirty);
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
			sources["consumer.ts"]
		);
		expect(await Bun.file(fixture.path("barrel.ts")).text()).toBe(
			sources["barrel.ts"]
		);
		expect(await Bun.file(fixture.path("notes.txt")).text()).toBe(
			"unrelated user edit\n"
		);
		expect(await Bun.file(fixture.path("untracked.txt")).text()).toBe(
			"retain untracked work\n"
		);
		expect(await Bun.file(fixture.path(".git/index")).arrayBuffer()).toEqual(
			index
		);
		expect(await readdir(fixture.dir)).toEqual(entries);
	});
}

test("[BDD:PREV-001] workspace alias previews preserve pending package edits and still refuse apply", async () => {
	const consumer =
		'import { selected } from "@src/source"; export const result = selected();\n';
	const fixture = await makeProject({
		name: "dirty-workspace-alias-preview",
		files: {
			"package.json": JSON.stringify({
				private: true,
				workspaces: ["packages/*"],
			}),
			"packages/core/package.json": JSON.stringify({
				name: "fixture-core",
				private: true,
			}),
			"packages/core/tsconfig.json": JSON.stringify({
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					paths: { "@src/*": ["./src/*"] },
					types: [],
				},
				include: ["src/**/*.ts"],
			}),
			"packages/core/src/source.ts": declaration,
			"packages/core/src/consumer.ts": consumer,
		},
		git: true,
		outsideRepo: true,
	});
	const file = fixture.path("packages/core/src/consumer.ts");
	const dirty = `${consumer}// user work\n`;
	await Bun.write(file, dirty);
	const registration = registered.get("alias");
	if (!registration) {
		throw new Error("Missing alias registration");
	}
	const input = {
		target: fixture.dir,
		workspace: true,
		prefer: "relative",
		journal: true,
	};
	const preview = await registration.handler(
		z.object(registration.inputSchema).parse(input)
	);
	expect(preview.isError, JSON.stringify(preview)).not.toBe(true);
	expect(JSON.stringify(parseMcpTextPayload<unknown>(preview))).toContain(
		"./source"
	);
	const applied = await registration.handler(
		z.object(registration.inputSchema).parse({ ...input, dryRun: false })
	);
	expect(applied.isError).toBe(true);
	expect(await Bun.file(file).text()).toBe(dirty);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});
