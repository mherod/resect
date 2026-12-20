import { expect, spyOn, test } from "bun:test";
import { createProjectFixtures } from "../commands/__test-helpers.ts";
import {
	collectPlanToOutputUpdates,
	collectPlanUpdates,
	type FileUpdate,
	planFileUpdates,
} from "../commands/extract-common-rewrite.ts";
import { locateFunctionNode } from "../commands/extract-common-select.ts";
import { updateInternalImports } from "../commands/move-plan.ts";
import { loadProject } from "./project.ts";
import { scanExports, scanModuleReferences } from "./scanner.ts";
import { collectFileFunctions } from "./similarity-collection.ts";
import { createSourceFileFromText } from "./source-file.ts";
import { updateBarrelExports, updateFileReferences } from "./updater.ts";
import type { WorkspaceInfo } from "./workspace.ts";

const resolver = await import("./resolver.ts");
const makeProject = createProjectFixtures();
const moved =
	"export const value = 1;\nexport type Shape = { size: number };\n";
const barrel =
	'export { value, type Shape } from "./old";\nexport const stay = 2;\n';

async function fixture() {
	const files = await makeProject({
		name: "specifier-consumers",
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				types: [],
				module: "preserve",
				paths: { "@a/*": ["./a/src/*"] },
			},
			include: ["**/*.ts"],
		},
		files: {
			"a/src/old.ts": moved,
			"a/src/index.ts": barrel,
			"a/src/lib.ts": "export const util = 2;\n",
			"a/src/duplicate.ts":
				"export type Local = { first: number; second: string; third: boolean };\n",
			"b/src/model.ts":
				"export type Shared = { first: number; second: string; third: boolean };\n",
			"b/src/other.ts":
				"type Internal = { first: number; second: string; third: boolean };\n",
			"b/src/index.ts": 'export type { Shared } from "./model";\n',
		},
	});
	const workspace: WorkspaceInfo = {
		root: files.dir,
		type: "pnpm",
		patterns: ["a", "b"],
		packages: ["a", "b"].map((name) => ({
			name: `@scope/${name}`,
			path: files.path(name),
			packageJsonPath: files.path(`${name}/package.json`),
			srcDir: "src",
			barrelFiles: [files.path(`${name}/src/index.ts`)],
		})),
	};
	const project = loadProject(files.path("tsconfig.json"));
	return { files, workspace, project };
}

test.each([
	true,
	false,
])("one route lookup serves direct, split, whole and removed references (route=%s)", async (available) => {
	const { files, project, workspace } = await fixture();
	const oldPath = files.path("a/src/old.ts");
	const target = files.path("b/src/next.ts");
	// The consumer already belongs to the destination. The old and new targets determine the move boundary.
	const source = createSourceFileFromText(
		files.path("b/src/use.ts"),
		[
			'import { value as direct } from "../../a/src/old";',
			'import { stay, type Shape as Alias } from "../../a/src";',
			'import { value } from "../../a/src";',
			'export * from "../../a/src/old";',
			'const label = "../../a/src/old";',
			"",
		].join("\n")
	);
	const refs = scanModuleReferences(source, project).map((ref) => ({
		...ref,
		resolvedPath: oldPath,
	}));
	expect(refs).toHaveLength(4);
	const route = spyOn(resolver, "findCrossPackageMoveImport");
	try {
		if (!available) {
			route.mockReturnValue(null);
		}
		const result = updateFileReferences(
			source,
			refs,
			oldPath,
			target,
			project,
			workspace,
			scanExports(createSourceFileFromText(oldPath, moved))
		);
		expect(route).toHaveBeenCalledTimes(1);
		expect(result.errors).toEqual([]);
		const indirect = available ? "@scope/b" : "../../a/src";
		const direct = available ? "@scope/b" : "./next";
		expect(result.newContent).toBe(
			[
				`import { value as direct } from "${direct}";`,
				`import type { Shape as Alias } from "${indirect}";`,
				'import { stay } from "../../a/src";',
				`import { value } from "${indirect}";`,
				'const label = "../../a/src/old";',
				"",
			].join("\n")
		);
	} finally {
		route.mockRestore();
	}
});

