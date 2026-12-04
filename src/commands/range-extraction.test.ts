import { describe, expect, test } from "bun:test";
import path from "node:path";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import {
	type ExtractConstantResult,
	type ExtractFunctionResult,
	type ExtractTypeResult,
	executeExtractConstant,
	executeExtractFunction,
	executeExtractType,
} from "../index.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import { RANGE_EXTRACTION_CASES } from "./range-extraction-test-helpers.ts";

type ExtractionJson = (
	| Omit<ExtractFunctionResult, "edits">
	| Omit<ExtractTypeResult, "edits">
	| Omit<ExtractConstantResult, "edits">
) & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

for (const extraction of RANGE_EXTRACTION_CASES) {
	describe(extraction.command, () => {
		const {
			tool: extractionTool,
			makeFixture: makeExtractionFixture,
			files: fixtureFiles,
			source,
		} = extraction;
		const executeExtraction = {
			"extract-function": executeExtractFunction,
			"extract-type": executeExtractType,
			"extract-constant": executeExtractConstant,
		}[extraction.command];

		test("[BDD:EFUN-007,EFUN-008,ETYP-007,ETYP-008,LCON-007,LCON-008] CLI, MCP and library expose identical typed previews without writes or history", async () => {
			const { fixture, project, options, args } = await makeExtractionFixture();
			const library = await executeExtraction(
				{ ...options, dryRun: true, journal: true },
				project
			);
			expect(library.success).toBe(true);
			const cli = await fixture.runJson<ExtractionJson>([
				...args,
				"--dry-run",
				"--journal",
			]);
			const mcp = parseMcpTextPayload<ExtractionJson>(
				await extractionTool({ ...options, journal: true })
			);
			expect(Object.keys(cli)[0]).toBe("success");
			expect(Object.keys(mcp)).toEqual(Object.keys(cli));
			expect(mcp).toEqual(cli);
			expect(mcp.dryRun).toBe(true);
			if ("extractedFunction" in mcp) {
				expect(mcp.extractedFunction).toEqual({
					file: "source.ts",
					name: options.name,
					start: options.start,
					end: options.end,
					parameters: [
						{ name: "price", type: "number" },
						{ name: "quantity", type: "number" },
						{ name: "fee", type: "number" },
					],
					output: { name: "total", kind: "const", type: "number" },
				});
			} else if ("extractedType" in mcp) {
				expect(mcp.extractedType).toEqual({
					file: "source.ts",
					name: options.name,
					start: options.start,
					end: options.end,
					typeParameters: [],
				});
			} else {
				expect(mcp.extractedConstant).toEqual({
					file: "source.ts",
					name: options.name,
					start: options.start,
					end: options.end,
				});
			}
			expect(mcp.edits).toEqual(
				serializeStructuredEdits(library.result?.edits ?? [], (file) =>
					path.relative(project.rootDir, file)
				)
			);
			for (const [file, content] of Object.entries(fixtureFiles)) {
				expect(await Bun.file(fixture.path(file)).text()).toBe(content);
			}
			expect(
				await Bun.file(fixture.path(".resect/history.json")).exists()
			).toBe(false);
		});

		for (const surface of ["cli", "mcp", "library"] as const) {
			test(`[BDD:EFUN-002,EFUN-004,EFUN-008,ETYP-001,ETYP-004,ETYP-007,ETYP-008,LCON-001,LCON-004,LCON-007,LCON-008] ${surface} applies exactly the preview and preserves execution`, async () => {
				const { fixture, project, options, args } =
					await makeExtractionFixture();
				const preview = await executeExtraction(
					{ ...options, dryRun: true },
					project
				);
				let result: { success: boolean };
				if (surface === "cli") {
					result = await fixture.runJson<ExtractionJson>(args);
				} else if (surface === "mcp") {
					result = parseMcpTextPayload<ExtractionJson>(
						await extractionTool({ ...options, dryRun: false })
					);
				} else {
					result = await executeExtraction(options, project);
				}
				expect(result.success).toBe(true);
				expect(await Bun.file(options.file).text()).toBe(
					applyStructuredEdits(source, preview.result?.edits ?? [])
				);
				expect((await import(fixture.path("consumer.ts"))).result).toBe(
					extraction.result
				);
				for (const [file, content] of Object.entries(fixtureFiles)) {
					if (file !== "source.ts") {
						expect(await Bun.file(fixture.path(file)).text()).toBe(content);
					}
				}
			});
		}

		for (const example of [
			{ name: "bad name", workspace: false, empty: false, code: "InvalidName" },
			{
				name: extraction.conflictingName,
				workspace: false,
				empty: false,
				code: "NameConflict",
			},
			{
				name: "calculateTotal",
				workspace: true,
				empty: false,
				code: "InvalidScope",
			},
			{
				name: "calculateTotal",
				workspace: false,
				empty: true,
				code: "InvalidPosition",
			},
		] as const) {
			test(`[BDD:EFUN-005,EFUN-006,EFUN-008,ETYP-005,ETYP-008,LCON-005,LCON-008] ${example.code} refusal matches across surfaces even with force`, async () => {
				const { fixture, project, options } = await makeExtractionFixture();
				const request = {
					...options,
					name: example.name,
					workspace: example.workspace,
					end: example.empty ? options.start : options.end,
					dryRun: true,
					force: true,
					journal: true,
				};
				const library = await executeExtraction(request, project);
				const cli = await fixture.run([
					extraction.command,
					request.file,
					request.name,
					"--start",
					String(request.start),
					"--end",
					String(request.end),
					"--dry-run",
					"--force",
					"--journal",
					"--no-verify",
					"--json",
					...(example.workspace ? ["--workspace"] : []),
				]);
				expect(cli.exitCode).toBe(1);
				const report = JSON.parse(cli.stdout) as ExtractionJson;
				const mcp = parseMcpTextPayload<ExtractionJson>(
					await extractionTool(request)
				);
				expect(mcp).toEqual(report);
				for (const result of [library.result, report, mcp]) {
					expect(result?.success).toBe(false);
					expect(result?.errors[0]?.code).toBe(example.code);
					expect(result?.edits).toEqual([]);
				}
				expect(await Bun.file(options.file).text()).toBe(source);
				expect(
					await Bun.file(fixture.path(".resect/history.json")).exists()
				).toBe(false);
			});
		}

		for (const flag of ["start", "end"]) {
			test(`[BDD:EFUN-005,ETYP-005,LCON-005] CLI validates --${flag} before project loading`, async () => {
				const { fixture } = await makeExtractionFixture();
				for (const value of [undefined, "-1", "1.5", "NaN", "Infinity"]) {
					const args = [
						extraction.command,
						"missing.ts",
						"helper",
						...(flag === "start" ? ["--end", "10"] : ["--start", "0"]),
						...(value === undefined ? [] : [`--${flag}`, value]),
					];
					const result = await fixture.run(args);
					expect(result.exitCode).toBe(1);
					expect(result.stderr).toContain(`--${flag}`);
					expect(result.stderr).not.toContain("Could not find tsconfig");
				}
			});
		}
	});
}
