import { expect, test } from "bun:test";
import { applyStructuredEdits } from "../core/text-changes.ts";
import {
	executeChangeSignature,
	serializeChangeSignatureOutcome,
} from "../index.ts";
import { changeSignatureTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import {
	makeSignatureFixture,
	SIGNATURE_FILES,
} from "./change-signature-test-helpers.ts";

test("[BDD:SIG-005,SIG-009,SIG-010] all public surfaces expose the same complete preview and MCP defaults to preview", async () => {
	const { fixture, project, options, args } = await makeSignatureFixture();
	const library = await executeChangeSignature(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(library.success).toBe(true);
	if (!library.result) {
		throw new Error("Successful preview has no result.");
	}
	const expected = serializeChangeSignatureOutcome(
		library.result,
		library,
		project.rootDir
	);
	const cli = await fixture.runJson([...args, "--dry-run", "--journal"]);
	const mcp = parseMcpTextPayload(
		await changeSignatureTool({ ...options, journal: true })
	);
	expect(cli).toEqual(expected);
	expect(mcp).toEqual(expected);
	for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(original);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "library", "mcp"] as const) {
	test(`[BDD:SIG-002,SIG-009,SIG-010] ${surface} applies the exact preview and preserves values`, async () => {
		const { fixture, project, options, args } = await makeSignatureFixture();
		const preview = await executeChangeSignature(
			{ ...options, dryRun: true },
			project
		);
		let result: { success: boolean };
		if (surface === "cli") {
			result = await fixture.runJson(args);
		} else if (surface === "mcp") {
			result = parseMcpTextPayload(
				await changeSignatureTool({ ...options, dryRun: false })
			);
		} else {
			result = await executeChangeSignature(options, project);
		}
		expect(result.success).toBe(true);
		for (const [file, original] of Object.entries(SIGNATURE_FILES)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(
				applyStructuredEdits(
					original,
					(preview.result?.edits ?? []).filter(
						(edit) => edit.file === fixture.path(file)
					)
				)
			);
		}
		expect((await import(fixture.path("consumer.ts"))).result).toBe("x3");
	});
}

test("[BDD:SIG-006,SIG-007,SIG-010] semantic refusals match across surfaces even with force", async () => {
	const { fixture, project, options } = await makeSignatureFixture();
	const request = {
		...options,
		parameters: [],
		dryRun: true,
		force: true,
		journal: true,
	};
	const library = await executeChangeSignature(request, project);
	if (!library.result) {
		throw new Error("Semantic refusal has no structured result.");
	}
	const cli = await fixture.run([
		"change-signature",
		request.file,
		"--position",
		String(request.position),
		"--parameters",
		"[]",
		"--dry-run",
		"--force",
		"--journal",
		"--no-verify",
		"--json",
	]);
	expect(cli.exitCode).toBe(1);
	expect(JSON.parse(cli.stdout)).toEqual(
		serializeChangeSignatureOutcome(library.result, library, project.rootDir)
	);
	expect(
		parseMcpTextPayload<Record<string, unknown>>(
			await changeSignatureTool(request)
		)
	).toEqual(JSON.parse(cli.stdout));
	expect(library.result.edits).toEqual([]);
});

test("[BDD:SIG-006] CLI rejects invalid mapping and position before loading the project", async () => {
	const { fixture } = await makeSignatureFixture();
	for (const [position, parameters] of [
		["-1", "[]"],
		["1.5", "[]"],
		["0", "{}"],
		["0", "invalid"],
		["0", '[{"from":0,"extra":true}]'],
	] as const) {
		const result = await fixture.run([
			"change-signature",
			"missing.ts",
			"--position",
			position,
			"--parameters",
			parameters,
		]);
		expect(result.exitCode).toBe(1);
		expect(result.stderr).not.toContain("Could not find tsconfig");
	}
});
