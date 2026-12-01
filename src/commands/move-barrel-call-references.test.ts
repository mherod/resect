import { expect, test } from "bun:test";
import path from "node:path";
import { loadProject } from "../core/project.ts";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { runTypeCheckDetailed } from "../core/verify.ts";
import { moveTool } from "../mcp-tools/mutating.ts";
import { makeFixture, parseMcpTextPayload, runCli } from "./__test-helpers.ts";
import { moveInFixture } from "./move-test-helpers.ts";

const SOURCE = "packages/source/src/move-me.ts";
const TARGET = "packages/destination/src/move-me.ts";
const CONSUMER = "packages/source/src/consumer.test.ts";

async function fixture(
	consumer: string,
	overrides: Record<string, string> = {}
) {
	const files = {
		"package.json": JSON.stringify({
			private: true,
			type: "module",
			workspaces: ["packages/*"],
		}),
		"pnpm-workspace.yaml": "packages:\n  - packages/*\n",
		"tsconfig.json": JSON.stringify({
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				target: "ESNext",
				strict: true,
				types: [],
				verbatimModuleSyntax: true,
				paths: {
					"@demo/source": ["./packages/source/src/index.ts"],
					"@demo/source/*": ["./packages/source/src/*"],
					"@demo/destination": ["./packages/destination/src/index.ts"],
				},
			},
			include: ["packages/**/*.ts"],
		}),
		"packages/source/package.json": JSON.stringify({
			name: "@demo/source",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/destination/package.json": JSON.stringify({
			name: "@demo/destination",
			exports: { ".": "./src/index.ts" },
		}),
		"packages/source/src/index.ts":
			'export { moveMe } from "./move-me";\nexport { stayHere } from "./stay-here";\n',
		[SOURCE]: "export function moveMe(): number { return 1; }\n",
		"packages/source/src/stay-here.ts": "export const stayHere = { id: 2 };\n",
		"packages/destination/src/index.ts": "export const existing = 0;\n",
		"packages/source/src/ordinary.ts":
			'import { moveMe } from "@demo/source";\nexport const result = moveMe();\n',
		[CONSUMER]: consumer,
		...overrides,
	};
	const dir = await makeFixture("move-barrel-calls", files, {
		outsideRepo: true,
	});
	return { dir, files };
}

test("preserves source-only mock and dynamic import while moving ordinary consumers (#278)", async () => {
	const consumer = [
		"declare const vi: { mock(path: string, factory: () => object): void };",
		'vi.mock("@demo/source", () => ({ stayHere: { id: 3 } }));',
		"export async function loadStayHere() {",
		'  const { stayHere } = await import("@demo/source");',
		"  return stayHere;",
		"}",
	].join("\n");
	const { dir, files } = await fixture(consumer);
	const project = loadProject(path.join(dir, "tsconfig.json"));
	const before = await runTypeCheckDetailed(project);
	expect(before.incomplete).toBe(false);
	expect(before.errors).toEqual([]);
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(true);
	expect(
		preview.edits.some((edit) => edit.file === path.join(dir, CONSUMER))
	).toBe(false);
	for (const [file, original] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(original);
	}
	const applied = await moveInFixture(dir, SOURCE, TARGET);
	expect(applied).toEqual(preview);
	expect(await Bun.file(path.join(dir, CONSUMER)).text()).toBe(consumer);
	expect(await Bun.file(path.join(dir, SOURCE)).exists()).toBe(false);
	expect(await Bun.file(path.join(dir, TARGET)).text()).toBe(files[SOURCE]);
	for (const [file, original] of Object.entries(files)) {
		if (file === SOURCE) {
			continue;
		}
		expect(await Bun.file(path.join(dir, file)).text()).toBe(
			applyStructuredEdits(
				original,
				preview.edits.filter((edit) => edit.file === path.join(dir, file))
			)
		);
	}
	expect(
		await Bun.file(path.join(dir, "packages/source/src/ordinary.ts")).text()
	).toContain('from "@demo/destination"');
	expect(
		await Bun.file(path.join(dir, "packages/source/src/index.ts")).text()
	).toBe('export { stayHere } from "./stay-here";\n');
	expect(
		await Bun.file(path.join(dir, "packages/destination/src/index.ts")).text()
	).toContain("export * from './move-me'");
	const after = await runTypeCheckDetailed(project);
	expect(after.incomplete).toBe(false);
	expect(after.errors).toEqual([]);
});

