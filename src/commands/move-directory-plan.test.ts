import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { link, symlink } from "node:fs/promises";
import { loadProjectDirect } from "../core/project.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import {
	planMoveDirectory,
	validateDirectoryMovePlan,
} from "./move-directory-plan.ts";
import { directoryFixture } from "./move-directory-test-helpers.ts";

test("[BDD:DIRM-005,DIRM-019] reject an unchanged source alias into the relocated tree", async () => {
	const { files, source, target } = await directoryFixture({
		"src/cart/plain.ts": "export const plain = 1;\n",
	});
	await symlink(files.path("src/cart/plain.ts"), files.path("src/link.ts"));
	const project = loadProjectDirect(files.path("tsconfig.json"));
	const plan = await planMoveDirectory(source, target, project);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toMatch(/link/iu);
	expect(plan.writes).toEqual([]);
	expect(await Bun.file(files.path("src/link.ts")).text()).toBe(
		"export const plain = 1;\n"
	);
});

test("[BDD:DIRM-001,DIRM-002,DIRM-007] one preview follows final sibling, barrel, external and dynamic references", async () => {
	const { files, project, source, target } = await directoryFixture();
	const plan = await planMoveDirectory(source, target, project);
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(plan.result.movedFiles).toHaveLength(3);
	expect(plan.result.directories).toEqual(["", "empty", "nested"]);
	const final = async (from: string, to = from) =>
		applyStructuredEdits(
			await Bun.file(files.path(from)).text(),
			plan.result.edits.filter((edit) => edit.file === files.path(to))
		);
	expect(await final("src/cart/a.ts", "src/domain/cart/a.ts")).toContain(
		'from "./nested/b"'
	);
	expect(
		await final("src/cart/nested/b.ts", "src/domain/cart/nested/b.ts")
	).toContain('from "../../../value"');
	expect(
		await final("src/cart/index.ts", "src/domain/cart/index.ts")
	).toContain('from "./a"');
	expect(await final("src/use.ts")).toContain('from "./domain/cart"');
	expect(await final("src/lazy.ts")).toContain(
		'import("./domain/cart/nested/b")'
	);
	expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
	expect(await Bun.file(files.path("src/domain/cart/a.ts")).exists()).toBe(
		false
	);
	await assert.doesNotReject(validateDirectoryMovePlan(plan));
});

test("[BDD:DIRM-008] case-only directory preview retains original bytes and final path identities", async () => {
	const { files, project, source } = await directoryFixture();
	const plan = await planMoveDirectory(source, files.path("src/Cart"), project);
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(
		plan.result.edits.find((edit) => edit.file === files.path("src/use.ts"))
			?.newText
	).toContain("./Cart");
	await assert.doesNotReject(validateDirectoryMovePlan(plan));
});

test("[BDD:DIRM-007] preserve aliases, explicit extensions, type-only imports, CommonJS and cyclic references", async () => {
	const { project, source, target, files } = await directoryFixture({
		"tsconfig.json": JSON.stringify({
			compilerOptions: {
				target: "ESNext",
				module: "ESNext",
				moduleResolution: "Bundler",
				allowJs: true,
				noEmit: true,
				paths: { "@/*": ["./src/*"] },
			},
			include: ["src/**/*"],
		}),
		"src/cart/a.ts":
			'import { b } from "./nested/b.js";\nexport const a = b + 1;\n',
		"src/cart/type.ts":
			'export interface Cart { count: number }\nexport type Cycle = typeof import("./index").a;\n',
		"src/cart/node.mts": 'export { c } from "./node-c.cjs";\n',
		"src/cart/node-c.cts": "export const c = 1;\n",
		"src/cart/legacy.js":
			'const { b } = require("./nested/b"); exports.legacy = b;\n',
		"src/types.ts":
			'import type { Cart } from "@/cart/type"; export type Basket = Cart;\n',
	});
	const plan = await planMoveDirectory(source, target, project, {
		extensions: "preserve",
	});
	expect(plan.result.errors).toEqual([]);
	expect(plan.result.success).toBe(true);
	expect(plan.result.movedFiles).toHaveLength(7);
	const typeEdit = plan.result.edits.find(
		(edit) => edit.file === files.path("src/types.ts")
	);
	expect(typeEdit?.newText).toContain("@/domain/cart/type");
	await assert.doesNotReject(validateDirectoryMovePlan(plan));
});

test("[BDD:DIRM-019] refuse unsupported import-type rewrites without changing the tree", async () => {
	const { files, project, source, target } = await directoryFixture({
		"src/query.ts": 'export type Cart = typeof import("./cart");\n',
	});
	const plan = await planMoveDirectory(source, target, project);
	expect(plan.result.success).toBe(false);
	expect(plan.result.edits).toEqual([]);
	expect(plan.writes).toEqual([]);
	expect(await Bun.file(files.path("src/cart/a.ts")).exists()).toBe(true);
});

test("[BDD:DIRM-010] a newly hard-linked consumer invalidates the prewrite proof", async () => {
	const { files, project, source, target } = await directoryFixture();
	const plan = await planMoveDirectory(source, target, project);
	expect(plan.result.success).toBe(true);
	await link(files.path("src/use.ts"), files.path("consumer-alias.ts"));
	await assert.rejects(validateDirectoryMovePlan(plan), /hard.link/iu);
});

for (const manifest of [
	'{"name":"directory-fixture","exports":"./src/cart/index.ts"}',
	'{"name":"directory-fixture","bin":"./src/cart/a.ts"}',
	'{"name":"directory-fixture","bin":"./bin/missing.js"}',
]) {
	test(`[BDD:DIRM-019] protect declared or untraceable entrypoints ${manifest}`, async () => {
		const { project, source, target } = await directoryFixture({
			"package.json": manifest,
		});
		const plan = await planMoveDirectory(source, target, project);
		expect(plan.result.success).toBe(false);
		expect(plan.result.errors[0]?.message).toMatch(
			/entrypoint|coverage|binary/iu
		);
		expect(plan.writes).toEqual([]);
	});
}

test("[BDD:DIRM-019] computed local imports make directory coverage incomplete", async () => {
	const { project, source, target } = await directoryFixture({
		"src/computed.ts": "export const load = (name: string) => import(name);\n",
	});
	const plan = await planMoveDirectory(source, target, project);
	expect(plan.result.success).toBe(false);
	expect(plan.result.errors[0]?.message).toContain("computed");
	expect(plan.result.edits).toEqual([]);
});

for (const changed of ["consumer", "tree", "manifest"]) {
	test(`[BDD:DIRM-010] reject a stale ${changed} before writes`, async () => {
		const { files, project, source, target } = await directoryFixture();
		const plan = await planMoveDirectory(source, target, project);
		expect(plan.result.success).toBe(true);
		const change = {
			consumer: ["src/use.ts", "export const result = 99;\n"],
			tree: ["src/cart/new.ts", "export {};\n"],
			manifest: [
				"package.json",
				'{"name":"directory-fixture","exports":"./src/cart/index.ts"}',
			],
		}[changed];
		if (!change) {
			throw new Error("Missing fixture edit");
		}
		await Bun.write(files.path(change[0] ?? ""), change[1] ?? "");
		await assert.rejects(validateDirectoryMovePlan(plan));
	});
}
