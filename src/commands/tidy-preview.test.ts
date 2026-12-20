import { expect, test } from "bun:test";
import { loadProject } from "../core/project.ts";
import {
	applyStructuredEdits,
	applyTidyFixes,
	buildTidyReport,
	formatUnifiedDiff,
	previewTidyFixes,
	type SerializedEdit,
	serializeStructuredEdits,
	type TidyOptions,
} from "../index.ts";
import { tidyTool } from "../mcp-tools/hygiene.ts";
import {
	createProjectFixtures,
	parseMcpTextPayload,
	runGitCommand,
} from "./__test-helpers.ts";
import {
	type PlannedMoveChange,
	previewPlannedTidyEdits,
} from "./tidy-plans.ts";

const makeProject = createProjectFixtures();
const tsconfig = {
	compilerOptions: {
		types: [],
		module: "preserve",
		moduleResolution: "bundler",
		paths: { "@/*": ["./src/*"] },
	},
	include: ["src/**/*.ts"],
};

interface TidyPayload {
	success: boolean;
	edits: SerializedEdit[];
	report: { edits: SerializedEdit[] };
}

test("alias and file move previews replay the final import through CLI, MCP and library", async () => {
	const before =
		'// preserve\r\nimport { helper } from "../utils/helper";\r\nhelper();\r\n';
	const after = before.replace("../utils/helper", "@/feature/helper");
	const file = "feature/use.ts";
	const f = await makeProject({
		name: "tidy-alias-move",
		git: true,
		outsideRepo: true,
		tsconfig,
		files: {
			"src/feature/use.ts": before,
			"src/utils/helper.ts": "export function helper() { return 1; }\n",
		},
	});
	const options: TidyOptions = {
		directory: f.path("src"),
		experimental: true,
		fix: true,
		dryRun: true,
		fixCategories: ["alias-normalisation", "file-moves"],
		aliasPrefer: "alias",
	};
	const preview = await previewTidyFixes(
		await buildTidyReport(options),
		options
	);
	const edits = preview.report.edits;
	const serialized = serializeStructuredEdits(edits);
	const cli = await f.runJson<{ edits: SerializedEdit[] }>([
		"tidy",
		"src",
		"--experimental",
		"--json",
		"--dry-run",
		"--fix=alias-normalisation,file-moves",
		"--alias-prefer=alias",
	]);
	const mcp = parseMcpTextPayload<TidyPayload>(
		await tidyTool(options.directory, options)
	);
	expect(preview.success).toBe(true);
	expect(mcp.success).toBe(true);
	expect(mcp.edits).toEqual(serialized);
	expect(mcp.report.edits).toEqual(serialized);
	expect(cli.edits).toEqual(serialized);
	expect(await runGitCommand(f.dir, ["status", "--porcelain"])).toBe("");
	const applied = parseMcpTextPayload<TidyPayload>(
		await tidyTool(options.directory, { ...options, dryRun: false })
	);
	expect(applied.success).toBe(true);
	expect(applied.edits).toEqual(serialized);
	expect(await Bun.file(f.path("src/feature/use.ts")).text()).toBe(after);
	expect(await Bun.file(f.path("src/feature/helper.ts")).exists()).toBe(true);
	expect(edits.map((edit) => edit.file)).toEqual([file]);
	expect(applyStructuredEdits(before, edits)).toBe(after);
	expect(edits[0]?.line).toBe(2);
	expect(formatUnifiedDiff(edits)).toContain("@@ -2,1 +2,1 @@");
});

test("two moves into the same directory produce one original-coordinate consumer edit", async () => {
	const before =
		'import { a } from "../lib/a";\nimport { b } from "../lib/b";\nexport const sum = a+b;\n';
	const f = await makeProject({
		name: "tidy-two-moves",
		git: true,
		outsideRepo: true,
		tsconfig,
		files: {
			"src/app/use.ts": before,
			"src/lib/a.ts": "export const a=1;\n",
			"src/lib/b.ts": "export const b=2;\n",
		},
	});
	const args = ["tidy", "src", "--experimental", "--fix=file-moves", "--json"];
	const preview = await f.runJson<{ edits: SerializedEdit[] }>([
		...args,
		"--dry-run",
	]);
	expect(await runGitCommand(f.dir, ["status", "--porcelain"])).toBe("");
	const result = await f.runJson<{
		edits: SerializedEdit[];
		applied: unknown[];
	}>(args);
	expect(result.applied).toHaveLength(2);
	expect(result.edits).toEqual(preview.edits);
	const after = await Bun.file(f.path("src/app/use.ts")).text();
	expect(after).toBe(before.replaceAll("../lib/", "./"));
	expect(preview.edits).toEqual([
		{
			file: "app/use.ts",
			start: 0,
			end: before.indexOf("export"),
			oldText: before.slice(0, before.indexOf("export")),
			newText: after.slice(0, after.indexOf("export")),
		},
	]);
});

test("a text change travels to the moved file and retains the original change limit", async () => {
	const source =
		'import { base } from "./base";\nexport const local = base + 1;\nexport const value = local + 1;\n';
	const f = await makeProject({
		name: "tidy-text-before-move",
		git: true,
		outsideRepo: true,
		tsconfig,
		files: {
			"src/lib/base.ts": "export const base=1;\n",
			"src/lib/value.ts": source,
			"src/app/use.ts":
				'import { value } from "../lib/value";\nexport const result=value;\n',
		},
	});
	const options: TidyOptions = {
		directory: f.path("src"),
		experimental: true,
		fix: true,
		fixCategories: ["dead-exports", "file-moves"],
	};
	const report = await buildTidyReport(options);
	const blocked = await applyTidyFixes(report, { ...options, maxChanges: 1 });
	expect(blocked.success).toBe(false);
	expect(blocked.errors[0]).toContain("planned 2 change");
	expect(await runGitCommand(f.dir, ["status", "--porcelain"])).toBe("");
	const preview = await previewTidyFixes(report, options);
	expect(blocked.report.edits).toEqual(preview.report.edits);
	const result = await applyTidyFixes(report, options);
	expect(result.success).toBe(true);
	expect(result.report.applied).toHaveLength(2);
	expect(result.report.edits).toEqual(preview.report.edits);
	const after = await Bun.file(f.path("src/app/value.ts")).text();
	expect(after).toBe(
		source
			.replace("./base", "../lib/base")
			.replace("export const local", "const local")
	);
	expect(preview.report.edits.map((edit) => edit.file).sort()).toEqual([
		"app/use.ts",
		"app/value.ts",
	]);
	expect(
		applyStructuredEdits(
			source,
			preview.report.edits.filter((edit) => edit.file === "app/value.ts")
		)
	).toBe(after);
});

test("a rejected move and an unchanged relocation contribute no edits", async () => {
	const f = await makeProject({
		name: "tidy-no-move-edits",
		outsideRepo: true,
		tsconfig,
		files: { "src/empty.ts": "", "src/taken.ts": "export {};\n" },
	});
	const from = f.path("src/empty.ts");
	const move = (target: string): PlannedMoveChange => ({
		kind: "move",
		source: from,
		target: f.path(target),
		category: "file-moves",
		exportName: target,
	});
	const project = loadProject(f.path("tsconfig.json"));
	const edits = await previewPlannedTidyEdits(
		[move("src/taken.ts"), move("src/new.ts")],
		f.dir,
		project
	);
	expect(edits).toEqual([]);
	expect(await Bun.file(from).exists()).toBe(true);
	expect(await Bun.file(f.path("src/new.ts")).exists()).toBe(false);
});
