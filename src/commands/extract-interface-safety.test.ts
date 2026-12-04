import { afterEach, expect, test } from "bun:test";
import { link, symlink, unlink } from "node:fs/promises";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeCompilerInputFixture } from "./compiler-input-test-helpers.ts";
import { planExtractInterface } from "./extract-interface-plan.ts";
import {
	INTERFACE_SOURCE,
	makeInterfaceFixture,
} from "./extract-interface-test-helpers.ts";
import { applyModuleMutationPlan } from "./module-mutation-execution.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

for (const change of [
	"source",
	"configuration",
	"membership",
	"unreadable",
	"symlink",
	"hardlink",
] as const) {
	test(`[BDD:CINT-012] stale ${change} refuses before every write`, async () => {
		const { fixture, project, options } = await makeInterfaceFixture();
		const plan = await planExtractInterface(options.file, options, project);
		expect(plan.result.success).toBe(true);
		if (change === "source") {
			await Bun.write(options.file, `${INTERFACE_SOURCE}// later\n`);
		}
		if (change === "configuration") {
			await Bun.write(
				fixture.path("tsconfig.json"),
				'{"compilerOptions":{"module":"CommonJS"},"include":["*.ts"]}'
			);
		}
		if (change === "membership") {
			await Bun.write(fixture.path("new.ts"), "export const added = 1;");
		}
		if (change === "symlink") {
			await Bun.write(fixture.path("stored.txt"), INTERFACE_SOURCE);
			await unlink(options.file);
			await symlink(fixture.path("stored.txt"), options.file);
		}
		if (change === "hardlink") {
			await link(options.file, fixture.path("alias.txt"));
		}
		let writes = 0;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async () => {
					writes++;
					throw new Error("stale plan wrote");
				},
				readFile: async (file) => {
					if (change === "unreadable" && file === options.file) {
						throw new Error("unreadable source");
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

test("[BDD:CINT-012] an existing hard-link alias refuses before planning edits", async () => {
	const { fixture, project, options } = await makeInterfaceFixture();
	await link(options.file, fixture.path("alias.txt"));
	const plan = await planExtractInterface(options.file, options, project);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toContain("Hard-linked");
	expect(plan.result.edits).toEqual([]);
	expect(await Bun.file(fixture.path("alias.txt")).text()).toBe(
		INTERFACE_SOURCE
	);
});

for (const change of ["declaration", "package", "candidate"] as const) {
	test(`[BDD:CINT-012] a changed compiler ${change} refuses before writing`, async () => {
		const source =
			'import type { Value } from "external";\nexport class Repository { load(input: Value): Value { return input; } }';
		const fixture = await makeCompilerInputFixture(source);
		const plan = await planExtractInterface(
			fixture.file,
			{
				name: "Contract",
				position: source.indexOf("Repository"),
				members: ["load"],
			},
			fixture.project
		);
		expect(plan.result.success).toBe(true);
		await fixture.change(change);
		await applyModuleMutationPlan(plan);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.code).toBe("StaleSource");
		expect(await Bun.file(fixture.file).text()).toBe(source);
	});
}
