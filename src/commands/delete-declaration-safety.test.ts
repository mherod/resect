import { expect, test } from "bun:test";
import { rename, symlink } from "node:fs/promises";
import { loadProjectDirect } from "../core/project.ts";
import { makeProject } from "./__test-helpers.ts";
import { planDeleteDeclaration } from "./delete-declaration-plan.ts";
import {
	DELETION_SOURCE,
	makeDeletionFixture,
} from "./delete-declaration-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";

const privateSource =
	"function selected() { return 1; } export const retained = 2;";

for (const [name, selectedFile, manifest, extraFiles, patterns] of [
	["main", "source.ts", { main: "./source.ts" }, {}, undefined],
	["exports", "source.ts", { exports: { ".": "./source.ts" } }, {}, undefined],
	["binary", "source.ts", { bin: { command: "./source.ts" } }, {}, undefined],
	[
		"binary shim",
		"source.ts",
		{ bin: "./bin.js" },
		{ "bin.js": "import './source.ts';" },
		undefined,
	],
	[
		"unknown package target",
		"source.ts",
		{ main: "./missing.js" },
		{},
		undefined,
	],
	[
		"unknown binary target",
		"source.ts",
		{ bin: "./missing.js" },
		{},
		undefined,
	],
	["framework convention", "src/app/page.ts", {}, {}, undefined],
	["custom entrypoint", "hooks/source.ts", {}, {}, ["hooks/**"]],
] as const) {
	test(`[BDD:DDEL-004,DDEL-009] protect ${name} without deletion`, async () => {
		const fixture = await makeProject({
			name: "delete-protection",
			outsideRepo: true,
			tsconfig: "bundler",
			files: {
				[selectedFile]: privateSource,
				"package.json": JSON.stringify({ name: "protected", ...manifest }),
				...extraFiles,
			},
		});
		const project = loadProjectDirect(fixture.path("tsconfig.json"));
		const plan = await planDeleteDeclaration(
			fixture.path(selectedFile),
			privateSource.indexOf("selected"),
			project,
			patterns
		);
		expect(plan.result.success).toBe(false);
		expect(plan.result.protection.checked).toBe(true);
		expect(
			plan.result.protection.packageEntrypoint ||
				plan.result.protection.packageBinEntrypoint ||
				plan.result.protection.conventionEntrypoint ||
				plan.result.protection.traceReasons.length > 0
		).toBe(true);
		expect(plan.result.edits).toEqual([]);
		expect(plan.writes).toEqual([]);
		expect(await Bun.file(fixture.path(selectedFile)).text()).toBe(
			privateSource
		);
	});
}

test("[BDD:DDEL-004] explicit compiler output mapping protects the source entrypoint", async () => {
	const fixture = await makeProject({
		name: "delete-emitted-entrypoint",
		outsideRepo: true,
		files: {
			"code/source.ts": privateSource,
			"package.json": '{"main":"./compiled/source.js"}',
		},
		tsconfig: {
			compilerOptions: {
				target: "ESNext",
				module: "ESNext",
				moduleResolution: "Bundler",
				rootDir: "code",
				outDir: "compiled",
				types: [],
			},
			include: ["code/*.ts"],
		},
	});
	const plan = await planDeleteDeclaration(
		fixture.path("code/source.ts"),
		privateSource.indexOf("selected"),
		loadProjectDirect(fixture.path("tsconfig.json"))
	);
	expect(plan.result.success).toBe(false);
	expect(plan.result.protection).toMatchObject({ packageEntrypoint: true });
});

for (const consumer of [
	"import { selected } from './source'; export const value = selected();",
	"export { selected as publicName } from './source';",
]) {
	test(`[BDD:DDEL-003] malformed external consumer still prevents deletion: ${consumer}`, async () => {
		const { fixture, options, project } = await makeDeletionFixture();
		await Bun.write(fixture.path("consumer.ts"), consumer);
		const plan = await planDeleteDeclaration(
			options.file,
			options.position,
			project
		);
		expect(plan.result.success).toBe(false);
		expect(plan.result.references[0]?.file).toBe(fixture.path("consumer.ts"));
		expect(plan.result.edits).toEqual([]);
	});
}

for (const consumer of [
	"import './missing';",
	"export const value = import(name);",
	"export const value = require(name);",
]) {
	test(`[BDD:DDEL-009] incomplete project edge refuses: ${consumer}`, async () => {
		const { fixture, options, project } = await makeDeletionFixture();
		await Bun.write(fixture.path("consumer.ts"), consumer);
		const plan = await planDeleteDeclaration(
			options.file,
			options.position,
			project
		);
		expect(plan.result.success).toBe(false);
		expect(plan.result.coverage.complete).toBe(false);
		expect(plan.result.edits).toEqual([]);
	});
}

for (const change of [
	"source",
	"consumer",
	"membership",
	"configuration",
	"manifest",
	"binary",
	"physical",
] as const) {
	test(`[BDD:DDEL-010] ${change} changes after planning refuse before writes`, async () => {
		const { fixture, options, project } = await makeDeletionFixture();
		const plan = await planDeleteDeclaration(
			options.file,
			options.position,
			project
		);
		expect(plan.result.success).toBe(true);
		if (change === "source") {
			await Bun.write(options.file, `${DELETION_SOURCE}// later edit\n`);
		}
		if (change === "consumer") {
			await Bun.write(fixture.path("consumer.ts"), "export const result = 7;");
		}
		if (change === "membership") {
			await Bun.write(fixture.path("new.ts"), "export {};");
		}
		if (change === "configuration") {
			const config = await Bun.file(fixture.path("tsconfig.json")).json();
			config.compilerOptions.strict = !config.compilerOptions.strict;
			await Bun.write(fixture.path("tsconfig.json"), JSON.stringify(config));
		}
		if (change === "manifest") {
			await Bun.write(fixture.path("package.json"), '{"main":"./source.ts"}');
		}
		if (change === "binary") {
			await Bun.write(fixture.path("package.json"), '{"bin":"./source.ts"}');
		}
		if (change === "physical") {
			await rename(options.file, fixture.path("source-original.txt"));
			await symlink(fixture.path("source-original.txt"), options.file);
		}
		const current = await Bun.file(options.file).text();
		await applyModuleMutationPlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors.at(-1)?.code).toBe("StaleSource");
		expect(await Bun.file(options.file).text()).toBe(current);
	});
}