test.each([
	'const { EXPORT: local } = await import("@demo/source");',
	'const value = (await import("@demo/source")).EXPORT;',
	'const value = (await import("@demo/source"))["EXPORT"];',
	'const { EXPORT: local } = require("@demo/source");',
	'const value = require("@demo/source").EXPORT;',
	'vi.mock("@demo/source", () => ({ EXPORT: 1 }));',
	'vi.doMock("@demo/source", function () { return { EXPORT: 1 }; });',
	'jest.mock("@demo/source", () => ({ "EXPORT": 1 }));',
	'jest.doMock("@demo/source", () => ({ EXPORT() { return 1; } }));',
	'vitest.mock("@demo/source", () => ({ EXPORT: 1 }));',
	'mock.module("@demo/source", () => ({ EXPORT: 1 }));',
])("routes only the moved export in %s", async (template) => {
	const remaining = template.replaceAll("EXPORT", "stayHere");
	const moved = template.replaceAll("EXPORT", "moveMe");
	// Two calls on the same line must retain separate identities and edit spans.
	const consumer = `${remaining} ${moved}\n`;
	const { dir } = await fixture(consumer);
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(true);
	const expected = `${remaining} ${moved.replaceAll("@demo/source", "@demo/destination")}\n`;
	expect(
		applyStructuredEdits(
			consumer,
			preview.edits.filter((edit) => edit.file === path.join(dir, CONSUMER))
		)
	).toBe(expected);
	const applied = await moveInFixture(dir, SOURCE, TARGET);
	expect(applied).toEqual(preview);
	expect(await Bun.file(path.join(dir, CONSUMER)).text()).toBe(expected);
});

test.each([
	[
		'const { moveMe, stayHere } = await import("@demo/source");',
		"both moved and remaining exports",
	],
	[
		'const { moveMe, stayHere } = require("@demo/source");',
		"both moved and remaining exports",
	],
	[
		'vi.mock("@demo/source", () => ({ moveMe: 1, stayHere: 2 }));',
		"both moved and remaining exports",
	],
	['const module = await import("@demo/source");', "unknown export usage"],
	[
		'import("@demo/source").then(module => module.moveMe);',
		"unknown export usage",
	],
	[
		'const { stayHere, ...rest } = await import("@demo/source");',
		"unknown export usage",
	],
	[
		'const { [key]: value } = await import("@demo/source");',
		"unknown export usage",
	],
	[
		'const value = (await import("@demo/source"))[key];',
		"unknown export usage",
	],
	['const module = require("@demo/source");', "unknown export usage"],
	['vi.mock("@demo/source");', "unknown export usage"],
	['vi.unmock("@demo/source");', "unknown export usage"],
	['vi.mock("@demo/source", factory);', "unknown export usage"],
	[
		'vi.mock("@demo/source", async () => ({ moveMe: 1 }));',
		"unknown export usage",
	],
	[
		'vi.mock("@demo/source", function* () { return { moveMe: 1 }; });',
		"unknown export usage",
	],
	[
		'vi.mock("@demo/source", () => ({ __proto__: actual }));',
		"unknown export usage",
	],
	[
		'vi.mock("@demo/source", () => ({ ...actual, moveMe: 1 }));',
		"unknown export usage",
	],
	['vi.mock("@demo/source", () => ({ [key]: 1 }));', "unknown export usage"],
	[
		'vi.mock("@demo/source", () => { if (flag) return actual; return { moveMe: 1 }; });',
		"unknown export usage",
	],
])("refuses ambiguous barrel usage without writing: %s", async (consumer, reason) => {
	const { dir, files } = await fixture(consumer);
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(false);
	expect(preview.errors).toContainEqual(
		expect.objectContaining({
			file: path.join(dir, CONSUMER),
			recoverable: false,
			message: expect.stringContaining(reason),
		})
	);
	// Force cannot make an unknown module surface safe to redirect.
	const applied = await moveInFixture(dir, SOURCE, TARGET, false, true);
	expect(applied).toEqual(preview);
	for (const [file, original] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(original);
	}
	expect(await Bun.file(path.join(dir, TARGET)).exists()).toBe(false);
});

test("preserves barrel require.resolve while redirecting direct calls to a moved module", async () => {
	const consumer = [
		'const sourcePath = require.resolve("@demo/source");',
		'vi.mock("@demo/source/move-me");',
		'const module = await import("@demo/source/move-me");',
		'const required = require("@demo/source/move-me");',
	].join("\n");
	const { dir } = await fixture(consumer);
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(true);
	expect(await moveInFixture(dir, SOURCE, TARGET)).toEqual(preview);
	expect(await Bun.file(path.join(dir, CONSUMER)).text()).toBe(
		consumer.replaceAll("@demo/source/move-me", "@demo/destination")
	);
});

