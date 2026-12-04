import { expect, test } from "bun:test";
import { lstat } from "node:fs/promises";
import path from "node:path";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import {
	executeMoveDeclaration,
	loadProject,
	type MoveDeclarationResult,
} from "../index.ts";
import { moveDeclarationTool } from "../mcp-tools/mutating.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";

type MovementJson = Omit<MoveDeclarationResult, "edits"> & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

const source =
	"/** A reusable identity. */\nexport function selected<T>(value: T): T { return value; }\nexport function remaining() { return selected(7); }\n";
const files = {
	"source.ts": source,
	"consumer.ts":
		'import { selected as local } from "./source"; export const result = local(3);\n',
	"keep.txt": "unchanged\n",
};

async function fixtureFor(git = false) {
	const fixture = await makeProject({
		name: "declaration-surfaces",
		files,
		tsconfig: "bundler",
		git,
		outsideRepo: true,
	});
	const options = {
		file: fixture.path("source.ts"),
		target: fixture.path("nested/target.ts"),
		position: source.indexOf("selected"),
		verify: false,
	};
	const args = [
		"move-declaration",
		options.file,
		options.target,
		"--position",
		String(options.position),
		"--no-verify",
		"--json",
	];
	const project = loadProject(fixture.path("tsconfig.json"));
	return { fixture, options, args, project };
}

test("[BDD:MDEC-011,MDEC-012] CLI, MCP and public library return identical exact previews without filesystem effects", async () => {
	const { fixture, options, args, project } = await fixtureFor();
	const library = await executeMoveDeclaration(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(library.success).toBe(true);
	const cli = await fixture.runJson<MovementJson>([
		...args,
		"--dry-run",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<MovementJson>(
		await moveDeclarationTool({ ...options, journal: true })
	);
	expect(mcp).toEqual(cli);
	expect(mcp.movedDeclaration).toEqual({
		source: "source.ts",
		target: "nested/target.ts",
		position: options.position,
		name: "selected",
		kind: "function",
	});
	expect(mcp.createdDestination).toBe(true);
	expect(mcp.edits).toEqual(
		serializeStructuredEdits(library.result?.edits ?? [], (file) =>
			path.relative(project.rootDir, file)
		)
	);
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
	expect(
		await lstat(fixture.path("nested")).catch(() => undefined)
	).toBeUndefined();
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

test("[BDD:PREV-001,MDEC-011] dirty declaration previews agree across CLI, MCP and public library", async () => {
	const { fixture, options, args, project } = await fixtureFor(true);
	const dirty = `${source}// retained user edit\n`;
	await Bun.write(options.file, dirty);
	const library = await executeMoveDeclaration(
		{ ...options, dryRun: true, journal: true },
		project
	);
	expect(library.success).toBe(true);
	const cli = await fixture.runJson<MovementJson>([
		...args,
		"--dry-run",
		"--journal",
	]);
	const mcp = parseMcpTextPayload<MovementJson>(
		await moveDeclarationTool({ ...options, journal: true })
	);
	expect(mcp).toEqual(cli);
	expect(mcp.edits).toEqual(
		serializeStructuredEdits(library.result?.edits ?? [], (file) =>
			path.relative(project.rootDir, file)
		)
	);
	expect(await Bun.file(options.file).text()).toBe(dirty);
	expect(await Bun.file(options.target).exists()).toBe(false);
	expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
		false
	);
});

for (const surface of ["cli", "library", "mcp"] as const) {
	test(`[BDD:MDEC-001,MDEC-004,MDEC-011] ${surface} applies exactly the preview and preserves observable values`, async () => {
		const { fixture, options, args, project } = await fixtureFor();
		const preview = await executeMoveDeclaration(
			{ ...options, dryRun: true },
			project
		);
		let outcome: { success: boolean };
		if (surface === "cli") {
			outcome = await fixture.runJson<MovementJson>(args);
		} else if (surface === "mcp") {
			outcome = parseMcpTextPayload<MovementJson>(
				await moveDeclarationTool({ ...options, dryRun: false })
			);
		} else {
			outcome = await executeMoveDeclaration(options, project);
		}
		expect(outcome.success).toBe(true);
		for (const name of ["source.ts", "consumer.ts", "nested/target.ts"]) {
			const before = name in files ? files[name as keyof typeof files] : "";
			expect(await Bun.file(fixture.path(name)).text()).toBe(
				applyStructuredEdits(
					before,
					preview.result?.edits.filter(
						(edit) => edit.file === fixture.path(name)
					) ?? []
				)
			);
		}
		expect((await import(fixture.path("consumer.ts"))).result).toBe(3);
		expect((await import(fixture.path("source.ts"))).remaining()).toBe(7);
		expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
			files["keep.txt"]
		);
	});
}

for (const workspace of [false, true]) {
	test(`[BDD:MDEC-006,MDEC-010] semantic refusals remain identical across surfaces with force (workspace=${workspace})`, async () => {
		const { fixture, options, args, project } = await fixtureFor();
		const selectedPosition = workspace ? options.position : 0;
		const request = {
			...options,
			position: selectedPosition,
			workspace,
			force: true,
			dryRun: true,
			journal: true,
		};
		const library = await executeMoveDeclaration(request, project);
		const cli = await fixture.run([
			...args.slice(0, 3),
			"--position",
			String(selectedPosition),
			"--no-verify",
			"--json",
			"--force",
			"--dry-run",
			"--journal",
			...(workspace ? ["--workspace"] : []),
		]);
		expect(cli.exitCode).toBe(1);
		const report = JSON.parse(cli.stdout) as MovementJson;
		const mcp = parseMcpTextPayload<MovementJson>(
			await moveDeclarationTool(request)
		);
		expect(mcp).toEqual(report);
		for (const result of [library.result, report, mcp]) {
			expect(result?.success).toBe(false);
			expect(result?.errors[0]?.code).toBe(
				workspace ? "InvalidScope" : "InvalidPosition"
			);
			expect(result?.edits).toEqual([]);
		}
		expect(await Bun.file(options.file).text()).toBe(source);
		expect(
			await lstat(fixture.path("nested")).catch(() => undefined)
		).toBeUndefined();
	});
}

test("[BDD:MDEC-006] CLI requires a nonnegative integer position before loading a project", async () => {
	const { fixture } = await fixtureFor();
	for (const value of [undefined, "-1", "1.5", "NaN", "Infinity"]) {
		const result = await fixture.run([
			"move-declaration",
			"missing.ts",
			"target.ts",
			...(value === undefined ? [] : ["--position", value]),
		]);
		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("--position");
		expect(result.stderr).not.toContain("Could not find tsconfig");
	}
});
