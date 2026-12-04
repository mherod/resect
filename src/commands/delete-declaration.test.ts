import { expect, test } from "bun:test";
import {
	applyStructuredEdits,
	type SerializedEdit,
} from "../core/text-changes.ts";
import {
	type DeleteDeclarationResult,
	executeDeleteDeclaration,
	serializeDeleteDeclarationOutcome,
} from "../index.ts";
import { deleteDeclarationTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import { planDeleteDeclaration } from "./delete-declaration-plan.ts";
import {
	DELETION_FILES,
	DELETION_SOURCE,
	makeDeletionFixture,
} from "./delete-declaration-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

type DeletionJson = Omit<DeleteDeclarationResult, "edits"> & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

test("[BDD:DDEL-007,DDEL-008] public surfaces explain identical exact previews without writes", async () => {
	const { fixture, options, args, project } = await makeDeletionFixture();
	const library = await executeDeleteDeclaration(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(library.success).toBe(true);
	const cli = await fixture.runJson<DeletionJson>([
		...args,
		"--dry-run",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<DeletionJson>(
		await deleteDeclarationTool({ ...options, journal: true })
	);
	expect(mcp).toEqual(cli);
	expect(library.result).toBeDefined();
	if (!library.result) {
		throw new Error("Missing deletion result");
	}
	expect(cli).toEqual(
		JSON.parse(
			JSON.stringify(
				serializeDeleteDeclarationOutcome(
					library.result,
					library,
					project.rootDir
				)
			)
		)
	);
	expect(cli.selectedDeclaration).toMatchObject({
		file: "source.ts",
		name: "selected",
		kind: "function",
		position: options.position,
	});
	expect(cli.coverage).toEqual({ complete: true, scannedFiles: 3 });
	expect(cli.protection).toEqual({
		checked: true,
		exported: false,
		packageEntrypoint: false,
		packageBinEntrypoint: false,
		conventionEntrypoint: false,
		traceReasons: [],
	});
	expect(cli.references).toEqual([]);
	expect(cli.edits).toHaveLength(1);
	expect(cli.selectedDeclaration.removedText).toBe(
		"/** Remove selected docs. */\nfunction selected(value: number): number { return value + fee; }"
	);
	expect(cli.edits[0]?.oldText).toBe(
		`${cli.selectedDeclaration.removedText} // Keep trailing.\n`
	);
	expect(cli.edits[0]?.newText).toBe(" // Keep trailing.\n");
	for (const [file, content] of Object.entries(DELETION_FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:DDEL-001,DDEL-008] ${surface} applies exactly the preview and preserves retained exports`, async () => {
		const { fixture, options, args, project } = await makeDeletionFixture();
		const preview = await executeDeleteDeclaration(
			{ ...options, dryRun: true },
			project
		);
		let applied: { success: boolean };
		if (surface === "cli") {
			applied = await fixture.runJson<DeletionJson>(args);
		} else if (surface === "mcp") {
			applied = parseMcpTextPayload<DeletionJson>(
				await deleteDeclarationTool({ ...options, dryRun: false })
			);
		} else {
			applied = await executeDeleteDeclaration(options, project);
		}
		expect(applied.success).toBe(true);
		expect(await Bun.file(options.file).text()).toBe(
			applyStructuredEdits(DELETION_SOURCE, preview.result?.edits ?? [])
		);
		expect(await Bun.file(options.file).text()).toContain(" // Keep trailing.");
		expect((await import(fixture.path("consumer.ts"))).result).toBe(5);
		for (const [file, content] of Object.entries(DELETION_FILES).filter(
			([name]) => name !== "source.ts"
		)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
	});
}

test("[BDD:DDEL-008] disposable worker returns the same plain plan and applies it", async () => {
	const { fixture, options, project } = await makeDeletionFixture();
	const args: Parameters<typeof planDeleteDeclaration> = [
		options.file,
		options.position,
		project,
	];
	const local = await planDeleteDeclaration(...args);
	const worker = await runMutationPlanning({
		kind: "delete-declaration",
		args,
		compactWrites: true,
	});
	expect(worker.result).toEqual(local.result);
	expect(worker.scope).toEqual(local.scope);
	expect(worker.inputs).toEqual(local.inputs);
	await applyModuleMutationPlan(worker);
	expect(await Bun.file(options.file).text()).toBe(
		applyStructuredEdits(DELETION_SOURCE, local.result.edits)
	);
	expect(await Bun.file(fixture.path("keep.txt")).text()).toBe("unrelated\n");
});

for (const workspace of [false, true]) {
	test(`[BDD:DDEL-007,DDEL-009] invalid selection and workspace refuse on every surface (workspace=${workspace})`, async () => {
		const { fixture, options, project } = await makeDeletionFixture();
		const position = workspace ? options.position : 0;
		const request = {
			...options,
			position,
			workspace,
			force: true,
			dryRun: true,
			journal: true,
		};
		const library = await executeDeleteDeclaration(request, project);
		const cli = await fixture.run([
			"delete-declaration",
			options.file,
			"--position",
			String(position),
			"--no-verify",
			"--json",
			"--force",
			"--dry-run",
			"--journal",
			...(workspace ? ["--workspace"] : []),
		]);
		expect(cli.exitCode).toBe(1);
		const report = JSON.parse(cli.stdout) as DeletionJson;
		expect(
			parseMcpTextPayload<DeletionJson>(await deleteDeclarationTool(request))
		).toEqual(report);
		for (const result of [library.result, report]) {
			expect(result?.errors[0]?.code).toBe(
				workspace ? "InvalidScope" : "InvalidPosition"
			);
			expect(result?.edits).toEqual([]);
		}
		expect(await Bun.file(options.file).text()).toBe(DELETION_SOURCE);
	});
}

test("[BDD:DDEL-007] missing and malformed positions cannot silently select a declaration", async () => {
	const { fixture, options } = await makeDeletionFixture();
	for (const flags of [
		[],
		["--position", "-1"],
		["--position", "1.5"],
		["--position", "NaN"],
	]) {
		const result = await fixture.run([
			"delete-declaration",
			options.file,
			...flags,
			"--json",
		]);
		expect(result.exitCode).toBe(1);
	}
	expect(await Bun.file(options.file).text()).toBe(DELETION_SOURCE);
});
