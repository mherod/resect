import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { link, mkdir, rename, symlink } from "node:fs/promises";
import { makeProject } from "../commands/__test-helpers.ts";
import {
	inspectDirectoryMove,
	validateDirectoryMovePaths,
} from "./directory-move-paths.ts";
import { loadProjectDirect } from "./project.ts";

async function fixture() {
	const project = await makeProject({
		name: "directory-paths",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"package.json": '{"name":"directory-fixture","private":true}',
			"src/cart/z.ts": "export const z = 1;\n",
			"src/cart/nested/a.ts": "export const a = 2;\n",
			"src/use.ts": "export const retained = 3;\n",
		},
	});
	await mkdir(project.path("src/cart/empty"));
	return {
		fixture: project,
		project: loadProjectDirect(project.path("tsconfig.json")),
		source: project.path("src/cart"),
		target: project.path("src/domain/cart"),
	};
}

test("[BDD:DIRM-005] reject multiply linked source files before relocation", async () => {
	const { fixture: files, project, source, target } = await fixture();
	await link(files.path("src/cart/z.ts"), files.path("linked.ts"));
	await assert.rejects(
		inspectDirectoryMove(source, target, project),
		/hard.link/iu
	);
	expect(await Bun.file(files.path("src/cart/z.ts")).text()).toBe(
		"export const z = 1;\n"
	);
});

test("[BDD:DIRM-001,DIRM-002] inventory maps every source and empty child directory without writes", async () => {
	const { fixture: files, project, source, target } = await fixture();
	const plan = await inspectDirectoryMove(source, target, project);
	expect(plan.files).toEqual([
		{
			from: files.path("src/cart/nested/a.ts"),
			to: files.path("src/domain/cart/nested/a.ts"),
		},
		{
			from: files.path("src/cart/z.ts"),
			to: files.path("src/domain/cart/z.ts"),
		},
	]);
	expect(plan.directories).toEqual(["", "empty", "nested"]);
	expect(plan.caseOnly).toBe(false);
	expect(await Bun.file(target).exists()).toBe(false);
	expect(await Bun.file(files.path("src/cart/z.ts")).text()).toBe(
		"export const z = 1;\n"
	);
	await assert.doesNotReject(validateDirectoryMovePaths(plan));
});

for (const destination of [
	"src/cart",
	"src/cart/nested/new",
	"../outside",
	".",
	"src/use.ts",
]) {
	test(`[BDD:DIRM-003,DIRM-004] reject destination ${destination}`, async () => {
		const { fixture: files, project, source } = await fixture();
		await assert.rejects(
			inspectDirectoryMove(source, files.path(destination), project)
		);
	});
}

for (const entry of [
	"asset.png",
	"data.json",
	"tsconfig.json",
	"package.json",
	".git/config",
]) {
	test(`[BDD:DIRM-005,DIRM-006] reject unsupported tree entry ${entry}`, async () => {
		const { fixture: files, project, source, target } = await fixture();
		await Bun.write(files.path(`src/cart/${entry}`), "{}");
		await assert.rejects(inspectDirectoryMove(source, target, project));
		expect(await Bun.file(target).exists()).toBe(false);
	});
}

for (const directory of [false, true]) {
	test(`[BDD:DIRM-005] reject a ${directory ? "directory" : "file"} symlink`, async () => {
		const { fixture: files, project, source, target } = await fixture();
		await symlink(
			files.path(directory ? "src/cart/nested" : "src/use.ts"),
			files.path("src/cart/link")
		);
		await assert.rejects(
			inspectDirectoryMove(source, target, project),
			/link/iu
		);
	});
}

test("[BDD:DIRM-006] reject source excluded by the selected configuration", async () => {
	const { fixture: files, project, source, target } = await fixture();
	await Bun.write(files.path("src/cart/unknown.ts"), "export {};\n");
	await assert.rejects(
		inspectDirectoryMove(source, target, project),
		/project|membership/iu
	);
});

test("[BDD:DIRM-006] reject a target outside selected include patterns", async () => {
	const { fixture: files, source, target } = await fixture();
	await Bun.write(
		files.path("tsconfig.json"),
		JSON.stringify({
			compilerOptions: { types: [] },
			include: ["src/cart/**/*.ts"],
		})
	);
	await assert.rejects(
		inspectDirectoryMove(
			source,
			target,
			loadProjectDirect(files.path("tsconfig.json"))
		),
		/excluded|configuration/iu
	);
});

test("[BDD:DIRM-006] reject a destination owned by a nested package", async () => {
	const { fixture: files, project, source, target } = await fixture();
	await Bun.write(files.path("src/domain/package.json"), '{"name":"other"}');
	await assert.rejects(
		inspectDirectoryMove(source, target, project),
		/package/iu
	);
});

test("[BDD:DIRM-008] permit the selected directory basename case change without a probe write", async () => {
	const { fixture: files, project, source } = await fixture();
	const plan = await inspectDirectoryMove(
		source,
		files.path("src/Cart"),
		project
	);
	expect(plan.caseOnly).toBe(true);
	expect(plan.files.every((move) => move.to.includes("/src/Cart/"))).toBe(true);
	await assert.doesNotReject(validateDirectoryMovePaths(plan));
});

for (const kind of [
	"empty",
	"file",
	"existing-target",
	"linked-target",
	"nested-config",
]) {
	test(`[BDD:DIRM-003,DIRM-005,DIRM-006] refuse ${kind} without creating destination paths`, async () => {
		const { fixture: files, project, source, target } = await fixture();
		let selected = source;
		if (kind === "empty") {
			selected = files.path("src/cart/empty");
		} else if (kind === "file") {
			selected = files.path("src/cart/z.ts");
		} else if (kind === "existing-target") {
			await mkdir(target, { recursive: true });
		} else if (kind === "linked-target") {
			await symlink(files.path("src/cart"), files.path("src/domain"));
		} else {
			await Bun.write(files.path("src/domain/tsconfig.other.json"), "{}");
		}
		await assert.rejects(inspectDirectoryMove(selected, target, project));
		expect(await Bun.file(files.path("src/cart/z.ts")).text()).toBe(
			"export const z = 1;\n"
		);
	});
}

for (const changed of [
	"add",
	"remove",
	"source",
	"destination",
	"directory",
	"configuration",
]) {
	test(`[BDD:DIRM-010] reject ${changed} after planning`, async () => {
		const { fixture: files, project, source, target } = await fixture();
		const plan = await inspectDirectoryMove(source, target, project);
		if (changed === "add") {
			await Bun.write(files.path("src/cart/new.ts"), "export {};\n");
		}
		if (changed === "remove") {
			await rename(files.path("src/cart/z.ts"), files.path("src/retained.ts"));
		}
		if (changed === "source") {
			await Bun.write(files.path("src/cart/z.ts"), "export const z = 9;\n");
		}
		if (changed === "destination") {
			await mkdir(target, { recursive: true });
		}
		if (changed === "directory") {
			await mkdir(files.path("src/cart/later"));
		}
		if (changed === "configuration") {
			await Bun.write(files.path("src/tsconfig.later.json"), "{}");
		}
		await assert.rejects(validateDirectoryMovePaths(plan));
	});
}
