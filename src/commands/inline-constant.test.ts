import { expect, test } from "bun:test";
import path from "node:path";
import {
	applyStructuredEdits,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { executeInlineConstant } from "../index.ts";
import { inlineConstantTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import type {
	InlineConstantResult,
	serializeInlineConstantOutcome,
} from "./inline-constant.ts";
import { planInlineConstant } from "./inline-constant-plan.ts";
import {
	INLINING_FILES,
	INLINING_SOURCE,
	makeInliningFixture,
} from "./inline-constant-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

type InliningJson = ReturnType<typeof serializeInlineConstantOutcome>;

test("[BDD:LINL-001,LINL-010,LINL-019] all surfaces return identical exact previews without writes", async () => {
	const { fixture, project, options, args } = await makeInliningFixture();
	const library = await executeInlineConstant(
		{ ...options, dryRun: true, journal: true },
		project
	);
	const cli = await fixture.runJson<InliningJson>([
		...args,
		"--dry-run",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<InliningJson>(
		await inlineConstantTool({ ...options, journal: true })
	);
	expect(library.success).toBe(true);
	expect(mcp).toEqual(cli);
	expect(cli.edits).toEqual(
		serializeStructuredEdits(library.result?.edits ?? [], (file) =>
			path.relative(project.rootDir, file)
		)
	);
	expect(cli.inlinedConstant).toMatchObject({
		file: "source.ts",
		name: "selected",
		position: options.position,
		initializer: "2 + 3",
	});
	expect(cli.dryRun).toBe(true);
	for (const [file, content] of Object.entries(INLINING_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:LINL-002,LINL-003,LINL-019] ${surface} applies exactly the preview`, async () => {
		const { fixture, project, options, args } = await makeInliningFixture();
		const preview = await executeInlineConstant(
			{ ...options, dryRun: true },
			project
		);
		let result: { success: boolean };
		if (surface === "cli") {
			result = await fixture.runJson<InliningJson>(args);
		} else if (surface === "mcp") {
			result = parseMcpTextPayload<InliningJson>(
				await inlineConstantTool({ ...options, dryRun: false })
			);
		} else {
			result = await executeInlineConstant(options, project);
		}
		expect(result.success).toBe(true);
		expect(await Bun.file(options.file).text()).toBe(
			applyStructuredEdits(INLINING_SOURCE, preview.result?.edits ?? [])
		);
		expect((await import(fixture.path("consumer.ts"))).result).toBe(20);
		for (const [file, content] of Object.entries(INLINING_FILES)) {
			if (file !== "source.ts") {
				expect(await Bun.file(fixture.path(file)).text()).toBe(content);
			}
		}
	});
}

test("[BDD:LINL-010,LINL-011,LINL-019] disposable planning preserves compact edits and compiler proofs", async () => {
	const { project, options } = await makeInliningFixture();
	const args: Parameters<typeof planInlineConstant> = [
		options.file,
		{ position: options.position },
		project,
	];
	const local = await planInlineConstant(...args);
	const preview = await runMutationPlanning({
		kind: "inline-constant",
		args,
		previewOnly: true,
	});
	const apply = await runMutationPlanning({
		kind: "inline-constant",
		args,
		compactWrites: true,
	});
	expect(local.result.success).toBe(true);
	expect(preview.result).toEqual(local.result);
	expect(apply.result).toEqual(local.result);
	expect(preview.writes).toEqual([]);
	expect(preview.scope).toBeUndefined();
	expect(apply.scope?.compilerContext).toEqual(local.scope?.compilerContext);
	expect(apply.writes.every((write) => write.content === undefined)).toBe(true);
	await applyModuleMutationPlan<InlineConstantResult>(apply);
	expect(await Bun.file(options.file).text()).toBe(
		applyStructuredEdits(INLINING_SOURCE, local.result.edits)
	);
});

for (const example of [
	{ position: -1, workspace: false, code: "InvalidPosition" },
	{ position: 0, workspace: true, code: "InvalidScope" },
	{ position: 0, workspace: false, code: "UnsupportedTarget" },
] as const) {
	test(`[BDD:LINL-006,LINL-009,LINL-019] ${example.code} refuses through library and MCP`, async () => {
		const { fixture, project, options } = await makeInliningFixture();
		const request = {
			...options,
			...example,
			force: true,
			journal: true,
			dryRun: true,
		};
		const library = await executeInlineConstant(request, project);
		const mcp = parseMcpTextPayload<InliningJson>(
			await inlineConstantTool(request)
		);
		expect(library.result?.errors[0]?.code).toBe(example.code);
		expect(mcp.errors[0]?.code).toBe(example.code);
		expect(mcp.edits).toEqual([]);
		expect(await Bun.file(options.file).text()).toBe(INLINING_SOURCE);
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
	});
}

test("[BDD:LINL-001,LINL-019] CLI validates position before project loading", async () => {
	const { fixture } = await makeInliningFixture();
	for (const position of [undefined, "-1", "1.5", "NaN", "Infinity"]) {
		const result = await fixture.run([
			"inline-constant",
			"missing.ts",
			...(position === undefined ? [] : ["--position", position]),
		]);
		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("--position");
		expect(result.stderr).not.toContain("Could not find tsconfig");
	}
});
