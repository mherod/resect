import { expect, spyOn, test } from "bun:test";
import { rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { collectFunctionsFromFiles } from "../core/similarity.ts";
import type { TidyOptions } from "../types/tidy.ts";
import { createProjectFixtures } from "./__test-helpers.ts";
import { buildTidyReport, previewTidyFixes } from "./tidy.ts";
import { TidyRun } from "./tidy-context.ts";
import {
	buildTidyReportWithContext,
	collectTidyFunctions,
} from "./tidy-report.ts";

const makeProject = createProjectFixtures();
const config = {
	compilerOptions: { types: [], target: "ES2022", module: "preserve" },
	include: ["src/**/*.ts"],
};
const subject =
	"export function check(n:number){ const total=n*42; return Math.max(total,2)+3; }\n";
const dead = "export const internal=3; export const total=internal+2;\n";
const collection = await import("../core/similarity-collection.ts");

test("owned syntax and fallback records interleave in file order, including missing, malformed and Vue inputs", async () => {
	const f = await makeProject({
		name: "mixed-syntax",
		outsideRepo: true,
		tsconfig: config,
		files: {
			"src/a.ts": subject,
			"src/b.ts": subject,
			"src/broken.ts": `${subject}export const = ;`,
			"outside.ts": subject,
			"other.vue": subject,
		},
	});
	const snapshot = await new TidyRun({
		directory: f.dir,
		experimental: true,
	}).sources();
	const files = [
		"src/a.ts",
		"outside.ts",
		"src/broken.ts",
		"missing.ts",
		"other.vue",
		"src/b.ts",
	].map((p) => f.path(p));
	const expected = await collectFunctionsFromFiles(files);
	const parsed = spyOn(collection, "collectFileFunctions");
	try {
		const result = await collectTidyFunctions(snapshot.graph, files);
		expect(result).toEqual(expected);
		expect(parsed.mock.calls.map(([f]) => path.basename(f)).sort()).toEqual([
			"missing.ts",
			"other.vue",
			"outside.ts",
		]);
		expect(result.functions.map((item) => path.basename(item.file))).toEqual([
			"a.ts",
			"outside.ts",
			"broken.ts",
			"other.vue",
			"b.ts",
		]);
		expect(
			await collectTidyFunctions(
				{ ...snapshot.graph, program: undefined, programs: [] },
				files
			)
		).toEqual(expected);
		expect(await collectTidyFunctions(snapshot.graph, [])).toEqual({
			totalFiles: 0,
			functions: [],
		});
	} finally {
		parsed.mockRestore();
	}
});

test("scope and category planning share the original snapshot and keep ignored sources out of unused findings", async () => {
	const f = await makeProject({
		name: "tidy-shared",
		outsideRepo: true,
		git: true,
		tsconfig: config,
		files: {
			".gitignore": "src/ignored/\n",
			"src/ignored/base.ts": dead,
			"src/other/b.ts": dead,
			"src/focus/a.ts": dead,
			"src/focus/service.ts": "export const value=1;\n",
			"src/focus/service.test.ts":
				'declare const vi:any; vi.mock("./service",()=>({value:1,old:2}));\n',
		},
	});
	const options: TidyOptions = {
		directory: f.dir,
		scope: f.path("src/focus"),
		experimental: true,
		fix: true,
		dryRun: true,
		fixCategories: ["dead-exports", "mock-cleanup"],
	};
	const run = new TidyRun(options);
	const snapshot = await run.sources();
	expect(await run.sources()).toBe(snapshot);
	expect(snapshot.localGraph).toBe(snapshot.graph);
	const report = await buildTidyReportWithContext(options, snapshot);
	expect(
		report.findings.unused.every((finding) =>
			finding.sourceFile.startsWith("src/focus/")
		)
	).toBe(true);
	const preview = await previewTidyFixes(report, options, run);
	expect(preview.report.edits.map((edit) => edit.file).sort()).toEqual([
		"src/focus/a.ts",
		"src/focus/service.test.ts",
	]);
	const limited = await previewTidyFixes(
		report,
		{ ...options, maxChanges: 1 },
		run
	);
	expect(limited.success).toBe(false);
	expect(limited.report.edits).toEqual(preview.report.edits);
	const whole = await buildTidyReport({ directory: f.dir, experimental: true });
	expect(
		whole.findings.unused.map((finding) => finding.sourceFile)
	).not.toContain("src/ignored/base.ts");
	expect(whole.findings.unused.map((finding) => finding.sourceFile)).toContain(
		"src/other/b.ts"
	);
	expect(await Bun.file(f.path("src/focus/a.ts")).text()).toBe(dead);
	expect(Object.keys(report)).not.toContain("selection");
});

test("later invocations observe warm source additions, removals, replacements and empty scopes", async () => {
	const f = await makeProject({
		name: "tidy-next-source",
		outsideRepo: true,
		tsconfig: config,
		files: { "src/first.ts": dead },
	});
	const directory = f.path("src");
	const names = async () => {
		const report = await buildTidyReport({ directory, experimental: true });
		return [
			...new Set(report.findings.unused.map((finding) => finding.sourceFile)),
		].sort();
	};
	expect(await names()).toEqual(["first.ts"]);
	await writeFile(f.path("src/more.ts"), dead);
	expect(await names()).toEqual(["first.ts", "more.ts"]);
	await rename(f.path("src/first.ts"), f.path("held.ts"));
	expect(await names()).toEqual(["more.ts"]);
	await writeFile(f.path("src/more.ts"), "export {};\n");
	await writeFile(f.path("src/third.ts"), dead);
	expect(await names()).toEqual(["third.ts"]);
	const outside = await buildTidyReport({
		directory,
		scope: f.path("other"),
		experimental: true,
	});
	expect(outside.summary.totalFindings).toBe(0);
});
