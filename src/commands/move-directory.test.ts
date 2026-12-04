import { expect, test } from "bun:test";
import { applyStructuredEdits } from "../core/text-changes.ts";
import {
	executeMoveDirectory,
	serializeMoveDirectoryOutcome,
} from "../index.ts";
import { moveDirectoryTool } from "../mcp-tools/mutating.ts";
import { parseMcpTextPayload } from "./__test-helpers.ts";
import { planMoveDirectory } from "./move-directory-plan.ts";
import { directoryFixture } from "./move-directory-test-helpers.ts";
import { runMutationPlanning } from "./mutation-planning.ts";

test("[BDD:DIRM-002,DIRM-018] CLI, MCP and library expose the same whole-tree preview", async () => {
	const { files, project, source, target } = await directoryFixture();
	const options = {
		source,
		target,
		project: project.tsconfigPath,
		verify: false,
	};
	const library = await executeMoveDirectory(
		{ ...options, dryRun: true },
		project
	);
	if (!library.result) {
		throw new Error("Missing directory result");
	}
	const cli = await files.runJson([
		"move-directory",
		source,
		target,
		"--dry-run",
		"--no-verify",
		"--json",
	]);
	const mcp = parseMcpTextPayload(await moveDirectoryTool(options));
	expect(cli).toEqual(mcp);
	expect(cli).toEqual(
		JSON.parse(
			JSON.stringify(
				serializeMoveDirectoryOutcome(library.result, library, project.rootDir)
			)
		)
	);
	expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
	expect(await Bun.file(files.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:DIRM-001,DIRM-018] ${surface} applies the exact consolidated preview`, async () => {
		const { files, project, source, target } = await directoryFixture();
		const options = {
			source,
			target,
			project: project.tsconfigPath,
			verify: false,
		};
		const plan = await planMoveDirectory(source, target, project);
		const before = new Map(
			await Promise.all(
				project.files.map(
					async (file) => [file, await Bun.file(file).text()] as const
				)
			)
		);
		let result: { success: boolean };
		if (surface === "cli") {
			result = await files.runJson([
				"move-directory",
				source,
				target,
				"--no-verify",
				"--json",
			]);
		} else if (surface === "mcp") {
			result = parseMcpTextPayload(
				await moveDirectoryTool({ ...options, dryRun: false })
			);
		} else {
			result = await executeMoveDirectory(options, project);
		}
		expect(result.success).toBe(true);
		const moved = new Map(
			plan.result.movedFiles.map(({ from, to }) => [from, to])
		);
		for (const [file, content] of before) {
			const final = moved.get(file) ?? file;
			expect(await Bun.file(final).text()).toBe(
				applyStructuredEdits(
					content,
					plan.result.edits.filter((edit) => edit.file === final)
				)
			);
		}
	});
}

test("[BDD:DIRM-018] disposable worker retains exact compact plan and omits preview proofs", async () => {
	const { project, source, target } = await directoryFixture();
	const args: Parameters<typeof planMoveDirectory> = [source, target, project];
	const local = await planMoveDirectory(...args);
	const worker = await runMutationPlanning({
		kind: "move-directory",
		args,
		compactWrites: true,
	});
	expect(worker.result).toEqual(local.result);
	expect(worker.inputs).toEqual(local.inputs);
	expect(worker.scope).toEqual(local.scope);
	expect(worker.paths).toEqual(local.paths);
	expect(worker.writes.every((write) => write.content === undefined)).toBe(
		true
	);
	const preview = await runMutationPlanning({
		kind: "move-directory",
		args,
		previewOnly: true,
	});
	expect(preview.result).toEqual(local.result);
	expect(preview.writes).toEqual([]);
	expect(preview.inputs).toBeUndefined();
	expect(preview.paths).toBeUndefined();
});
