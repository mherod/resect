import { expect, spyOn, test } from "bun:test";
import {
	createProjectFixtures,
	type ProjectFixture,
	parseMcpTextPayload,
} from "../commands/__test-helpers.ts";
import type { SerializedEdit } from "../core/text-changes.ts";
import { analyzeTool } from "./analysis.ts";
import {
	mockCleanupTool,
	namingTool,
	testRelocationTool,
	tidyTool,
} from "./hygiene.ts";
import {
	aliasTool,
	extractCommonTool,
	extractComponentTool,
	inlineTool,
	moveTool,
} from "./mutating.ts";

const projects = await import("../core/project.ts");
const discovery = await import("../core/tsconfig-discovery.ts");
const components = await import("../commands/extract-component-analyze.ts");
const graphs = await import("../core/graph.ts");
const workspace = await import("../core/workspace.ts");
const makeProject = createProjectFixtures();

function countSetup() {
	const { createProjectLoader, resolveTsConfig, loadProjectDirect } = projects;
	const { discoverProject, toProjectConfig } = discovery;
	const counts = { resolves: 0, loads: 0, discoveries: 0 };
	const loader = spyOn(projects, "createProjectLoader").mockImplementation(
		(deps) =>
			createProjectLoader({
				...deps,
				resolveTsConfig(...args) {
					counts.resolves++;
					return resolveTsConfig(...args);
				},
				loadProjectDirect(config) {
					counts.loads++;
					return loadProjectDirect(config);
				},
				toProjectConfig(config) {
					counts.loads++;
					return toProjectConfig(config);
				},
				discoverProject(root) {
					counts.discoveries++;
					return discoverProject(root);
				},
			})
	);
	const resolve = spyOn(projects, "resolveTsConfig");
	const load = spyOn(projects, "loadProject");
	const prepare = spyOn(components, "prepareExtractComponent");
	const graph = spyOn(graphs, "buildDependencyGraph");
	const ws = spyOn(workspace, "discoverWorkspace");
	const discover = spyOn(discovery, "discoverProject");
	return {
		stats: () => ({
			...counts,
			loaders: loader.mock.calls.length,
			directResolves: resolve.mock.calls.length,
			directLoads: load.mock.calls.length,
			directDiscoveries: discover.mock.calls.length,
			analyses: prepare.mock.calls.length,
			graphs: graph.mock.calls.length,
			workspaces: ws.mock.calls.length,
		}),
		restore() {
			for (const spy of [loader, resolve, load, prepare, graph, ws, discover]) {
				spy.mockRestore();
			}
		},
	};
}

const preview = { dryRun: true, verify: true, force: false };
// Naming applies a real rename. Its MoveSession owns a mutable graph separate from the report.
const tools: [
	string,
	number,
	(f: ProjectFixture) => ReturnType<typeof analyzeTool>,
][] = [
	[
		"analyze",
		1,
		async (f) =>
			analyzeTool(f.path("one.ts"), { project: f.dir, workspace: true }),
	],
	[
		"tidy",
		1,
		async (f) =>
			tidyTool(f.dir, { experimental: true, workspace: true, fix: false }),
	],
	[
		"naming",
		2,
		async (f) =>
			namingTool(f.dir, {
				fix: true,
				dryRun: false,
				workspace: true,
				case: "kebab-case",
			}),
	],
	[
		"test-relocation",
		1,
		async (f) => testRelocationTool(f.dir, { fix: true, workspace: true }),
	],
	[
		"mock-cleanup",
		1,
		async (f) => mockCleanupTool(f.dir, { fix: false, dryRun: false }),
	],
	[
		"alias",
		0,
		async (f) =>
			aliasTool({ target: f.path("one.ts"), prefer: "relative", ...preview }),
	],
	[
		"move",
		1,
		async (f) =>
			moveTool({
				source: f.path("one.ts"),
				target: f.path("other.ts"),
				verbose: false,
				workspace: true,
				...preview,
			}),
	],
	[
		"inline",
		1,
		async (f) => inlineTool({ barrelFile: f.path("barrel.ts"), ...preview }),
	],
	[
		"extract-common",
		0,
		async (f) =>
			extractCommonTool({
				directory: f.dir,
				project: f.path("tsconfig.json"),
				workspace: false,
				force: false,
				dryRun: false,
				verify: false,
			}),
	],
	[
		"extract-component",
		0,
		async (f) =>
			extractComponentTool(f.path("App.tsx"), "section", f.path("New.tsx"), {
				dryRun: false,
			}),
	],
];

