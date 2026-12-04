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
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

for (const change of [
	"source",
	"consumer",
	"barrel",
	"configuration",
	"membership",
	"unreadable",
	"symlink",
] as const) {
	test(`[BDD:SIG-011] stale ${change} refuses before any source write`, async () => {
		const { fixture, project, options } = await makeSignatureFixture();
		const plan = await planChangeSignature(
			options.file,
			options.position,
			options.parameters,
			project
		);
		expect(plan.result.success).toBe(true);
		if (change === "source" || change === "consumer" || change === "barrel") {
			const name = `${change}.ts` as const;
			await Bun.write(
				fixture.path(name),
				`${SIGNATURE_FILES[name]}// later edit\n`
			);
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
			await Bun.write(
				fixture.path("stored.txt"),
				SIGNATURE_FILES["consumer.ts"]
			);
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
					if (change === "unreadable" && file === fixture.path("consumer.ts")) {
						throw new Error("consumer became unreadable");
					}
					return bunRuntime.fs.readFile(file);
				},
			},
		});
		const before = await Bun.file(options.file).text();
		await applyModuleMutationPlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.code).toBe("StaleSource");
		expect(writes).toBe(0);
		expect(await Bun.file(options.file).text()).toBe(before);
	});
}

for (const change of ["declaration", "package", "candidate"] as const) {
	test(`[BDD:SIG-011] changed compiler ${change} invalidates typed call verification`, async () => {
		const source =
			'import type { Value } from "external"; export function target(value: Value, unused: number) { return value; } target(1, 2);';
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
		const plan = await planChangeSignature(
			file,
			source.indexOf("target"),
			[{ from: 0 }],
			loadProjectDirect(fixture.path("tsconfig.json"))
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
