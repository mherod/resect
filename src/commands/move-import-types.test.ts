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

const cases = [
	{
		name: "retained-inline-type",
		before: '{ moveMe, stayHere, type StayInfo } from "@demo/source";',
		after: [
			'{ moveMe } from "@demo/destination";',
			'{ stayHere, type StayInfo } from "@demo/source";',
		],
	},
	{
		name: "moved-inline-type",
		before: '{ moveMe, type MoveInfo, stayHere } from "@demo/source";',
		after: [
			'{ moveMe, type MoveInfo } from "@demo/destination";',
			'{ stayHere } from "@demo/source";',
		],
	},
	{
		name: "mixed-aliases",
		before:
			'{ moveMe as moved, type MoveInfo as Moving, stayHere as retained, type StayInfo as Staying } from "@demo/source";',
		after: [
			'{ moveMe as moved, type MoveInfo as Moving } from "@demo/destination";',
			'{ stayHere as retained, type StayInfo as Staying } from "@demo/source";',
		],
	},
	{
		name: "only-moved-type",
		before: '{ type MoveInfo as Info, stayHere } from "@demo/source";',
		after: [
			'type { MoveInfo as Info } from "@demo/destination";',
			'{ stayHere } from "@demo/source";',
		],
	},
	{
		name: "only-retained-type",
		before: '{ moveMe, type StayInfo as Info } from "@demo/source";',
		after: [
			'{ moveMe } from "@demo/destination";',
			'type { StayInfo as Info } from "@demo/source";',
		],
	},
	{
		name: "type-statement",
		before:
			'type { MoveInfo as Moving, StayInfo as Staying } from "@demo/source";',
		after: [
			'type { MoveInfo as Moving } from "@demo/destination";',
			'type { StayInfo as Staying } from "@demo/source";',
		],
	},
	{
		name: "all-moved",
		before: '{ moveMe as moved, type MoveInfo as Info } from "@demo/source";',
		after: [
			'{ moveMe as moved, type MoveInfo as Info } from "@demo/destination";',
		],
	},
	{
		name: "all-retained",
		before: '{ stayHere, type StayInfo } from "@demo/source";',
		after: ['{ stayHere, type StayInfo } from "@demo/source";'],
	},
];

async function typeImportFixture() {
	const files: Record<string, string> = {
		"package.json": JSON.stringify({ private: true, type: "module" }),
		"pnpm-workspace.yaml": "packages:\n  - packages/*\n",
		"tsconfig.json": JSON.stringify({
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				verbatimModuleSyntax: true,
				strict: true,
				types: [],
				paths: {
					"@demo/source": ["./packages/source/src/index.ts"],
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
		[SOURCE]:
			"export function moveMe(): number { return 1; }\nexport type MoveInfo = { value: number };\n",
		"packages/source/src/stay-here.ts":
			"export type StayInfo = { id: number };\nexport const stayHere: StayInfo = { id: 2 };\n",
		"packages/source/src/index.ts":
			'export { moveMe, type MoveInfo } from "./move-me";\nexport { stayHere, type StayInfo } from "./stay-here";\n',
		"packages/destination/src/index.ts": "export const existing = 0;\n",
	};
	const expected = new Map<string, string>();
	for (const kind of ["import", "export"]) {
		for (const scenario of cases) {
			const file = `packages/source/src/${kind}-${scenario.name}.ts`;
			files[file] = `${kind} ${scenario.before}\n`;
			expected.set(
				file,
				`${scenario.after.map((statement) => `${kind} ${statement}`).join("\n")}\n`
			);
		}
	}
	const dir = await makeFixture("move-import-types", files, {
		outsideRepo: true,
	});
	return { dir, files, expected };
}

test("cross-package splits preserve type-only bindings, aliases and preview parity (#277)", async () => {
	const { dir, files, expected } = await typeImportFixture();
	const project = loadProject(path.join(dir, "tsconfig.json"));
	const before = await runTypeCheckDetailed(project);
	expect(before.incomplete).toBe(false);
	expect(before.errors).toEqual([]);

	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(true);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
	}
	expect(await Bun.file(path.join(dir, TARGET)).exists()).toBe(false);

	const applied = await moveInFixture(dir, SOURCE, TARGET);
	expect(applied).toEqual(preview);
	expect(await Bun.file(path.join(dir, SOURCE)).exists()).toBe(false);
	const after = await runTypeCheckDetailed(project);
	expect(after.incomplete).toBe(false);
	expect(after.errors).toEqual([]);

	for (const [file, content] of Object.entries(files)) {
		const outputFile = path.join(dir, file === SOURCE ? TARGET : file);
		expect(await Bun.file(outputFile).text()).toBe(
			applyStructuredEdits(
				content,
				preview.edits.filter((edit) => edit.file === outputFile)
			)
		);
	}
	for (const [file, content] of expected) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
	}
});

test("a conflicting cross-package move leaves mixed type imports untouched (#277)", async () => {
	const { dir, files } = await typeImportFixture();
	const existing = "export const occupied = true;\n";
	await Bun.write(path.join(dir, TARGET), existing);
	const result = await moveInFixture(dir, SOURCE, TARGET);
	expect(result.success).toBe(false);
	expect(result.edits).toEqual([]);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
	}
	expect(await Bun.file(path.join(dir, TARGET)).text()).toBe(existing);
});

test("CLI and MCP expose the same type-preserving split preview as the library (#277)", async () => {
	const { dir, files } = await typeImportFixture();
	const source = path.join(dir, SOURCE);
	const target = path.join(dir, TARGET);
	const preview = await moveInFixture(dir, SOURCE, TARGET, true);
	expect(preview.success).toBe(true);
	const edits = serializeStructuredEdits(preview.edits, (file) =>
		path.relative(dir, file)
	);
	const cli = await runCli([
		"move",
		source,
		target,
		"--dry-run",
		"--json",
		"-p",
		dir,
	]);
	expect(cli.exitCode).toBe(0);
	const cliResult: { success: boolean; edits: SerializedEdit[] } = JSON.parse(
		cli.stdout
	);
	expect(cliResult.success).toBe(true);
	expect(cliResult.edits).toEqual(edits);
	const mcpResult = parseMcpTextPayload<{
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
	expect(mcpResult.success).toBe(true);
	expect(mcpResult.edits).toEqual(edits);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(path.join(dir, file)).text()).toBe(content);
	}
	expect(await Bun.file(target).exists()).toBe(false);
});
