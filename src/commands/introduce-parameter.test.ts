import { expect, test } from "bun:test";
import {
	applyStructuredEdits,
	type SerializedEdit,
} from "../core/text-changes.ts";
import {
	executeIntroduceParameter,
	type IntroduceParameterResult,
	serializeIntroduceParameterOutcome,
} from "../index.ts";
import { introduceParameterTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import {
	INTRODUCTION_FILES,
	makeParameterIntroductionFixture,
} from "./introduce-parameter-test-helpers.ts";

type IntroductionJson = Omit<IntroduceParameterResult, "edits"> & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

test("[BDD:IPAR-008,IPAR-009] all public surfaces expose the exact preview with no writes or history", async () => {
	const { fixture, project, options, args } =
		await makeParameterIntroductionFixture();
	const library = await executeIntroduceParameter(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(library.success).toBe(true);
	if (!library.result) {
		throw new Error(
			"The successful introduction returned no structured result."
		);
	}
	const expected = JSON.parse(
		JSON.stringify(
			serializeIntroduceParameterOutcome(
				library.result,
				library,
				project.rootDir
			)
		)
	);
	const cli = await fixture.runJson<IntroductionJson>([
		...args,
		"--dry-run",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<IntroductionJson>(
		await introduceParameterTool({ ...options, journal: true })
	);
	expect(cli).toEqual(expected);
	expect(mcp).toEqual(expected);
	expect(mcp.dryRun).toBe(true);
	expect(mcp.callCount).toBe(1);
	expect(mcp.introducedParameter).toMatchObject({
		file: "source.ts",
		name: "rate",
		start: options.start,
		end: options.end,
		type: "number",
		value: "0.9",
	});
	for (const [file, content] of Object.entries(INTRODUCTION_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:IPAR-001,IPAR-003,IPAR-009] ${surface} applies the preview and preserves argument effects`, async () => {
		const { fixture, project, options, args } =
			await makeParameterIntroductionFixture();
		const preview = await executeIntroduceParameter(
			{ ...options, dryRun: true },
			project
		);
		let result: { success: boolean };
		if (surface === "cli") {
			result = await fixture.runJson<IntroductionJson>(args);
		} else if (surface === "mcp") {
			result = parseMcpTextPayload<IntroductionJson>(
				await introduceParameterTool({ ...options, dryRun: false })
			);
		} else {
			result = await executeIntroduceParameter(options, project);
		}
		expect(result.success).toBe(true);
		for (const [file, content] of Object.entries(INTRODUCTION_FILES)) {
			const edits = (preview.result?.edits ?? []).filter(
				(edit) => edit.file === fixture.path(file)
			);
			expect(await Bun.file(fixture.path(file)).text()).toBe(
				applyStructuredEdits(content, edits)
			);
		}
		const executed = await import(fixture.path("consumer.ts"));
		expect(executed.result).toBe(9);
		expect(executed.events).toEqual(["price"]);
	});
}

for (const example of [
	{ name: "bad name", empty: false, workspace: false },
	{ name: "price", empty: false, workspace: false },
	{ name: "rate", empty: true, workspace: false },
	{ name: "rate", empty: false, workspace: true },
] as const) {
	test(`[BDD:IPAR-006,IPAR-007,IPAR-009] matching no-write refusal ${JSON.stringify(example)}`, async () => {
		const { fixture, project, options } =
			await makeParameterIntroductionFixture();
		const request = {
			...options,
			name: example.name,
			end: example.empty ? options.start : options.end,
			workspace: example.workspace,
			dryRun: true,
			force: true,
			journal: true,
		};
		const library = await executeIntroduceParameter(request, project);
		const cli = await fixture.run([
			"introduce-parameter",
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
		const mcp = parseMcpTextPayload<IntroductionJson>(
			await introduceParameterTool(request)
		);
		expect(library.success).toBe(false);
		if (!library.result) {
			throw new Error(
				"The refused introduction returned no structured result."
			);
		}
		expect(cli.exitCode).toBe(1);
		expect(JSON.parse(cli.stdout)).toEqual(mcp);
		expect(mcp).toEqual(
			JSON.parse(
				JSON.stringify(
					serializeIntroduceParameterOutcome(
						library.result,
						library,
						project.rootDir
					)
				)
			)
		);
		for (const [file, content] of Object.entries(INTRODUCTION_FILES)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}
