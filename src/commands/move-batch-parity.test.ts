import { expect, test } from "bun:test";
import ts from "typescript";
import { buildDependencyGraph } from "../core/graph.ts";
import { loadProject } from "../core/project.ts";
import { createResolutionContext } from "../core/resolver.ts";
import { scanModuleReferences } from "../core/scanner.ts";
import { createSourceFileFromText } from "../core/source-file.ts";
import {
	applyStructuredEdits,
	type StructuredEdit,
} from "../core/text-changes.ts";
import { createProjectFixtures, runGitCommand } from "./__test-helpers.ts";
import { moveBatch } from "./move-batch.ts";
import { updateInternalImports } from "./move-plan.ts";
import { MoveSession } from "./move-session.ts";

const makeProject = createProjectFixtures();

test("cross-package preview preserves cached importers and exactly predicts a mixed batch", async () => {
	const compilerOptions = {
		module: "ESNext",
		moduleResolution: "Bundler",
		target: "ESNext",
		strict: true,
		noEmit: true,
		types: [],
	};
	const files: Record<string, string> = {
		"package.json": JSON.stringify({
			private: true,
			name: "batch-parity-fixture",
			workspaces: ["apps/*", "packages/*"],
		}),
		"pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
		"apps/web/package.json": JSON.stringify({
			name: "web",
			dependencies: { "@scope/lib": "workspace:*" },
		}),
		"packages/lib/package.json": JSON.stringify({
			name: "@scope/lib",
			exports: { ".": "./src/index.ts" },
		}),
		"apps/web/tsconfig.json": JSON.stringify({
			compilerOptions: {
				...compilerOptions,
				baseUrl: ".",
				paths: {
					"@/*": ["./*"],
					"@scope/lib": ["../../packages/lib/src/index.ts"],
				},
			},
			include: ["**/*.ts", "../../packages/lib/src/**/*.ts"],
		}),
		"packages/lib/tsconfig.json": JSON.stringify({
			compilerOptions,
			include: ["src/**/*.ts"],
		}),
		"packages/lib/src/index.ts": "export const existing = 0;\n",
		"apps/web/lib/utils/a.ts": "export const a = 1;\n",
		"apps/web/lib/utils/b.ts": "export const b = 2;\n",
		"apps/web/lib/utils/c.ts": "export const c = 3;\n",
		"apps/web/lib/utils/d.ts":
			'import { a } from "./a";\nexport const d = a + 4;\n',
		"apps/web/lib/relative.ts":
			'import {a} from "./utils/a";\nimport {b} from "./utils/b";\nimport {c} from "./utils/c";\nimport {d} from "./utils/d";\nexport const sum = a+b+c+d;\n',
		"apps/web/lib/alias.ts":
			'import {a} from "@/lib/utils/a";\nimport {b} from "@/lib/utils/b";\nimport {c} from "@/lib/utils/c";\nimport {d} from "@/lib/utils/d";\nexport const sum = a+b+c+d;\n',
		"apps/web/lib/utils/__tests__/a.test.ts":
			'import {a} from "../a";\nexport const testValue = a;\n',
	};
	const fixture = await makeProject({
		name: "move-batch-parity",
		files,
		outsideRepo: true,
		git: true,
	});
	const moves = ["a", "b", "c", "d", "__tests__/a.test"].map((name) => ({
		source: fixture.path(`apps/web/lib/utils/${name}.ts`),
		target: fixture.path(`packages/lib/src/${name}.ts`),
	}));
	const options = {
		project: fixture.path("apps/web/tsconfig.json"),
		baseDir: fixture.dir,
		moves,
		verify: true,
	};
	const project = loadProject(options.project);
	const firstSource = fixture.path("apps/web/lib/utils/a.ts");
	const graphBefore = await buildDependencyGraph(project, {
		retainProgram: false,
	});
	expect(graphBefore.importedBy.get(firstSource)).toHaveLength(4);

	const preview = await moveBatch({ ...options, dryRun: true });
	expect(preview.success).toBe(true);
	for (const [file, content] of Object.entries(files)) {
		expect(await Bun.file(fixture.path(file)).text()).toBe(content);
	}
	for (const move of moves) {
		expect(await Bun.file(move.target).exists()).toBe(false);
	}
	expect(await runGitCommand(fixture.dir, ["status", "--porcelain=v1"])).toBe(
		""
	);
	const graphAfter = await buildDependencyGraph(project, {
		retainProgram: false,
	});
	expect(graphAfter.importedBy.get(firstSource)).toHaveLength(4);

	const expected = new Map(
		Object.entries(files).map(([file, content]) => [
			fixture.path(file),
			content,
		])
	);
	for (const item of preview.items) {
		const { from, to } = item.result.movedFile;
		const original = expected.get(from);
		if (original === undefined) {
			throw new Error(`Missing preview source: ${from}`);
		}
		expected.delete(from);
		expected.set(to, original);
		const editsByFile = new Map<string, StructuredEdit[]>();
		for (const edit of item.result.edits) {
			const edits = editsByFile.get(edit.file) ?? [];
			edits.push(edit);
			editsByFile.set(edit.file, edits);
		}
		for (const [file, edits] of editsByFile) {
			const content = expected.get(file);
			if (content === undefined) {
				throw new Error(`Missing preview edit target: ${file}`);
			}
			expected.set(file, applyStructuredEdits(content, edits));
		}
	}

	const applied = await moveBatch({ ...options, dryRun: false });
	expect(applied.success).toBe(true);
	expect(applied.rolledBack).toBe(false);
	expect(applied.typecheck?.success).toBe(true);
	expect(applied.typecheck?.newErrors).toHaveLength(0);
	expect(applied.items.map((item) => item.result.movedFile)).toEqual(
		moves.map((move) => ({ from: move.source, to: move.target }))
	);
	expect(applied.items).toEqual(preview.items);
	for (const [file, content] of expected) {
		expect(await Bun.file(file).text()).toBe(content);
	}
	for (const move of moves) {
		expect(await Bun.file(move.source).exists()).toBe(false);
	}
	expect(
		await Bun.file(fixture.path("packages/lib/src/d.ts")).text()
	).toContain('from "./a"');
	expect(
		await Bun.file(fixture.path("packages/lib/src/__tests__/a.test.ts")).text()
	).toContain('from "../a"');
	expect(
		await Bun.file(fixture.path("packages/lib/src/index.ts")).text()
	).not.toContain("a.test");
});