test.each([
	['export { moveMe as renamed } from "./move-me";', "renamed"],
	['export * as namespace from "./move-me";', "namespace"],
])("refuses moved barrel aliases that the destination will not expose: %s", async (barrelExport, name) => {
	const consumer = `const { ${name} } = await import("@demo/source");`;
	const { dir, files } = await fixture(consumer, {
		"packages/source/src/index.ts": `${barrelExport}\nexport { stayHere } from "./stay-here";\n`,
		"packages/source/src/ordinary.ts": "export {};\n",
	});
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(false);
	expect(preview.errors).toContainEqual(
		expect.objectContaining({
			message: expect.stringContaining("unknown export usage"),
			recoverable: false,
		})
	);
	expect(await moveInFixture(dir, SOURCE, TARGET)).toEqual(preview);
	for (const [file, original] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(original);
	}
});

test("routes unchanged export names through nested wildcard barrels", async () => {
	const consumer =
		'const { stayHere } = await import("@demo/source"); const { moveMe } = await import("@demo/source");';
	const { dir } = await fixture(consumer, {
		"packages/source/src/index.ts":
			'export * from "./nested";\nexport { stayHere } from "./stay-here";\n',
		"packages/source/src/nested.ts": 'export { moveMe } from "./move-me";\n',
	});
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(true);
	expect(await moveInFixture(dir, SOURCE, TARGET)).toEqual(preview);
	expect(await Bun.file(path.join(dir, CONSUMER)).text()).toBe(
		'const { stayHere } = await import("@demo/source"); const { moveMe } = await import("@demo/destination");'
	);
});

test("refuses ambiguous wildcard ownership instead of routing a shadowing export", async () => {
	const consumer = 'const { moveMe } = await import("@demo/source");';
	const { dir, files } = await fixture(consumer, {
		"packages/source/src/index.ts":
			'export * from "./move-me";\nexport const moveMe = 2;\n',
		"packages/source/src/ordinary.ts": "export {};\n",
	});
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(false);
	expect(await moveInFixture(dir, SOURCE, TARGET)).toEqual(preview);
	for (const [file, original] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(original);
	}
});

test.each([
	false,
	true,
])("CLI and MCP match library preview and refusal (ambiguous: %s)", async (ambiguous) => {
	const consumer = ambiguous
		? 'const module = await import("@demo/source");'
		: 'const { stayHere } = await import("@demo/source"); const { moveMe } = await import("@demo/source");';
	const { dir, files } = await fixture(consumer);
	const source = path.join(dir, SOURCE);
	const target = path.join(dir, TARGET);
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	const expectedEdits = serializeStructuredEdits(preview.edits, (file) =>
		path.relative(dir, file)
	);
	const cli = await runCli([
		"move",
		source,
		target,
		"-p",
		dir,
		"--dry-run",
		"--json",
	]);
	const cliPayload: { success: boolean; edits: SerializedEdit[] } = JSON.parse(
		cli.stdout
	);
	const mcpPayload = parseMcpTextPayload<{
		success: boolean;
		edits: SerializedEdit[];
	}>(
		await moveTool({
			source,
			target,
			project: dir,
			dryRun: true,
			force: false,
			verify: false,
			verbose: false,
		})
	);
	for (const result of [cliPayload, mcpPayload]) {
		expect(result.success).toBe(!ambiguous);
		expect(result.edits).toEqual(expectedEdits);
	}
	expect(cli.exitCode).toBe(ambiguous ? 1 : 0);
	for (const [file, original] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(original);
	}
});

test("applied moved-only dynamic imports execute and mocks retain their intended targets", async () => {
	const consumer = [
		"export const mocked: string[] = [];",
		"const vi = { mock(specifier: string, _factory: () => object) { mocked.push(specifier); } };",
		'vi.mock("@demo/source", () => ({ stayHere: { id: 3 } }));',
		'vi.mock("@demo/source", () => ({ moveMe: () => 4 }));',
		"export async function values() {",
		'  const { stayHere } = await import("@demo/source");',
		'  const { moveMe } = await import("@demo/source");',
		"  return [stayHere.id, moveMe()];",
		"}",
	].join("\n");
	const { dir } = await fixture(consumer);
	const result = await moveInFixture(dir, SOURCE, TARGET);
	expect(result.success).toBe(true);
	const checked = await runTypeCheckDetailed(
		loadProject(path.join(dir, "tsconfig.json"))
	);
	expect(checked.incomplete).toBe(false);
	expect(checked.errors).toEqual([]);
	const processResult = Bun.spawn(
		[
			process.execPath,
			"--eval",
			`import { mocked, values } from "./${CONSUMER}"; console.log(JSON.stringify({ mocked, values: await values() }));`,
		],
		{ cwd: dir, stdout: "pipe", stderr: "pipe" }
	);
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(processResult.stdout).text(),
		new Response(processResult.stderr).text(),
		processResult.exited,
	]);
	expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
	expect(JSON.parse(stdout)).toEqual({
		mocked: ["@demo/source", "@demo/destination"],
		values: [2, 1],
	});
});
