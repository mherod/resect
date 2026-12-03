import { afterEach, expect, test } from "bun:test";
import { readOperationJournal } from "../core/journal.ts";
import { loadProjectDirect } from "../core/project.ts";
import { setLargeProjectSourceFiles } from "../core/project-scale.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { executeConvertExport } from "./convert-export.ts";
import { planConvertExport } from "./convert-export-plan.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import { makeModuleMutationFixture } from "./module-mutation-test-helpers.ts";

afterEach(() => {
	setRuntime(bunRuntime);
	setLargeProjectSourceFiles(undefined);
});

const FILES = {
	"source.ts": "export const foo = 1;",
	"consumer.ts": 'import { foo } from "./source"; export const value = foo;',
	"untouched.ts": "export const keep = true;",
};

test("[BDD:EXPC-008] disposable conversion worker previews and applies the same exact result", async () => {
	const { fixture, project, options } = await makeModuleMutationFixture(
		FILES,
		false,
		"conversion"
	);
	const direct = await executeConvertExport(
		{ ...options, dryRun: true },
		project
	);
	setLargeProjectSourceFiles(1);
	const worker = await executeConvertExport(
		{ ...options, dryRun: true },
		project
	);
	expect(worker.result).toEqual(direct.result);
	const applied = await executeConvertExport(options, project);
	expect(applied.success).toBe(true);
	expect(applied.result?.edits).toEqual(worker.result?.edits);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		'import foo from "./source"; export const value = foo;'
	);
});

for (const staleKind of [
	"source",
	"consumer",
	"untouched",
	"removed",
	"added",
	"configuration",
] as const) {
	test(`[BDD:EXPC-010] ${staleKind} changes invalidate every conversion write`, async () => {
		const { fixture, project, options } = await makeModuleMutationFixture(
			FILES,
			false,
			"conversion"
		);
		const plan = await planConvertExport(
			options.file,
			"foo",
			"default",
			project
		);
		expect(plan.result.success).toBe(true);
		const before = new Map(Object.entries(FILES));
		if (staleKind === "removed") {
			await bunRuntime.fs.deleteFile(fixture.path("untouched.ts"));
			before.delete("untouched.ts");
		} else if (staleKind === "added") {
			const added = 'import { foo } from "./source"; export { foo };';
			await Bun.write(fixture.path("added.ts"), added);
			before.set("added.ts", added);
		} else if (staleKind === "configuration") {
			await Bun.write(
				fixture.path("tsconfig.json"),
				JSON.stringify({
					compilerOptions: { strict: false },
					include: ["**/*.ts"],
				})
			);
		} else {
			const file = `${staleKind}.ts`;
			const later = `${before.get(file)}\n// user change`;
			await Bun.write(fixture.path(file), later);
			before.set(file, later);
		}
		await applyModuleMutationPlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.code).toBe("StaleSource");
		for (const [file, content] of before) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
		if (staleKind === "removed") {
			expect(await Bun.file(fixture.path("untouched.ts")).exists()).toBe(false);
		}
	});
}

test("[BDD:EXPC-010] a stale conversion during verification creates no history or source writes", async () => {
	const { fixture, project, options } = await makeModuleMutationFixture(
		FILES,
		true,
		"conversion"
	);
	const later = "export const keep = false; // user edit";
	const outcome = await executeConvertExport(
		{ ...options, verify: true, journal: true },
		project,
		{
			dependencies: {
				runWithTypecheckGuard: async (_project, apply) => {
					await Bun.write(fixture.path("untouched.ts"), later);
					return {
						result: await apply(),
						delta: {
							success: true,
							errorsBefore: [],
							errorsAfter: [],
							newErrors: [],
							fixedErrors: [],
							verificationIncomplete: false,
						},
					};
				},
			},
		}
	);
	expect(outcome.success).toBe(false);
	expect(outcome.result?.errors[0]?.code).toBe("StaleSource");
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	expect(await Bun.file(options.file).text()).toBe(FILES["source.ts"]);
	expect(await Bun.file(fixture.path("consumer.ts")).text()).toBe(
		FILES["consumer.ts"]
	);
	expect(await Bun.file(fixture.path("untouched.ts")).text()).toBe(later);
});

test("[BDD:EXPC-010] newly local package resolution invalidates an unchanged conversion plan", async () => {
	const { fixture, options } = await makeModuleMutationFixture(
		{ ...FILES, "external.ts": 'import { foo } from "new-self-name"; foo;' },
		false,
		"conversion"
	);
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	const plan = await planConvertExport(options.file, "foo", "default", project);
	expect(plan.result.success).toBe(true);
	await Bun.write(
		fixture.path("package.json"),
		JSON.stringify({
			name: "new-self-name",
			type: "module",
			exports: "./source.ts",
		})
	);
	await applyModuleMutationPlan(plan);
	expect(plan.result.errors[0]).toMatchObject({
		file: fixture.path("external.ts"),
		code: "StaleSource",
	});
	for (const [file, content] of Object.entries(FILES)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
});