test.each([
	"default",
	"overlay",
	"unreadable",
	"deleted",
	"no-resolve",
] as const)("synchronous nested barrel lookup respects %s dependency reads", async (mode) => {
	const fixture = await makeProject({
		name: `move-barrel-${mode}`,
		outsideRepo: true,
		files: {
			"src/moved.ts":
				'import { value } from "@lib";\nexport const result = value;\n',
			"lib/index.ts": 'export * from "./value";\n',
			"lib/value.ts":
				mode === "overlay"
					? "export const other = 1;\n"
					: "export const value = 1;\n",
		},
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				baseUrl: ".",
				paths: { "@lib": ["lib/index.ts"] },
				noResolve: mode === "no-resolve",
			},
			include: ["src/**/*.ts"],
		},
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const source = fixture.path("src/moved.ts");
	const barrel = fixture.path("lib/index.ts");
	const sibling = fixture.path("lib/value.ts");
	const sourceAst = createSourceFileFromText(
		source,
		await Bun.file(source).text()
	);
	const barrelAst = createSourceFileFromText(
		barrel,
		await Bun.file(barrel).text()
	);
	let siblingReads = 0;
	const host: ts.ModuleResolutionHost = {
		...ts.sys,
		fileExists: (file) =>
			file === sibling && mode === "deleted" ? false : ts.sys.fileExists(file),
		readFile: (file) => {
			if (file !== sibling) {
				return ts.sys.readFile(file);
			}
			siblingReads += 1;
			return mode === "unreadable" || mode === "deleted"
				? undefined
				: "export const value = 2;\n";
		},
	};
	const result = updateInternalImports(
		sourceAst,
		scanModuleReferences(sourceAst, project),
		source,
		fixture.path("lib/moved.ts"),
		project,
		{ getSourceFile: (file) => (file === barrel ? barrelAst : undefined) },
		true,
		undefined,
		undefined,
		undefined,
		mode === "default" ? undefined : createResolutionContext(project, host)
	);
	const expected = mode === "default" || mode === "overlay" ? "./value" : ".";
	expect(result.newContent).toContain(`from "${expected}"`);
	if (mode === "no-resolve") {
		expect(siblingReads).toBe(0);
	}
	if (mode === "overlay" || mode === "unreadable") {
		expect(siblingReads).toBeGreaterThan(0);
	}
});

test("a retained Program preserves covered virtual siblings under noResolve", async () => {
	const fixture = await makeProject({
		name: "move-program-coverage",
		outsideRepo: true,
		files: {
			"src/value.ts": "export const value = 1;\n",
			"src/moved.ts":
				'import { value } from "@lib";\nexport const result = value;\n',
			"lib/index.ts": 'export * from "../src/value";\n',
		},
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				baseUrl: ".",
				paths: { "@lib": ["lib/index.ts"] },
				noResolve: true,
			},
			include: ["src/**/*.ts", "lib/**/*.ts"],
		},
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const graph = await buildDependencyGraph(project);
	expect(graph.program).toBeDefined();
	expect(graph.sourceMetadata).toBeUndefined();
	const session = new MoveSession(project, graph, true);
	expect(
		(
			await session.move(
				fixture.path("src/value.ts"),
				fixture.path("lib/value.ts")
			)
		).success
	).toBe(true);
	const moved = await session.move(
		fixture.path("src/moved.ts"),
		fixture.path("lib/moved.ts"),
		{ prefer: "relative" }
	);
	expect(moved.success).toBe(true);
	expect(
		await session.context.readFile(fixture.path("lib/moved.ts"))
	).toContain('from "./value"');
});