test("a barrel rewrites same-package paths but removes outgoing re-exports", async () => {
	const { files, project, workspace } = await fixture();
	const source = createSourceFileFromText(files.path("a/src/index.ts"), barrel);
	const oldPath = files.path("a/src/old.ts");
	expect(
		updateBarrelExports(
			source,
			oldPath,
			files.path("a/src/model/index.ts"),
			project,
			workspace
		).newContent
	).toBe(barrel.replace("./old", "./model"));
	expect(
		updateBarrelExports(
			source,
			oldPath,
			files.path("b/src/model.ts"),
			project,
			workspace
		).newContent
	).toBe("export const stay = 2;\n");
});

test("an explicit alias preference overrides the moved file's transform default", async () => {
	const { files, project, workspace } = await fixture();
	const oldPath = files.path("a/src/old.ts");
	const source = createSourceFileFromText(
		oldPath,
		'import { util } from "@a/lib";\n'
	);
	const refs = scanModuleReferences(source, project);
	expect(refs).toHaveLength(1);
	const rewrite = (prefer?: "alias" | "relative") =>
		updateInternalImports(
			source,
			refs,
			oldPath,
			files.path("a/src/new/home.ts"),
			project,
			{ getSourceFile: () => undefined },
			true,
			prefer,
			"preserve",
			workspace
		);
	expect(rewrite().newContent).toBe('import { util } from "../lib";\n');
	expect(rewrite("relative").newContent).toBe(rewrite().newContent);
	expect(rewrite("alias").newContent).toBe(source.text);
});

async function firstDeclaration(file: string) {
	const [info] = await collectFileFunctions(file);
	const node = info && locateFunctionNode(info);
	if (!node) {
		throw new Error(`Missing declaration in ${file}`);
	}
	return node;
}

test("both extraction collectors route each importer independently and preserve local type names", async () => {
	const { files, workspace } = await fixture();
	const shared = files.path("b/src/model.ts");
	const local = files.path("a/src/duplicate.ts");
	const internal = files.path("b/src/other.ts");
	const canonical = await firstDeclaration(shared);
	const duplicates = await Promise.all([
		firstDeclaration(local),
		firstDeclaration(internal),
	]);
	const plan = {
		canonical,
		duplicates,
		group: {
			score: 1,
			bucket: "exact" as const,
			functions: [canonical, ...duplicates].map((n) => n.info),
		},
	};
	const route = spyOn(resolver, "findCrossPackageImport");
	try {
		for (const output of [false, true]) {
			const updates = new Map<string, FileUpdate>();
			if (output) {
				collectPlanToOutputUpdates(plan, shared, updates, true, workspace);
			} else {
				collectPlanUpdates(plan, updates, true, workspace);
			}
			expect(updates.get(shared)?.imports ?? []).toEqual([]);
			expect(updates.get(local)?.imports).toEqual([
				'export type { Shared as Local } from "@scope/b";',
			]);
			expect(updates.get(internal)?.imports).toEqual([
				'import type { Shared as Internal } from "./model.ts";',
			]);
			const writes = await planFileUpdates(updates);
			expect(writes.find((w) => w.file === internal)?.content.trim()).toBe(
				'import type { Shared as Internal } from "./model.ts";'
			);
			expect(writes.find((w) => w.file === local)?.content.trim()).toBe(
				'export type { Shared as Local } from "@scope/b";'
			);
		}
		expect(route).toHaveBeenCalledTimes(2);
		expect(route).toHaveBeenCalledWith(shared, workspace, false);
		route.mockReturnValue(null);
		const updates = new Map<string, FileUpdate>();
		collectPlanUpdates(plan, updates, false, workspace);
		expect(updates.get(local)?.imports).toEqual([
			'export type { Shared as Local } from "../../b/src/model";',
		]);
	} finally {
		route.mockRestore();
	}
});
