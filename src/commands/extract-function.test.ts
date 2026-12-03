import { expect, test } from "bun:test";
import path from "node:path";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import {
	type ExtractFunctionResult,
	executeExtractFunction,
} from "../index.ts";
import { extractFunctionTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import {
	EXTRACTION_FILES,
	EXTRACTION_SOURCE,
	makeFunctionExtractionFixture,
} from "./extract-function-test-helpers.ts";

type ExtractionJson = Omit<ExtractFunctionResult, "edits"> & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

test("[BDD:EFUN-007,EFUN-008] CLI, MCP and library expose identical typed previews without writes or history", async () => {
	const { fixture, project, options, args } =
		await makeFunctionExtractionFixture();
	const library = await executeExtractFunction(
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
		await extractFunctionTool({ ...options, journal: true })
	);
	expect(mcp).toEqual(cli);
	expect(mcp.dryRun).toBe(true);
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
	expect(mcp.edits).toEqual(
		serializeStructuredEdits(library.result?.edits ?? [], (file) =>
			path.relative(project.rootDir, file)
		)
	);
	for (const [file, content] of Object.entries(EXTRACTION_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:EFUN-002,EFUN-004,EFUN-008] ${surface} applies exactly the preview and preserves execution`, async () => {
		const { fixture, project, options, args } =
			await makeFunctionExtractionFixture();
		const preview = await executeExtractFunction(
			{ ...options, dryRun: true },
			project
		);
		let result: { success: boolean };
		if (surface === "cli") {
			result = await fixture.runJson<ExtractionJson>(args);
		} else if (surface === "mcp") {
			result = parseMcpTextPayload<ExtractionJson>(
				await extractFunctionTool({ ...options, dryRun: false })
			);
		} else {
			result = await executeExtractFunction(options, project);
		}
		expect(result.success).toBe(true);
		expect(await Bun.file(options.file).text()).toBe(
			applyStructuredEdits(EXTRACTION_SOURCE, preview.result?.edits ?? [])
		);
		expect((await import(fixture.path("consumer.ts"))).result).toBe(14);
		for (const file of ["consumer.ts", "keep.txt"] as const) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(
				EXTRACTION_FILES[file]
			);
		}
	});
}

for (const example of [
	{ name: "bad name", workspace: false, empty: false, code: "InvalidName" },
	{ name: "calculate", workspace: false, empty: false, code: "NameConflict" },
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
	test(`[BDD:EFUN-005,EFUN-006,EFUN-008] ${example.code} refusal matches across surfaces even with force`, async () => {
		const { fixture, project, options } = await makeFunctionExtractionFixture();
		const request = {
			...options,
			name: example.name,
			workspace: example.workspace,
			end: example.empty ? options.start : options.end,
			dryRun: true,
			force: true,
			journal: true,
		};
		const library = await executeExtractFunction(request, project);
		const cli = await fixture.run([
			"extract-function",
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
			await extractFunctionTool(request)
		);
		expect(mcp).toEqual(report);
		for (const result of [library.result, report, mcp]) {
			expect(result?.success).toBe(false);
			expect(result?.errors[0]?.code).toBe(example.code);
			expect(result?.edits).toEqual([]);
		}
		expect(await Bun.file(options.file).text()).toBe(EXTRACTION_SOURCE);
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}

for (const flag of ["start", "end"]) {
	test(`[BDD:EFUN-005] CLI validates --${flag} before project loading`, async () => {
		const { fixture } = await makeFunctionExtractionFixture();
		for (const value of [undefined, "-1", "1.5", "NaN", "Infinity"]) {
			const args = [
				"extract-function",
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
