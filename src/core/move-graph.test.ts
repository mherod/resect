import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { cleanup, makeFixture } from "../commands/__test-helpers.ts";
import { bunRuntime } from "../runtime/index.ts";
import { buildDependencyGraph } from "./graph.ts";
import { MoveGraphUpdater } from "./move-graph.ts";
import { loadProject } from "./project.ts";
import { createOverlayResolutionHost } from "./resolution-overlay.ts";
import { createSourceFileFromText } from "./source-file.ts";

const directories: string[] = [];

afterEach(async () => {
	for (const directory of directories.splice(0)) {
		await cleanup(directory);
	}
});

test.each([
	{
		name: "additions",
		before: "",
		after: 'export { keep } from "./keep";\n',
		destination: 'export * from "./value";\n',
	},
	{
		name: "removals",
		before: 'export * from "./value";\n',
		after: "",
		destination: "",
	},
	{
		name: "mixed changes",
		before: 'export * from "./value";\nexport * from "./keep";\n',
		after: 'export * from "./keep";\n',
		destination: 'export * from "./value";\n',
	},
])("graph refresh matches a fresh graph after $name", async ({
	before,
	after,
	destination,
}) => {
	const directory = await makeFixture(
		"move-graph",
		{
			"src/value.ts": "export const value = 1;\n",
			"src/keep.ts": "export const keep = 2;\n",
			"src/index.ts": before,
			"src/nested/index.ts": "",
		},
		{ outsideRepo: true, tsconfig: "bundler" }
	);
	directories.push(directory);
	const projectPath = path.join(directory, "tsconfig.json");
	const project = loadProject(projectPath);
	const graph = await buildDependencyGraph(project, { retainProgram: false });
	const source = path.join(directory, "src/value.ts");
	const target = path.join(directory, "src/nested/value.ts");
	const oldBarrel = path.join(directory, "src/index.ts");
	const newBarrel = path.join(directory, "src/nested/index.ts");
	await Bun.write(target, await Bun.file(source).text());
	await bunRuntime.fs.deleteFile(source);
	await Bun.write(oldBarrel, after);
	await Bun.write(newBarrel, destination);
	const updater = new MoveGraphUpdater(graph, project, async (file) =>
		createSourceFileFromText(file, await Bun.file(file).text())
	);
	await updater.update({
		success: true,
		movedFile: { from: source, to: target },
		edits: [],
		errors: [],
		updatedReferences: [oldBarrel, newBarrel].map((file) => ({
			file,
			line: 1,
			oldSpecifier: "./value",
			newSpecifier: "./nested/value",
		})),
	});
	const fresh = await buildDependencyGraph(loadProject(projectPath), {
		retainProgram: false,
	});
	expect(graph.imports).toEqual(fresh.imports);
	expect(graph.importedBy).toEqual(fresh.importedBy);
	expect(graph.barrelFiles).toEqual(fresh.barrelFiles);
	expect(graph.barrelReExports).toEqual(fresh.barrelReExports);
	expect(graph.imports.has(source)).toBe(false);
	expect(graph.importedBy.has(source)).toBe(false);
});

test("a failed rescan preserves indexes and the reusable graph cache", async () => {
	const directory = await makeFixture(
		"move-graph-failure",
		{
			"src/value.ts": "export const value = 1;\n",
			"src/index.ts": 'export * from "./value";\n',
		},
		{ outsideRepo: true, tsconfig: "bundler" }
	);
	directories.push(directory);
	const project = loadProject(path.join(directory, "tsconfig.json"));
	const graph = await buildDependencyGraph(project, { retainProgram: false });
	const before = structuredClone(graph);
	const source = path.join(directory, "src/value.ts");
	const target = path.join(directory, "src/nested/value.ts");
	const updater = new MoveGraphUpdater(graph, project, async (file) => {
		if (file !== target) {
			throw new Error("rescan failed");
		}
		return createSourceFileFromText(file, "export const value = 1;\n");
	});
	let failure: unknown;
	try {
		await updater.update({
			success: true,
			movedFile: { from: source, to: target },
			edits: [],
			updatedReferences: [],
			errors: [],
		});
	} catch (error) {
		failure = error;
	}
	expect(failure).toEqual(new Error("rescan failed"));
	expect(graph).toEqual(before);
	expect(await buildDependencyGraph(project, { retainProgram: false })).toBe(
		graph
	);
});

test("in-place preview refresh is atomic and updates only covered imports and barrels", async () => {
	const directory = await makeFixture(
		"move-graph-preview",
		{
			"src/old.ts": "export const old = 1;\n",
			"src/keep.ts": "export const keep = 2;\n",
			"src/use.ts": 'import { old } from "./old";\n',
			"src/index.ts": 'export * from "./old";\n',
			"src/other.ts": 'import { keep } from "./keep";\n',
		},
		{ outsideRepo: true, tsconfig: "bundler" }
	);
	directories.push(directory);
	const project = loadProject(path.join(directory, "tsconfig.json"));
	const graph = await buildDependencyGraph(project, { retainProgram: false });
	const before = structuredClone(graph);
	const file = (name: string) => path.join(directory, "src", name);
	const index = file("index.ts");
	const use = file("use.ts");
	const keep = file("keep.ts");
	const other = file("other.ts");
	const unchanged = graph.imports.get(other);
	const overlay = new Map([
		[use, 'export * from "./keep";\n'],
		[index, 'import { keep } from "./keep";\n'],
		[file("uncovered.ts"), 'export * from "./old";\n'],
	]);
	const host = createOverlayResolutionHost(overlay);
	const reads: string[] = [];
	let fail = true;
	const updater = new MoveGraphUpdater(graph, project, async (source) => {
		reads.push(source);
		if (fail && source === index) {
			throw new Error("preview failed");
		}
		return createSourceFileFromText(source, overlay.get(source) ?? "");
	});
	const failure = await updater
		.refreshSources(overlay.keys(), host)
		.catch((error: unknown) => error);
	expect(failure).toEqual(new Error("preview failed"));
	expect(graph).toEqual(before);
	expect(await buildDependencyGraph(project, { retainProgram: false })).toBe(
		graph
	);

	fail = false;
	await updater.refreshSources(overlay.keys(), host);
	expect(reads).toEqual([use, index, use, index]);
	expect(graph.program).toBeUndefined();
	expect(graph.imports.get(other)).toBe(unchanged);
	expect(graph.imports.has(file("uncovered.ts"))).toBe(false);
	expect(graph.importedBy.has(file("old.ts"))).toBe(false);
	expect(graph.importedBy.get(keep)?.map((ref) => ref.sourceFile)).toEqual(
		[...before.imports.keys()].filter((source) =>
			[use, index, other].includes(source)
		)
	);
	expect(graph.barrelFiles).toEqual(new Set([use]));
	expect(graph.barrelReExports).toEqual(new Map([[use, [keep]]]));
	const fresh = await buildDependencyGraph(project, { retainProgram: false });
	expect(fresh).not.toBe(graph);
	expect(fresh.imports).toEqual(before.imports);
	expect(fresh.importedBy).toEqual(before.importedBy);
});
