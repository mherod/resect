import { afterEach, expect, test } from "bun:test";
import { link, symlink } from "node:fs/promises";
import path from "node:path";
import { readOperationJournal } from "../core/journal.ts";
import {
	applyStructuredEdits,
	type SerializedEdit,
	serializeStructuredEdits,
} from "../core/text-changes.ts";
import { executeRename, loadProject } from "../index.ts";
import { renameTool } from "../mcp-tools/mutating.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";
import { runMutationPlanning } from "./mutation-planning.ts";
import { applyRenamePlan, type RenameResult } from "./rename.ts";
import { planRenameBinding } from "./rename-binding.ts";

type RenameJson = Omit<RenameResult, "edits"> & {
	edits: SerializedEdit[];
	dryRun: boolean;
};

afterEach(() => {
	setRuntime(bunRuntime);
});

async function privateFixture(git = false) {
	const source =
		"// 😀 exact UTF-16 spans\nexport class Box { private cache = 7; read() { return this.cache; } }\n";
	const fixture = await makeProject({
		name: "private-rename-execution",
		files: {
			"value.ts": source,
			"other.ts": "export const cache = 9;\n",
			"keep.txt": "user bytes\n",
		},
		tsconfig: "bundler",
		outsideRepo: true,
		git,
	});
	const options = {
		file: fixture.path("value.ts"),
		oldName: "cache",
		newName: "amount",
		position: source.indexOf("cache"),
		verify: false,
	};
	return {
		fixture,
		source,
		options,
		project: loadProject(fixture.path("tsconfig.json")),
	};
}

test("[BDD:PMEM-009,PMEM-018] private CLI, MCP and library previews agree without writes or history", async () => {
	const { fixture, source, options, project } = await privateFixture(true);
	const preview = await executeRename(
		{ ...options, dryRun: true, journal: true },
		project
	);
	const cli = await fixture.runJson<RenameJson>([
		"rename",
		options.file,
		options.oldName,
		options.newName,
		"--position",
		String(options.position),
		"--dry-run",
		"--journal",
		"--no-verify",
		"--json",
	]);
	const mcp = parseMcpTextPayload<RenameJson>(
		await renameTool({
			...options,
			dryRun: true,
			force: false,
			verbose: false,
			journal: true,
		})
	);
	expect(preview.success).toBe(true);
	const expected = serializeStructuredEdits(
		preview.result?.edits ?? [],
		(file) => path.relative(project.rootDir, file)
	);
	expect(cli.edits).toEqual(expected);
	expect(mcp.edits).toEqual(expected);
	expect(cli.renamedSymbol).toEqual(mcp.renamedSymbol);
	expect(cli.updatedReferences).toEqual(mcp.updatedReferences);
	expect(await Bun.file(options.file).text()).toBe(source);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});

for (const surface of ["cli", "mcp", "library"] as const) {
	test(`[BDD:PMEM-001,PMEM-018] ${surface} applies the exact private preview`, async () => {
		const { fixture, source, options, project } = await privateFixture();
		const preview = await executeRename({ ...options, dryRun: true }, project);
		let applied: { success: boolean };
		if (surface === "cli") {
			applied = await fixture.runJson<RenameJson>([
				"rename",
				options.file,
				options.oldName,
				options.newName,
				"--position",
				String(options.position),
				"--no-verify",
				"--json",
			]);
		} else if (surface === "mcp") {
			applied = parseMcpTextPayload<RenameJson>(
				await renameTool({
					...options,
					dryRun: false,
					force: false,
					verbose: false,
				})
			);
		} else {
			applied = await executeRename(options, project);
		}
		expect(applied.success).toBe(true);
		expect(await Bun.file(options.file).text()).toBe(
			applyStructuredEdits(source, preview.result?.edits ?? [])
		);
		expect(await Bun.file(fixture.path("other.ts")).text()).toBe(
			"export const cache = 9;\n"
		);
		expect(await Bun.file(fixture.path("keep.txt")).text()).toBe(
			"user bytes\n"
		);
		const module = await import(options.file);
		expect(new module.Box().read()).toBe(7);
	});
}

