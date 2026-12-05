import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { makeProject } from "./__test-helpers.ts";
import { executeRefactorBatch } from "./refactor-batch.ts";

test("a changed inherited path mapping aborts the batch before any writes", async () => {
	const source =
		'import { support } from "@dependency";\nexport function selected() { return support(); }\n';
	const aliasConfig = (target: string) =>
		JSON.stringify({ compilerOptions: { paths: { "@dependency": [target] } } });
	const replacement = aliasConfig("./replacement.ts");
	const project = await makeProject({
		name: "batch-scope-mapping",
		outsideRepo: true,
		tsconfig: {
			extends: "./paths.json",
			compilerOptions: {
				module: "esnext",
				moduleResolution: "bundler",
				types: [],
			},
			include: ["**/*.ts"],
		},
		files: {
			"paths.json": aliasConfig("./original.ts"),
			"source.ts": source,
			"original.ts": "export function support() { return 1; }",
			"replacement.ts":
				"export function support() { return 1; }\nMath.random();",
		},
	});
	const report = await executeRefactorBatch(
		{
			root: project.dir,
			steps: [
				{
					kind: "move-declaration",
					file: "source.ts",
					target: "moved.ts",
					position: source.indexOf("selected"),
				},
			],
		},
		false,
		(progress) => {
			if (progress.detail === "Checking baseline TypeScript diagnostics") {
				writeFileSync(project.path("paths.json"), replacement);
			}
		}
	);
	expect(report.success).toBe(false);
	expect(report.error).toContain("Refactor plan is stale:");
	expect(report.error).toContain("paths.json");
	expect(report.checkpoint).toBeUndefined();
	expect(await Bun.file(project.path("paths.json")).text()).toBe(replacement);
	expect(await Bun.file(project.path("source.ts")).text()).toBe(source);
	expect(await Bun.file(project.path("moved.ts")).exists()).toBe(false);
}, 20_000);

test("a later declaration move validates references to its virtual source", async () => {
	const source = "export type selected = string;\n";
	const position = source.indexOf("selected");
	const project = await makeProject({
		name: "batch-scope-virtual-source",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"source.ts": source,
			"consumer.ts":
				'import type { selected } from "./source";\nexport type UsesSelection = selected;',
		},
	});
	const report = await executeRefactorBatch(
		{
			root: project.dir,
			steps: [
				{
					kind: "move-declaration",
					file: "source.ts",
					target: "nested/intermediate.ts",
					position,
				},
				{
					kind: "move-declaration",
					file: "nested/intermediate.ts",
					target: "final.ts",
					position,
				},
			],
		},
		false
	);
	expect(report.error).toBeUndefined();
	expect(report.success).toBe(true);
	expect(await Bun.file(project.path("final.ts")).text()).toBe(source);
	expect(await Bun.file(project.path("consumer.ts")).text()).toContain(
		'from "./final"'
	);
}, 20_000);
