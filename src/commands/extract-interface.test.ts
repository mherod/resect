import { expect, test } from "bun:test";
import { applyStructuredEdits } from "../core/text-changes.ts";
import {
	executeExtractInterface,
	serializeExtractInterfaceOutcome,
} from "../index.ts";
import { extractInterfaceTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import { planExtractInterface } from "./extract-interface-plan.ts";
import {
	INTERFACE_FILES,
	INTERFACE_SOURCE,
	makeInterfaceFixture,
} from "./extract-interface-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

type InterfaceJson = ReturnType<typeof serializeExtractInterfaceOutcome>;

test("[BDD:CINT-001,CINT-011,CINT-020] CLI, MCP and library expose the exact same preview", async () => {
	const { fixture, options, project, args } = await makeInterfaceFixture();
	const library = await executeExtractInterface(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(library.result).toBeDefined();
	if (!library.result) {
		throw new Error("Missing interface preview");
	}
	const expected = serializeExtractInterfaceOutcome(
		library.result,
		library,
		project.rootDir
	);
	const cli = await fixture.runJson<InterfaceJson>([
		...args,
		"--dry-run",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<InterfaceJson>(
		await extractInterfaceTool({ ...options, journal: true })
	);
	expect(JSON.stringify(cli)).toBe(JSON.stringify(expected));
	expect(JSON.stringify(mcp)).toBe(JSON.stringify(expected));
	expect(cli.extractedInterface).toMatchObject({
		file: "source.ts",
		className: "Repository",
		name: "RepositoryContract",
		members: ["id", "load"],
		exported: true,
	});
	for (const [file, content] of Object.entries(INTERFACE_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:CINT-003,CINT-005,CINT-020] ${surface} applies the planned contract with unchanged runtime`, async () => {
		const { fixture, options, project, args } = await makeInterfaceFixture();
		const preview = await executeExtractInterface(
			{ ...options, dryRun: true },
			project
		);
		let applied: { success: boolean };
		if (surface === "cli") {
			applied = await fixture.runJson<InterfaceJson>(args);
		} else if (surface === "mcp") {
			applied = parseMcpTextPayload<InterfaceJson>(
				await extractInterfaceTool({ ...options, dryRun: false })
			);
		} else {
			applied = await executeExtractInterface(options, project);
		}
		expect(applied.success).toBe(true);
		expect(await Bun.file(options.file).text()).toBe(
			applyStructuredEdits(INTERFACE_SOURCE, preview.result?.edits ?? [])
		);
		expect((await import(fixture.path("consumer.ts"))).result).toBe(7);
		expect(await Bun.file(fixture.path("keep.txt")).text()).toBe("unrelated\n");
	});
}

test("[BDD:CINT-011,CINT-012] isolated worker preserves plain selection, compact writes and compiler proof", async () => {
	const { options, project } = await makeInterfaceFixture();
	const { file, name, position, members } = options;
	const args: Parameters<typeof planExtractInterface> = [
		file,
		{ name, position, members },
		project,
	];
	const local = await planExtractInterface(...args);
	const preview = await runMutationPlanning({
		kind: "extract-interface",
		args,
		previewOnly: true,
	});
	const apply = await runMutationPlanning({
		kind: "extract-interface",
		args,
		compactWrites: true,
	});
	expect(preview.result).toEqual(local.result);
	expect(preview.writes).toEqual([]);
	expect(preview.scope).toBeUndefined();
	expect(apply.scope?.compilerContext).toEqual(local.scope?.compilerContext);
	expect(apply.writes.every((write) => write.content === undefined)).toBe(true);
	await applyModuleMutationPlan(apply);
	expect(await Bun.file(file).text()).toBe(
		applyStructuredEdits(INTERFACE_SOURCE, local.result.edits)
	);
});

test("[BDD:CINT-006,CINT-020] CLI validates explicit members before loading any project", async () => {
	const { fixture } = await makeInterfaceFixture();
	for (const members of [undefined, "{", "[]", "[1]", '["load","load"]']) {
		const result = await fixture.run([
			"extract-interface",
			"missing.ts",
			"Reader",
			"--position",
			"0",
			...(members === undefined ? [] : ["--members", members]),
		]);
		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("--members");
		expect(result.stderr).not.toContain("Could not find tsconfig");
	}
});

test("[BDD:CINT-006,CINT-008,CINT-020] library and MCP refuse unsupported scope and invalid selection", async () => {
	const { fixture, options, project } = await makeInterfaceFixture();
	for (const invalid of [
		{ workspace: true },
		{ name: "Repository" },
		{ members: ["hidden"] },
		{ position: -1 },
	]) {
		const request = {
			...options,
			...invalid,
			force: true,
			journal: true,
			dryRun: true,
		};
		const result = await executeExtractInterface(request, project);
		const mcp = parseMcpTextPayload<InterfaceJson>(
			await extractInterfaceTool(request)
		);
		expect(result.success).toBe(false);
		expect(mcp.errors[0]?.code).toBe(result.result?.errors[0]?.code);
		expect(mcp.edits).toEqual([]);
	}
	expect(await Bun.file(options.file).text()).toBe(INTERFACE_SOURCE);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});