test.each(
	tools
)("%s reuses one primary MCP setup", async (name, expectedGraphs, run) => {
	const f = await makeProject({
		name: `mcp-primary-${name}`,
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				jsx: "preserve",
				target: "ES2022",
				module: "esnext",
				moduleResolution: "bundler",
				types: [],
			},
			include: ["*.ts", "*.tsx"],
		},
		files: {
			"one.ts": "export const value=1;\n",
			"barrel.ts": 'export {value} from "./one";\n',
			"consumer.ts":
				'import {value} from "./barrel"; export const count=value;\n',
			"jsx.d.ts":
				"declare namespace JSX { interface IntrinsicElements { section: unknown } }\n",
			"App.tsx": "export function App(){return <section>test</section>}\n",
			"copy-a.ts":
				"export function twice(n:number){ const value=n*2; return value+n; }\n",
			"copy-b.ts":
				"export function twice(n:number){ const value=n*2; return value+n; }\n",
		},
	});
	const observed = countSetup();
	try {
		const result = await run(f);
		const stats = observed.stats();
		const payload = parseMcpTextPayload<Record<string, unknown>>(result);

		expect(result.isError).not.toBeTrue();
		expect(stats).toMatchObject({
			resolves: 1,
			loads: 1,
			loaders: 1,
			discoveries: name === "alias" ? 0 : 1,
			directLoads: 0,
			directResolves: 0,
			directDiscoveries: 0,
			analyses: name === "extract-component" ? 1 : 0,
		});
		expect(stats.graphs).toBe(expectedGraphs);
		if (name === "extract-common") {
			expect(payload).toMatchObject({ success: true, totalRemoved: 1 });
		}
		if (name === "extract-component") {
			expect(payload).toMatchObject({
				classificationError: null,
				result: { success: true, dryRun: false },
			});
		}
		if (name === "naming") {
			expect(payload).toMatchObject({ success: true, dryRun: false });
		}
		if (name === "move" || name === "test-relocation" || name === "analyze") {
			expect(stats.workspaces).toBe(1);
		}
	} finally {
		observed.restore();
	}
});

test("component preview preserves the located target when project analysis is unavailable", async () => {
	const fixture = await makeProject({
		name: "mcp-locate-only",
		outsideRepo: true,
		files: { "a.tsx": "export const card=<section>test</section>;\n" },
	});
	const file = fixture.path("a.tsx");
	const target = fixture.path("Card.tsx");
	const preview = await extractComponentTool(file, "section", target);
	expect(parseMcpTextPayload<unknown>(preview)).toMatchObject({
		file,
		selector: "section",
		dryRun: true,
		classification: null,
		classificationError: "Could not find tsconfig.json",
		generatedModule: null,
		writes: [],
	});
	const failure = await extractComponentTool(file, "section", target, {
		dryRun: false,
	}).catch((error: unknown) => error);
	expect(failure).toEqual(new Error("Could not find tsconfig.json"));
	expect(await Bun.file(target).exists()).toBeFalse();
});

test.each([
	false,
	true,
])("all six tidy planners share a single selection and report graph set (workspace=%s)", async (expanded) => {
	const mock =
		'declare const vi:any; vi.mock("./misc/helper",()=>({helper:2,missing:3}));';
	const consumer =
		'import {helper} from "../misc/helper";export const val=helper(2);';
	const f = await makeProject({
		name: "tidy-all-planners",
		outsideRepo: true,
		files: {
			"package.json": '{"name":"demo","workspaces":["packages/*"]}',
			"packages/a/package.json": '{"name":"a"}',
			"packages/b/package.json": '{"name":"b"}',
			"packages/a/tsconfig.json":
				'{"compilerOptions":{"types":[]},"include":["src/**/*.ts"]}',
			"packages/b/tsconfig.json":
				'{"compilerOptions":{"types":[]},"include":["src/**/*.ts"]}',
			"packages/a/src/misc/helper.ts":
				"export function helper(x:number){const bonus=x+3; return bonus*2;}",
			"packages/a/src/consumers/use.ts": consumer,
			"packages/a/src/mock.test.ts": mock,
			"packages/b/src/other.ts":
				"export function similar(x:number){const bonus=x+3; return bonus*2;}",
		},
	});
	const collection = await import("../core/similarity-collection.ts");
	const { ALL_TIDY_FIX_CATEGORIES } = await import("../commands/tidy.ts");
	const observed = countSetup();
	const sets = spyOn(graphs, "buildProjectGraphs");
	const parse = spyOn(collection, "collectFileFunctions");
	const syntax = spyOn(collection, "collectFunctions");
	try {
		const result = await tidyTool(f.path("packages/a"), {
			experimental: true,
			workspace: expanded,
			fix: true,
			dryRun: true,
			fixCategories: [...ALL_TIDY_FIX_CATEGORIES],
			aliasPrefer: "relative",
		});
		const payload = parseMcpTextPayload<{
			success: boolean;
			report: {
				edits: SerializedEdit[];
				summary: { categories: { similar: number } };
			};
		}>(result);
		expect(payload.success).toBe(true);
		expect(payload.report.edits).toEqual([
			{
				file: "src/misc/__tests__/helper.test.ts",
				start: 0,
				end: mock.length,
				oldText: mock,
				newText:
					'declare const vi:any; vi.mock("../../consumers/helper",()=>({ helper:2 }));',
			},
			{
				file: "src/consumers/use.ts",
				start: 0,
				end: consumer.length,
				oldText: consumer,
				newText: consumer.replace("../misc/helper", "./helper"),
			},
		]);
		expect(payload.report.summary.categories.similar).toBe(expanded ? 1 : 0);
		const configs = expanded ? 2 : 1;
		// The move preview owns a separate mutable graph. Planning consumes the report's graphs.
		expect(observed.stats()).toMatchObject({
			resolves: 1,
			loaders: 1,
			loads: configs,
			discoveries: configs,
			workspaces: 1,
			graphs: configs + 1,
			directResolves: 0,
			directLoads: 0,
		});
		expect(sets).toHaveBeenCalledTimes(configs);
		expect(parse).not.toHaveBeenCalled();
		expect(syntax).toHaveBeenCalledTimes(expanded ? 4 : 3);
	} finally {
		syntax.mockRestore();
		parse.mockRestore();
		sets.mockRestore();
		observed.restore();
	}
});