test("[BDD:PMEM-018] the disposable rename worker returns the same complete private plan", async () => {
	const { source, options, project } = await privateFixture();
	const args: Parameters<typeof planRenameBinding> = [
		options.file,
		options.oldName,
		options.newName,
		options.position,
		project,
	];
	const local = await planRenameBinding(...args);
	const worker = await runMutationPlanning({
		kind: "rename-binding",
		args,
		compactWrites: true,
	});
	expect(worker.result).toEqual(local.result);
	expect(worker.inputs).toEqual(local.inputs);
	expect(worker.scope).toEqual(local.scope);
	await applyRenamePlan(worker);
	expect(await Bun.file(options.file).text()).toBe(
		applyStructuredEdits(source, local.result.edits)
	);
});

for (const changed of [
	"selected",
	"other",
	"membership",
	"config",
	"hardlink",
] as const) {
	test(`[BDD:PMEM-010] changed ${changed} proof refuses before every write`, async () => {
		const { fixture, source, options, project } = await privateFixture();
		const plan = await planRenameBinding(
			options.file,
			options.oldName,
			options.newName,
			options.position,
			project
		);
		expect(plan.result.success).toBe(true);
		if (changed === "selected") {
			await Bun.write(options.file, `${source}// later user edit\n`);
		} else if (changed === "other") {
			await Bun.write(fixture.path("other.ts"), "export const cache = 10;\n");
		} else if (changed === "membership") {
			await Bun.write(fixture.path("added.ts"), "export const added = true;\n");
		} else if (changed === "config") {
			await Bun.write(
				fixture.path("tsconfig.json"),
				'{"compilerOptions":{"target":"ESNext"},"include":["value.ts"]}'
			);
		} else {
			await link(options.file, fixture.path("alias.txt"));
		}
		await applyRenamePlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors.at(-1)?.code).toBe("StaleSource");
		expect(await Bun.file(options.file).text()).toBe(
			changed === "selected" ? `${source}// later user edit\n` : source
		);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

for (const alias of ["symbolic", "hard"] as const) {
	test(`[BDD:PMEM-008] ${alias} aliases of covered sources refuse planning`, async () => {
		const { fixture, options, project } = await privateFixture();
		const aliasFile = fixture.path("alias.ts");
		if (alias === "hard") {
			await link(options.file, aliasFile);
		} else {
			await symlink(options.file, aliasFile);
		}
		const fresh = loadProject(project.tsconfigPath);
		const plan = await planRenameBinding(
			options.file,
			options.oldName,
			options.newName,
			options.position,
			fresh
		);
		expect(plan.result.success).toBe(false);
		expect(plan.writes).toEqual([]);
	});
}

test("[BDD:PMEM-014,PMEM-015] no-op and semantic refusal never prepare applied history", async () => {
	const { fixture, source, options, project } = await privateFixture(true);
	let checks = 0;
	const dependencies = {
		runWithTypecheckGuard: async () => {
			checks++;
			throw new Error("Unexpected verification");
		},
	};
	const noop = await executeRename(
		{ ...options, newName: options.oldName, verify: true, journal: true },
		project,
		{ dependencies }
	);
	const refused = await executeRename(
		{
			...options,
			newName: "#invalid",
			verify: true,
			journal: true,
			force: true,
		},
		project,
		{ dependencies }
	);
	expect(noop.success).toBe(true);
	expect(noop.result?.edits).toEqual([]);
	expect(refused.success).toBe(false);
	expect(refused.result?.errors[0]?.code).toBe("InvalidName");
	expect(checks).toBe(0);
	expect(await Bun.file(options.file).text()).toBe(source);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
});
