import { expect, test } from "bun:test";
import { loadProjectDirect } from "../core/project.ts";
import { setLargeProjectSourceFiles } from "../core/project-scale.ts";
import { bunRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { makeModuleMutationFixture } from "./module-mutation-test-helpers.ts";
import { applyRenamePlan, executeRename } from "./rename.ts";
import { planRenamePropagation } from "./rename-propagation.ts";

const EXECUTION_FILES = {
	"source.ts": "export const foo = 1;",
	"consumer.ts": 'import { foo } from "./source"; export const value = foo;',
	"unrelated.ts": "export const untouched = true;",
};

test("[BDD:REN-008,REN-013] shared execution applies the complete preview", async () => {
	const { fixture, files, project, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	const preview = await executeRename({ ...options, dryRun: true }, project);
	expect(preview.success).toBe(true);
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
	const applied = await executeRename(options, project);
	expect(applied.success).toBe(true);
	expect(applied.result?.edits).toEqual(preview.result?.edits);
	expect(await Bun.file(options.file).text()).toBe("export const bar = 1;");
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		'import { bar } from "./source"; export const value = bar;'
	);
});

test("[BDD:REN-008,REN-013] disposable worker produces the same compact propagation plan and applies it", async () => {
	const { fixture, project, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	const direct = await executeRename({ ...options, dryRun: true }, project);
	setLargeProjectSourceFiles(1);
	try {
		const worker = await executeRename({ ...options, dryRun: true }, project);
		expect(worker.result).toEqual(direct.result);
		const applied = await executeRename(options, project);
		expect(applied.success).toBe(true);
		expect(applied.result?.edits).toEqual(worker.result?.edits);
		expect(await Bun.file(fixture.path("consumer.ts")).text()).toContain(
			"value = bar"
		);
	} finally {
		setLargeProjectSourceFiles(undefined);
	}
});

test("[BDD:REN-016] changed non-writing coverage input prevents every planned write", async () => {
	const { fixture, files, project, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	const plan = await planRenamePropagation(
		options.file,
		options.oldName,
		options.newName,
		project
	);
	const later = 'import { foo } from "./source"; export const untouched = foo;';
	await Bun.write(fixture.path("unrelated.ts"), later);
	await applyRenamePlan(plan);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]).toMatchObject({
		file: fixture.path("unrelated.ts"),
		code: "StaleSource",
	});
	expect(await Bun.file(options.file).text()).toBe(files["source.ts"]);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		files["consumer.ts"]
	);
	expect(await Bun.file(fixture.path("unrelated.ts")).text()).toBe(later);
});

test("[BDD:REN-011] shared execution rejects position and workspace combinations even with force", async () => {
	const { fixture, files, project, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	for (const scope of [{ position: 13 }, { workspace: true }]) {
		const refused = await executeRename(
			{ ...options, ...scope, force: true },
			project
		);
		expect(refused.success).toBe(false);
		expect(refused.result?.errors[0]?.code).toBe("InvalidScope");
		expect(refused.result?.edits).toEqual([]);
	}
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
});

test("[BDD:REN-016] a disappeared coverage input refuses before writing any target", async () => {
	const { fixture, files, project, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	const plan = await planRenamePropagation(options.file, "foo", "bar", project);
	await bunRuntime.fs.deleteFile(fixture.path("unrelated.ts"));
	await applyRenamePlan(plan);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]).toMatchObject({
		file: fixture.path("unrelated.ts"),
		code: "StaleSource",
	});
	expect(await Bun.file(options.file).text()).toBe(files["source.ts"]);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		files["consumer.ts"]
	);
	expect(await Bun.file(fixture.path("unrelated.ts")).exists()).toBe(false);
});

test("[BDD:REN-016] changed package import resolution invalidates an otherwise unchanged source plan", async () => {
	const files = {
		"source.ts": "export const foo = 1;",
		"other.ts": "export const foo = 2;",
		"consumer.ts": 'import { foo } from "#entry"; foo;',
		"package.json": JSON.stringify({
			type: "module",
			imports: { "#entry": "./source.ts" },
		}),
	};
	const fixture = await makeProject({
		name: "propagation-stale-resolution",
		outsideRepo: true,
		files,
		tsconfig: "bundler",
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const plan = await planRenamePropagation(
		fixture.path("source.ts"),
		"foo",
		"bar",
		project
	);
	expect(plan.result.errors).toEqual([]);
	expect(plan.writes).toHaveLength(2);
	await Bun.write(
		fixture.path("package.json"),
		JSON.stringify({ type: "module", imports: { "#entry": "./other.ts" } })
	);
	await applyRenamePlan(plan);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]).toMatchObject({
		file: fixture.path("consumer.ts"),
		code: "StaleSource",
	});
	for (const name of ["source.ts", "other.ts", "consumer.ts"] as const) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(files[name]);
	}
});

test("[BDD:REN-011,REN-016] a stale project object cannot omit a consumer added before planning", async () => {
	const { fixture, files, project, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	const added = 'import { foo } from "./source"; export const value = foo;';
	await Bun.write(fixture.path("added.ts"), added);
	const outcome = await executeRename(options, project);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.errors[0]?.code).toBe("StaleSource");
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path("added.ts")).text()).toBe(added);
});

test("[BDD:REN-016] an external import becoming a local self-reference invalidates the plan", async () => {
	const { fixture, files, options } =
		await makeModuleMutationFixture(EXECUTION_FILES);
	const externalConsumer = 'import { foo } from "new-self-name"; foo;';
	await Bun.write(fixture.path("external.ts"), externalConsumer);
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const plan = await planRenamePropagation(options.file, "foo", "bar", project);
	expect(plan.result.errors).toEqual([]);
	await Bun.write(
		fixture.path("package.json"),
		JSON.stringify({
			name: "new-self-name",
			type: "module",
			exports: "./source.ts",
		})
	);
	await applyRenamePlan(plan);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]).toMatchObject({
		file: fixture.path("external.ts"),
		code: "StaleSource",
	});
	for (const [name, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(name)).text()).toBe(content);
	}
	expect(await Bun.file(fixture.path("external.ts")).text()).toBe(
		externalConsumer
	);
});
