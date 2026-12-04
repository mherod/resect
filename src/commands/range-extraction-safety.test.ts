import { afterEach, describe, expect, test } from "bun:test";
import { symlink, unlink } from "node:fs/promises";
import { loadProjectDirect } from "../core/project.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import {
	RANGE_EXTRACTION_CASES,
	type RangeExtractionResult,
} from "./range-extraction-test-helpers.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

for (const extraction of RANGE_EXTRACTION_CASES) {
	describe(extraction.command, () => {
		const {
			execute: executeExtraction,
			plan: planExtraction,
			makeFixture: makeExtractionFixture,
			source,
		} = extraction;

		for (const change of [
			"source",
			"configuration",
			"membership",
			"unreadable",
			"symlink",
		] as const) {
			test(`[BDD:EFUN-009,ETYP-009,LCON-009] stale ${change} refuses the entire extraction before writing`, async () => {
				const { fixture, project, options } = await makeExtractionFixture();
				const plan = await planExtraction(
					options.file,
					options.name,
					options.start,
					options.end,
					project
				);
				expect(plan.result.success).toBe(true);
				if (change === "source") {
					await Bun.write(options.file, `${source}// later\n`);
				}
				if (change === "configuration") {
					await Bun.write(
						fixture.path("tsconfig.json"),
						'{"compilerOptions":{"module":"CommonJS"},"include":["**/*.ts"]}'
					);
				}
				if (change === "membership") {
					await Bun.write(fixture.path("new.ts"), "export const added = 1;");
				}
				if (change === "symlink") {
					await Bun.write(fixture.path("stored.txt"), source);
					await unlink(options.file);
					await symlink(fixture.path("stored.txt"), options.file);
				}
				let writes = 0;
				setRuntime({
					...bunRuntime,
					fs: {
						...bunRuntime.fs,
						writeFile: async () => {
							writes++;
							throw new Error("stale plan wrote a file");
						},
						readFile: async (file) => {
							if (change === "unreadable" && file === options.file) {
								throw new Error("source became unreadable");
							}
							return bunRuntime.fs.readFile(file);
						},
					},
				});
				const before = await Bun.file(options.file).text();
				await applyModuleMutationPlan<RangeExtractionResult>(plan);
				expect(plan.result.success).toBe(false);
				expect(plan.result.errors[0]?.code).toBe("StaleSource");
				expect(writes).toBe(0);
				expect(await Bun.file(options.file).text()).toBe(before);
			});
		}

		for (const change of ["declaration", "package", "candidate"] as const) {
			test(`[BDD:EFUN-009,ETYP-009,LCON-009] a changed compiler ${change} invalidates inferred types before writes`, async () => {
				const statement = extraction.contextSelection;
				const source = extraction.contextSource;
				const fixture = await makeProject({
					name: "extraction-type-context",
					outsideRepo: true,
					tsconfig: "bundler",
					files: {
						"source.ts": source,
						"node_modules/external/package.json": '{"types":"./index.d.ts"}',
						"node_modules/external/index.d.ts":
							"export interface Value { value: number }",
						"node_modules/external/other.d.ts":
							"export interface Value { value: number }",
					},
				});
				const file = fixture.path("source.ts");
				const start = source.indexOf(statement);
				const plan = await planExtraction(
					file,
					"extractValue",
					start,
					start + statement.length,
					loadProjectDirect(fixture.path("tsconfig.json"))
				);
				expect(plan.result.success).toBe(true);
				if (change === "declaration") {
					await Bun.write(
						fixture.path("node_modules/external/index.d.ts"),
						"export interface Value { value: string }"
					);
				}
				if (change === "package") {
					await Bun.write(
						fixture.path("node_modules/external/package.json"),
						'{"types":"./other.d.ts"}'
					);
				}
				if (change === "candidate") {
					// This previously absent file takes precedence over package metadata.
					await Bun.write(
						fixture.path("node_modules/external.ts"),
						"export interface Value { value: string }"
					);
				}
				await applyModuleMutationPlan<RangeExtractionResult>(plan);
				expect(plan.result.success).toBe(false);
				expect(plan.result.errors[0]?.code).toBe("StaleSource");
				expect(await Bun.file(file).text()).toBe(source);
			});
		}

		test("[BDD:EFUN-005,EFUN-006,ETYP-005,LCON-005] semantic refusal never starts verification, history, or writes even with force", async () => {
			const { fixture, project, options } = await makeExtractionFixture(true);
			let verificationCalls = 0;
			let journalCalls = 0;
			let writes = 0;
			setRuntime({
				...bunRuntime,
				fs: {
					...bunRuntime.fs,
					writeFile: async () => {
						writes++;
						throw new Error("refusal attempted a write");
					},
				},
			});
			const result = await executeExtraction(
				{
					...options,
					name: "bad name",
					force: true,
					verify: true,
					journal: true,
				},
				project,
				{
					dependencies: {
						runWithTypecheckGuard: async () => {
							verificationCalls++;
							throw new Error("refusal attempted verification");
						},
						prepareOperationJournal: async (_directory, enabled) => {
							if (enabled) {
								journalCalls++;
							}
							return null;
						},
					},
				}
			);
			expect(result.success).toBe(false);
			expect(result.result?.errors[0]?.code).toBe("InvalidName");
			expect(result.result?.edits).toEqual([]);
			expect(writes).toBe(0);
			expect(verificationCalls).toBe(0);
			expect(journalCalls).toBe(0);
			expect(await Bun.file(options.file).text()).toBe(source);
			expect(
				await Bun.file(fixture.path(".resect/history.json")).exists()
			).toBe(false);
		});
	});
}
