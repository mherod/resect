import { expect, test } from "bun:test";
import { rename, unlink } from "node:fs/promises";
import path from "node:path";
import { createProjectFixtures } from "../commands/__test-helpers.ts";
import { similarTool } from "../mcp-tools/analysis.ts";
import { runIsolatedReadOnlyTool } from "../mcp-tools/isolated-read-only.ts";
import { mapConcurrent } from "./concurrency.ts";
import { analyzeSimilarity } from "./similarity.ts";

const makeProject = createProjectFixtures();
const declaration =
	"export function calculate(value: number) { const next = value + 2; return next * next; }";
const twoDeclarations = `${declaration}\n${declaration.replace("calculate", "other")}`;
// Keep every scenario on the report worker path, including after a deletion.
const reportFiles = 2048;

async function largeProject() {
	const project = await makeProject({
		name: "similarity-report-cache",
		outsideRepo: true,
		git: { commit: false },
		tsconfig: { include: ["*.ts"] },
		files: { "a.ts": declaration, "b.ts": declaration },
	});
	const padding = Array.from(
		{ length: reportFiles - 2 },
		(_, index) => `empty-${index}.ts`
	);
	await mapConcurrent(padding, async (file) => {
		await Bun.write(project.path(file), "export {};");
	});
	return project;
}

test("large reports match isolated analysis without exposing cached objects", async () => {
	const { dir } = await largeProject();
	const initial = await analyzeSimilarity(dir);
	expect(initial.totalFiles).toBe(reportFiles);
	expect(initial.totalFunctions).toBe(2);
	expect(initial.groups).toHaveLength(1);
	initial.groups.length = 0;
	expect((await analyzeSimilarity(dir)).groups).toHaveLength(1);
	expect(
		await runIsolatedReadOnlyTool({
			kind: "similar",
			args: [dir, { maxGroups: 0 }],
		})
	).toEqual(await similarTool(dir, { maxGroups: 0 }));
});

test("large reports refresh exclusions on a warm file set", async () => {
	const project = await largeProject();
	const { dir } = project;
	expect((await analyzeSimilarity(dir)).totalFunctions).toBe(2);
	await Bun.write(project.path(".gitignore"), "b.ts\n");
	const ignored = await analyzeSimilarity(dir);
	expect(ignored.totalFunctions).toBe(1);
	expect(ignored.warnings).toHaveLength(1);
	expect(
		(await analyzeSimilarity({ directory: dir, includeIgnored: true }))
			.totalFunctions
	).toBe(2);
	await unlink(project.path(".gitignore"));
	expect((await analyzeSimilarity(dir)).totalFunctions).toBe(2);
});

test("large reports invalidate changed declarations, additions and removals", async () => {
	const project = await largeProject();
	const { dir } = project;
	expect((await analyzeSimilarity(dir)).totalFunctions).toBe(2);
	await Bun.write(project.path("b.ts"), twoDeclarations);
	expect((await analyzeSimilarity(dir)).totalFunctions).toBe(3);
	await Bun.write(project.path("c.ts"), declaration);
	expect((await analyzeSimilarity(dir)).totalFunctions).toBe(4);
	await unlink(project.path("b.ts"));
	expect((await analyzeSimilarity(dir)).totalFunctions).toBe(2);
});

test("large reports refresh renames and mixed changes at the same file count", async () => {
	const project = await largeProject();
	const { dir } = project;
	expect((await analyzeSimilarity(dir)).groups).toHaveLength(1);
	await rename(project.path("b.ts"), project.path("d.ts"));
	const renamed = await analyzeSimilarity(dir);
	expect(
		renamed.groups[0]?.functions.map((fn) => path.basename(fn.file))
	).toEqual(["a.ts", "d.ts"]);
	await Bun.write(project.path("a.ts"), "export {};");
	await unlink(project.path("d.ts"));
	await Bun.write(project.path("e.ts"), twoDeclarations);
	const mixed = await analyzeSimilarity(dir);
	expect(mixed.totalFunctions).toBe(2);
	expect(mixed.totalFiles).toBe(reportFiles);
	expect(
		mixed.groups[0]?.functions.map((fn) => path.basename(fn.file))
	).toEqual(["e.ts", "e.ts"]);
});
