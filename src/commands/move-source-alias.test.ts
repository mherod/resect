import { expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { loadProject } from "../core/project.ts";
import { resolveModuleSpecifier } from "../core/resolver.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { runTypeCheckDetailed } from "../core/verify.ts";
import { discoverWorkspace } from "../core/workspace.ts";
import { moveTool } from "../mcp-tools/mutating.ts";
import { makeFixture, parseMcpTextPayload, runCli } from "./__test-helpers.ts";
import { applyMoveModulePlan, moveModule } from "./move-apply.ts";
import { moveBatch } from "./move-batch.ts";
import { planMoveModule } from "./move-module-plan.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

async function aliasFixture(
	destinationPaths: Record<string, readonly string[] | undefined> = {},
	overrides: Record<string, string> = {}
) {
	const config = (paths: Record<string, readonly string[] | undefined>) =>
		JSON.stringify({
			compilerOptions: {
				module: "ESNext",
				target: "ESNext",
				moduleResolution: "Bundler",
				strict: true,
				types: [],
				paths,
			},
			include: ["src/**/*.ts"],
		});
	const files = {
		"package.json": JSON.stringify({
			private: true,
			workspaces: ["packages/*"],
		}),
		"tsconfig.json": JSON.stringify({
			references: [{ path: "packages/host" }, { path: "packages/library" }],
		}),
		"packages/host/package.json": JSON.stringify({
			name: "@demo/host",
			type: "module",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/library/package.json": JSON.stringify({
			name: "@demo/library",
			type: "module",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/host/tsconfig.json": config({ "@/*": ["./src/*"] }),
		"packages/library/tsconfig.json": config(destinationPaths),
		"packages/host/src/index.ts": 'export { moveMe } from "./move-me";\n',
		"packages/host/src/helper.ts": "export const helper = 1;\n",
		"packages/host/src/move-me.ts":
			'import { helper } from "@/helper";\nexport const moveMe = () => helper;\n',
		"packages/library/src/index.ts": "export const existing = 0;\n",
		"packages/library/src/helper.ts": "export const helper = 2;\n",
		...overrides,
	};
	const dir = await makeFixture("move-source-alias", files, {
		outsideRepo: true,
	});
	const workspace = await discoverWorkspace(dir);
	if (!workspace) {
		throw new Error("Expected workspace fixture");
	}
	return {
		dir,
		files,
		workspace,
		source: path.join(dir, "packages/host/src/move-me.ts"),
		target: path.join(dir, "packages/library/src/move-me.ts"),
		project: loadProject(path.join(dir, "packages/host/tsconfig.json")),
		destinationProject: loadProject(
			path.join(dir, "packages/library/tsconfig.json")
		),
	};
}

test.each([
	{},
	{ "@/*": ["./src/*"] },
])("refuses a cross-package alias without a route to the original helper (%j)", async (destinationPaths) => {
	const fixture = await aliasFixture(destinationPaths);
	const { source, target, project, destinationProject, workspace } = fixture;
	expect((await runTypeCheckDetailed(project)).errors).toEqual([]);
	expect((await runTypeCheckDetailed(destinationProject)).errors).toEqual([]);
	const plan = await planMoveModule(
		source,
		target,
		project,
		false,
		workspace,
		false,
		[],
		undefined,
		undefined,
		undefined,
		undefined,
		[destinationProject]
	);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors).toEqual([
		expect.objectContaining({
			file: source,
			message: expect.stringContaining("@/helper"),
			recoverable: false,
		}),
	]);
	expect(plan.writes).toEqual([]);
	expect(plan.result.edits).toEqual([]);
	expect(await applyMoveModulePlan(plan)).toEqual(plan.result);
	for (const [file, content] of Object.entries(fixture.files)) {
		expect(await Bun.file(path.join(fixture.dir, file)).text()).toBe(content);
	}
	expect(await Bun.file(target).exists()).toBe(false);
});

test.each([
	{ paths: { "@/*": ["../host/src/*"] }, expected: "@/helper" },
	{
		paths: { "@/*": ["./src/*"], "@host/*": ["../host/src/*"] },
		expected: "@host/helper",
	},
])("preserves helper identity with destination aliases ($expected)", async ({
	paths,
	expected,
}) => {
	const fixture = await aliasFixture(paths);
	const { source, target, project, workspace, destinationProject } = fixture;
	const preview = await moveModule(
		source,
		target,
		project,
		true,
		false,
		workspace
	);
	expect(preview.success).toBe(true);
	expect(await Bun.file(target).exists()).toBe(false);
	const original = await Bun.file(source).text();
	const applied = await moveModule(
		source,
		target,
		project,
		false,
		false,
		workspace
	);
	expect(applied).toEqual(preview);
	expect(await Bun.file(target).text()).toBe(
		applyStructuredEdits(
			original,
			preview.edits.filter((edit) => edit.file === target)
		)
	);
	expect(await Bun.file(target).text()).toContain(`from "${expected}"`);
	expect(resolveModuleSpecifier(expected, target, destinationProject)).toEqual({
		kind: "resolved",
		path: path.join(fixture.dir, "packages/host/src/helper.ts"),
	});
	expect((await runTypeCheckDetailed(destinationProject)).errors).toEqual([]);
});

test("rewrites mixed alias forms through an existing public subpath and adds its dependency", async () => {
	const fixture = await aliasFixture(
		{},
		{
			"packages/host/package.json": JSON.stringify({
				name: "@demo/host",
				type: "module",
				exports: { ".": "./src/index.ts", "./helpers": "./src/helper.ts" },
			}),
			"packages/host/src/move-me.ts": [
				'import { helper as value } from "@/helper";',
				'import * as helpers from "@/helper";',
				'export { helper as reexportedHelper } from "@/helper";',
				'export const loadHelper = () => import("@/helper");',
				'const unrelated = "@/helper";',
				"export const moveMe = () => [value, helpers.helper, unrelated];",
				"",
			].join("\n"),
		}
	);
	const { source, target, project, workspace, destinationProject, dir } =
		fixture;
	await mkdir(path.join(dir, "node_modules/@demo"), { recursive: true });
	await symlink(
		path.join(dir, "packages/host"),
		path.join(dir, "node_modules/@demo/host")
	);
	expect((await runTypeCheckDetailed(project)).errors).toEqual([]);
	expect((await runTypeCheckDetailed(destinationProject)).errors).toEqual([]);
	const preview = await moveModule(
		source,
		target,
		project,
		true,
		false,
		workspace
	);
	expect(preview.success).toBe(true);
	expect(
		preview.updatedReferences.filter((ref) => ref.oldSpecifier === "@/helper")
	).toHaveLength(4);
	expect(preview.dependencyChanges).toEqual([
		expect.objectContaining({
			name: "@demo/host",
			version: "workspace:*",
			field: "dependencies",
		}),
	]);
	const compact = await runMutationPlanning({
		kind: "move",
		args: [source, target, project, false, workspace],
		compactWrites: true,
	});
	expect(compact.result).toEqual(preview);
	expect(await applyMoveModulePlan(compact)).toEqual(preview);
	const moved = await Bun.file(target).text();
	expect(moved.match(/@demo\/host\/helpers/g)).toHaveLength(4);
	expect(moved).toContain('const unrelated = "@/helper"');
	expect((await runTypeCheckDetailed(destinationProject)).errors).toEqual([]);
	expect(
		await Bun.file(path.join(dir, "packages/host/package.json")).text()
	).toBe(fixture.files["packages/host/package.json"]);
	expect(
		await Bun.file(path.join(dir, "packages/host/src/index.ts")).text()
	).not.toContain("helper");
});

test.each([
	'import { missing } from "@/missing"; export const moveMe = missing;\n',
	'export const moveMe = () => import("@/missing");\n',
	'import "@/style.css"; export const moveMe = 1;\n',
])("refuses unresolved or unsupported aliases even with force: %s", async (content) => {
	const { source, target, project, workspace } = await aliasFixture(
		{},
		{
			"packages/host/src/move-me.ts": content,
			"packages/host/src/style.css": "body {}\n",
		}
	);
	const preview = await moveModule(
		source,
		target,
		project,
		true,
		false,
		workspace,
		true
	);
	expect(preview.success).toBe(false);
	expect(preview.errors[0]?.message).toContain("Cannot preserve path alias");
	expect(preview.edits).toEqual([]);
	expect(
		await moveModule(source, target, project, false, false, workspace, true)
	).toEqual(preview);
	expect(await Bun.file(source).text()).toBe(content);
	expect(await Bun.file(target).exists()).toBe(false);
});

test("CLI and MCP refuse the same unsafe alias plan without verification", async () => {
	const { source, target, dir } = await aliasFixture();
	const cli = await runCli([
		"move",
		source,
		target,
		"-p",
		dir,
		"--workspace",
		"--dry-run",
		"--json",
		"--no-verify",
	]);
	expect(cli.exitCode).not.toBe(0);
	const preview = JSON.parse(cli.stdout);
	expect(preview.success).toBe(false);
	expect(preview.errors[0].message).toContain("@/helper");
	const result = parseMcpTextPayload<{
		success: boolean;
		errors: { message: string }[];
	}>(
		await moveTool({
			source,
			target,
			project: dir,
			workspace: true,
			dryRun: false,
			force: true,
			verify: false,
			verbose: false,
		})
	);
	expect(result.success).toBe(false);
	expect(result.errors[0]?.message).toBe(preview.errors[0].message);
	expect(await Bun.file(source).exists()).toBe(true);
	expect(await Bun.file(target).exists()).toBe(false);
});

test("an alias rewrite obeys the destination's restricted dependency policy", async () => {
	const fixture = await aliasFixture(
		{ "@demo/host/helpers": ["../host/src/helper.ts"] },
		{
			"packages/host/package.json": JSON.stringify({
				name: "@demo/host",
				exports: { ".": "./src/index.ts", "./helpers": "./src/helper.ts" },
			}),
			"packages/library/package.json": JSON.stringify({
				name: "@demo/library",
				exports: { ".": "./src/index.ts" },
				restrictedDependencies: ["@demo/host"],
			}),
		}
	);
	const { source, target, project, workspace, dir } = fixture;
	const preview = await moveModule(
		source,
		target,
		project,
		true,
		false,
		workspace
	);
	expect(preview.success).toBe(false);
	expect(preview.restrictedViolations).toEqual([
		expect.objectContaining({
			name: "@demo/host",
			destinationPackage: "@demo/library",
		}),
	]);
	expect(preview.edits).toEqual([]);
	expect(
		await moveModule(source, target, project, false, false, workspace)
	).toEqual(preview);
	for (const [file, content] of Object.entries(fixture.files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
	}
	expect(await Bun.file(target).exists()).toBe(false);
});

test("a mixed safe and unsafe alias plan refuses every edit", async () => {
	const content =
		'import { helper } from "@/helper";\nimport { missing } from "@/missing";\nexport const moveMe = [helper, missing];\n';
	const { source, target, project, workspace } = await aliasFixture(
		{ "@host/*": ["../host/src/*"] },
		{
			"packages/host/src/move-me.ts": content,
		}
	);
	const preview = await moveModule(
		source,
		target,
		project,
		true,
		false,
		workspace
	);
	expect(preview.success).toBe(false);
	expect(preview.errors).toHaveLength(1);
	expect(preview.errors[0]?.message).toContain("@/missing");
	expect(preview.edits).toEqual([]);
	expect(preview.updatedReferences).toEqual([]);
	expect(
		await moveModule(source, target, project, false, false, workspace)
	).toEqual(preview);
	expect(await Bun.file(source).text()).toBe(content);
	expect(await Bun.file(target).exists()).toBe(false);
});

test("batch alias resolution sees a helper moved earlier in the preview overlay", async () => {
	const { dir, source, target, destinationProject } = await aliasFixture({
		"@host/*": ["../host/src/*"],
	});
	const options = {
		baseDir: dir,
		project: dir,
		workspace: true,
		verify: false,
		moves: [
			{
				source: "packages/host/src/helper.ts",
				target: "packages/host/src/nested/helper.ts",
			},
			{ source, target },
		],
	};
	const preview = await moveBatch({ ...options, dryRun: true });
	expect(preview.success).toBe(true);
	expect(await Bun.file(target).exists()).toBe(false);
	expect(
		await Bun.file(
			path.join(dir, "packages/host/src/nested/helper.ts")
		).exists()
	).toBe(false);
	const applied = await moveBatch(options);
	expect(applied.success).toBe(true);
	expect(applied.items.map((item) => item.result)).toEqual(
		preview.items.map((item) => item.result)
	);
	expect(await Bun.file(target).text()).toContain('from "@host/nested/helper"');
	expect((await runTypeCheckDetailed(destinationProject)).errors).toEqual([]);
});
