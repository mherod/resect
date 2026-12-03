import { expect, test } from "bun:test";
import { link, mkdir, symlink, writeFile } from "node:fs/promises";
import { makeProject } from "../commands/__test-helpers.ts";
import { proveDeclarationPaths } from "./declaration-move-paths.ts";
import { validateFileSystemProof } from "./filesystem-proof.ts";
import { loadProjectDirect } from "./project.ts";

const source = "export function selected() { return 1; }";
const makeFixture = async () =>
	makeProject({
		name: "declaration-paths",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"package.json": '{"type":"module"}',
			"src/source.ts": source,
			"src/target.ts": "export {};",
		},
	});

for (const target of ["src/target.ts", "src/new/deep/target.ts"]) {
	test(`[BDD:MDEC-001,MDEC-010] proves compatible destination ${target} without creating it`, async () => {
		const fixture = await makeFixture();
		const existed = await Bun.file(fixture.path(target)).exists();
		const result = await proveDeclarationPaths(
			loadProjectDirect(fixture.path("tsconfig.json")),
			fixture.path("src/source.ts"),
			fixture.path(target)
		);
		expect(result.error).toBeUndefined();
		expect(result.proof?.targetExists).toBe(existed);
		expect(await Bun.file(fixture.path(target)).exists()).toBe(existed);
		if (!result.proof) {
			throw new Error("Expected path proof");
		}
		expect(
			await validateFileSystemProof(result.proof.filesystem)
		).toBeUndefined();
	});
}

for (const target of [
	"src/source.ts",
	"src/SOURCE.ts",
	"src",
	"src/target.js",
	"src/target.d.ts",
	".git/new.ts",
	"node_modules/new.ts",
	"dist/new.ts",
]) {
	test(`[BDD:MDEC-010] refuses unsafe destination ${target}`, async () => {
		const fixture = await makeFixture();
		const project = loadProjectDirect(fixture.path("tsconfig.json"));
		project.compilerOptions.outDir = fixture.path("dist");
		const result = await proveDeclarationPaths(
			project,
			fixture.path("src/source.ts"),
			fixture.path(target)
		);
		expect(result.proof).toBeUndefined();
		expect(result.error?.code).toBe("InvalidScope");
	});
}

test("[BDD:MDEC-010] refuses a nested package even outside a workspace list", async () => {
	const fixture = await makeFixture();
	await mkdir(fixture.path("src/nested"));
	await writeFile(fixture.path("src/nested/package.json"), '{"type":"module"}');
	const result = await proveDeclarationPaths(
		loadProjectDirect(fixture.path("tsconfig.json")),
		fixture.path("src/source.ts"),
		fixture.path("src/nested/new.ts")
	);
	expect(result.error?.message).toMatch(/package/i);
});

test("[BDD:MDEC-010] refuses distinct names for the same hard-linked file", async () => {
	const fixture = await makeFixture();
	await link(fixture.path("src/source.ts"), fixture.path("src/linked.ts"));
	const result = await proveDeclarationPaths(
		loadProjectDirect(fixture.path("tsconfig.json")),
		fixture.path("src/source.ts"),
		fixture.path("src/linked.ts")
	);
	expect(result.error?.message).toMatch(/same file|identity/i);
});

test("[BDD:MDEC-010] refuses a parent symlink even when its target stays inside the package", async () => {
	const fixture = await makeFixture();
	await symlink(fixture.path("src"), fixture.path("linked"));
	const result = await proveDeclarationPaths(
		loadProjectDirect(fixture.path("tsconfig.json")),
		fixture.path("src/source.ts"),
		fixture.path("linked/new.ts")
	);
	expect(result.error?.message).toMatch(/symbolic|symlink/i);
});

for (const change of [
	"destination",
	"package",
	"configuration",
	"ancestor",
] as const) {
	test(`[BDD:MDEC-013] rejects stale ${change} proof`, async () => {
		const fixture = await makeFixture();
		const target = fixture.path("src/new.ts");
		const result = await proveDeclarationPaths(
			loadProjectDirect(fixture.path("tsconfig.json")),
			fixture.path("src/source.ts"),
			target
		);
		if (!result.proof) {
			throw new Error(JSON.stringify(result.error));
		}
		if (change === "destination") {
			await writeFile(target, "later work");
		}
		if (change === "package") {
			await writeFile(fixture.path("src/package.json"), '{"type":"module"}');
		}
		if (change === "configuration") {
			await writeFile(
				fixture.path("tsconfig.json"),
				'{"include":["src/source.ts"]}'
			);
		}
		if (change === "ancestor") {
			await symlink(fixture.path("src"), target);
		}
		expect(
			await validateFileSystemProof(result.proof.filesystem)
		).toBeDefined();
	});
}
