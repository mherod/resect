import { afterEach, expect, test } from "bun:test";
import { symlink, unlink } from "node:fs/promises";
import { loadProjectDirect } from "../core/project.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { planChangeSignature } from "./change-signature-plan.ts";
import {
	makeSignatureFixture,
	SIGNATURE_FILES,
} from "./change-signature-test-helpers.ts";
import { planIntroduceParameter } from "./introduce-parameter-plan.ts";
import {
	INTRODUCTION_FILES,
	makeParameterIntroductionFixture,
} from "./introduce-parameter-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";
import type {
	ModuleMutationPlan,
	ModuleMutationResult,
} from "./module-mutation-plan.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

const OPERATIONS = ["change-signature", "introduce-parameter"] as const;

async function makeSafetyFixture(operation: (typeof OPERATIONS)[number]) {
	if (operation === "change-signature") {
		const { fixture, project, options } = await makeSignatureFixture();
		const plan: ModuleMutationPlan<ModuleMutationResult> =
			await planChangeSignature(
				options.file,
				options.position,
				options.parameters,
				project
			);
		return { fixture, selected: options.file, files: SIGNATURE_FILES, plan };
	}
	const { fixture, project, options } =
		await makeParameterIntroductionFixture();
	const plan: ModuleMutationPlan<ModuleMutationResult> =
		await planIntroduceParameter(
			options.file,
			options.name,
			options.start,
			options.end,
			project
		);
	return { fixture, selected: options.file, files: INTRODUCTION_FILES, plan };
}

for (const operation of OPERATIONS) {
	for (const change of [
		"source",
		"consumer",
		"barrel",
		"configuration",
		"membership",
		"unreadable",
		"symlink",
	] as const) {
		test(`[BDD:SIG-011,IPAR-010] ${operation}: stale ${change} refuses before any source write`, async () => {
			const { fixture, selected, files, plan } =
				await makeSafetyFixture(operation);
			expect(plan.result.success).toBe(true);
			if (change === "source" || change === "consumer" || change === "barrel") {
				const name = `${change}.ts` as const;
				await Bun.write(fixture.path(name), `${files[name]}// later edit\n`);
			}
			if (change === "configuration") {
				await Bun.write(
					fixture.path("tsconfig.json"),
					'{"compilerOptions":{"module":"CommonJS"},"include":["**/*.ts"]}'
				);
			}
			if (change === "membership") {
				await Bun.write(fixture.path("new.ts"), "export const value = 2;");
			}
			if (change === "symlink") {
				await Bun.write(fixture.path("stored.txt"), files["consumer.ts"]);
				await unlink(fixture.path("consumer.ts"));
				await symlink(fixture.path("stored.txt"), fixture.path("consumer.ts"));
			}
			let writes = 0;
			setRuntime({
				...bunRuntime,
				fs: {
					...bunRuntime.fs,
					writeFile: async () => {
						writes++;
						throw new Error("stale plan wrote a source");
					},
					readFile: async (file) => {
						if (
							change === "unreadable" &&
							file === fixture.path("consumer.ts")
						) {
							throw new Error("consumer became unreadable");
						}
						return bunRuntime.fs.readFile(file);
					},
				},
			});
			const before = await Bun.file(selected).text();
			await applyModuleMutationPlan(plan);
			expect(plan.result.success).toBe(false);
			expect(plan.result.errors[0]?.code).toBe("StaleSource");
			expect(writes).toBe(0);
			expect(await Bun.file(selected).text()).toBe(before);
		});
	}
}

for (const operation of OPERATIONS) {
	for (const change of ["declaration", "package", "candidate"] as const) {
		test(`[BDD:SIG-011,IPAR-010] ${operation}: changed compiler ${change} invalidates typed call verification`, async () => {
			const source =
				'import type { Value } from "external"; export function target(value: Value, unused: number) { const baseline = 3; return value; } target(1, 2);';
			const fixture = await makeProject({
				name: "signature-type-proof",
				outsideRepo: true,
				tsconfig: "bundler",
				files: {
					"source.ts": source,
					"node_modules/external/package.json": '{"types":"./index.d.ts"}',
					"node_modules/external/index.d.ts": "export type Value = number;",
					"node_modules/external/other.d.ts": "export type Value = string;",
				},
			});
			const file = fixture.path("source.ts");
			const project = loadProjectDirect(fixture.path("tsconfig.json"));
			const start = source.indexOf("3");
			const plan: ModuleMutationPlan<ModuleMutationResult> =
				operation === "change-signature"
					? await planChangeSignature(
							file,
							source.indexOf("target"),
							[{ from: 0 }],
							project
						)
					: await planIntroduceParameter(
							file,
							"initial",
							start,
							start + 1,
							project
						);
			expect(plan.result.success).toBe(true);
			if (change === "declaration") {
				await Bun.write(
					fixture.path("node_modules/external/index.d.ts"),
					"export type Value = string;"
				);
			}
			if (change === "package") {
				await Bun.write(
					fixture.path("node_modules/external/package.json"),
					'{"types":"./other.d.ts"}'
				);
			}
			if (change === "candidate") {
				await Bun.write(
					fixture.path("node_modules/external.ts"),
					"export type Value = string;"
				);
			}
			await applyModuleMutationPlan(plan);
			expect(plan.result.success).toBe(false);
			expect(plan.result.errors[0]?.code).toBe("StaleSource");
			expect(await Bun.file(file).text()).toBe(source);
		});
	}
}