async function selectionFixture(withMissing: boolean) {
	const a = JSON.stringify({
		compilerOptions: {
			types: [],
			module: "preserve",
			target: "es2022",
			skipLibCheck: true,
		},
		include: ["src/**/*.ts"],
		...(withMissing ? { files: ["src/gone.ts"] } : {}),
	});
	return makeProject({
		name: "setup-rollup",
		outsideRepo: true,
		git: true,
		files: {
			"package.json": '{"workspaces":["packages/*"],"private":true}',
			".gitignore": "packages/a/src/emitted/\n",
			"packages/a/package.json": '{"name":"@example/a"}',
			"packages/a/tsconfig.json": a,
			"packages/a/src/core/value.ts": "export const value=1;\n",
			"packages/a/src/lib/index.ts": 'export {value} from "../core/value";\n',
			"packages/a/src/emitted/index.ts":
				'export {value} from "../core/value";\n',
			"packages/a/src/tests/value.test.ts":
				'import {value} from "../core/value";export const test=value;\n',
			"packages/b/package.json": '{"name":"@example/b"}',
			"packages/b/tsconfig.json": JSON.stringify({
				compilerOptions: { types: [], skipLibCheck: true, module: "preserve" },
				include: ["src/**/*.ts"],
			}),
			"packages/b/src/index.ts": 'export {value} from "../../a/src/lib";\n',
		},
	});
}

test.each([
	"audit",
	"barrel",
	"unused",
] as const)("%s keeps skipped and ignored source coverage with one project per config", async (name) => {
	const f = await selectionFixture(true);
	const { analyzeAudit, analyzeBarrels, findUnusedExports } = await import(
		"../index.ts"
	);
	const directory = f.path("packages/a");
	const options = { directory, workspace: true, json: true };
	const observed = countSetup();
	try {
		const report = await (async () => {
			if (name === "audit") {
				return (await analyzeAudit(options))?.report;
			}
			if (name === "barrel") {
				return (await analyzeBarrels(options)).report;
			}
			return findUnusedExports(directory, options);
		})();
		expect(report).toBeDefined();
		if (!report) {
			throw new Error("report not available");
		}
		expect(report.skippedFiles).toContain(f.path("packages/a/src/gone.ts"));
		if ("barrels" in report) {
			expect(report.barrels.map((item) => item.barrel)).toContain(
				f.path("packages/a/src/lib/index.ts")
			);
			expect(report.barrels.map((item) => item.barrel)).not.toContain(
				f.path("packages/a/src/emitted/index.ts")
			);
			expect(report.warnings.length).toBeGreaterThan(0);
		} else if ("excludedNonSourceFileCount" in report) {
			expect(report.excludedNonSourceFileCount).toBeGreaterThan(0);
		} else {
			expect(report.excludedNonSourceFiles.map((item) => item.file)).toContain(
				f.path("packages/a/src/emitted/index.ts")
			);
		}
		expect(observed.stats()).toMatchObject({
			resolves: 1,
			loads: 2,
			graphs: 2,
			workspaces: 1,
			loaders: 1,
			directLoads: 0,
			directResolves: 0,
		});
	} finally {
		observed.restore();
	}
});

test("test relocation shares the expanded workspace during a real move", async () => {
	const f = await selectionFixture(false);
	const observed = countSetup();
	try {
		const result = await testRelocationTool(f.path("packages/a"), {
			workspace: true,
			dryRun: false,
			fix: true,
		});
		const payload = parseMcpTextPayload<{ success: boolean; moves: unknown[] }>(
			result
		);
		expect(payload.success).toBe(true);
		expect(payload.moves).toHaveLength(1);
		expect(
			await Bun.file(
				f.path("packages/a/src/core/__tests__/value.test.ts")
			).exists()
		).toBe(true);
		expect(observed.stats()).toMatchObject({
			resolves: 1,
			loads: 2,
			loaders: 1,
			graphs: 3,
			workspaces: 1,
			directResolves: 0,
			directLoads: 0,
		});
	} finally {
		observed.restore();
	}
});
