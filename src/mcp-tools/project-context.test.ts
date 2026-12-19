import { expect, spyOn, test } from "bun:test";
import {
	createProjectFixtures,
	type ProjectFixture,
	parseMcpTextPayload,
} from "../commands/__test-helpers.ts";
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
