import { expect, spyOn, test } from "bun:test";
import path from "node:path";
import { buildDependencyGraph } from "../core/graph.ts";
import { loadProjectDirect, resolveTsConfig } from "../core/project.ts";
import {
	type ProjectContextDependencies,
	resolveProjectGraphContext,
} from "../core/project-context.ts";
import { toProjectConfig } from "../core/tsconfig-discovery.ts";
import {
	createProjectFixtures,
	type ProjectFixture,
} from "./__test-helpers.ts";
import { affected, affectedWithContext } from "./affected.ts";
import {
	buildMockCleanupReport,
	buildMockCleanupReportWithContext,
	mockCleanupCommand,
} from "./mock-cleanup.ts";
import {
	applyNamingFix,
	applyNamingFixWithContext,
	buildNamingReport,
	buildNamingReportWithContext,
} from "./naming.ts";
import {
	buildOrganiseReport,
	buildOrganiseReportWithContext,
} from "./organise.ts";
import {
	buildTestRelocationReport,
	buildTestRelocationReportWithContext,
	testRelocationCommand,
} from "./test-relocation.ts";
import { findUnusedExports, findUnusedExportsFromGraphs } from "./unused.ts";

const makeProject = createProjectFixtures();
const contextModule = await import("../core/project-context.ts");
const originalResolve = contextModule.resolveProjectGraphContext;

function observeContexts() {
	const counts = {
		resolutions: 0,
		projects: [] as string[],
		graphs: [] as string[],
	};
	const dependencies: Partial<ProjectContextDependencies> = {
		resolveTsConfig(...args) {
			counts.resolutions += 1;
			return resolveTsConfig(...args);
		},
		loadProjectDirect(config) {
			const project = loadProjectDirect(config);
			counts.projects.push(project.tsconfigPath);
			return project;
		},
		toProjectConfig(config) {
			counts.projects.push(config.path);
			return toProjectConfig(config);
		},
		async buildDependencyGraph(project, options) {
			counts.graphs.push(project.tsconfigPath);
			return buildDependencyGraph(project, options);
		},
	};
	const spy = spyOn(
		contextModule,
		"resolveProjectGraphContext"
	).mockImplementation((options) => originalResolve(options, dependencies));
	return { counts, spy };
}

async function makeConsumerProject(name: string) {
	return makeProject({
		name,
		outsideRepo: true,
		files: {
			"tsconfig.json": JSON.stringify({ include: ["src/**/*.ts"] }),
			"tsconfig.scripts.json": JSON.stringify({ include: ["scripts/**/*.ts"] }),
			"src/BadName.ts": "export const usefulValue = 1;\n",
			"scripts/main.ts":
				'import { usefulValue } from "../src/BadName"; export const used = usefulValue;\n',
		},
	});
}

const reportConsumers: [
	string,
	(fixture: ProjectFixture) => Promise<unknown>,
][] = [
	["organise", async ({ dir }) => buildOrganiseReport({ directory: dir })],
	[
		"mock-cleanup",
		async ({ dir }) => buildMockCleanupReport({ directory: dir }),
	],
	["naming", async ({ dir }) => buildNamingReport({ directory: dir })],
	[
		"test-relocation",
		async ({ dir }) => buildTestRelocationReport({ directory: dir }),
	],
	[
		"affected",
		async (fixture) => affected({ files: [fixture.path("src/BadName.ts")] }),
	],
	["unused", async ({ dir }) => findUnusedExports(dir)],
	[
		"naming preview",
		async ({ dir }) =>
			applyNamingFix({ directory: dir, case: "kebab-case", dryRun: true }),
	],
	[
		"mock-cleanup fix",
		async (fixture) =>
			fixture.captureOutput(async () =>
				mockCleanupCommand({
					directory: fixture.dir,
					fix: true,
					force: true,
					json: true,
				})
			),
	],
	[
		"test-relocation fix",
		async (fixture) =>
			fixture.captureOutput(async () =>
				testRelocationCommand({
					directory: fixture.dir,
					fix: true,
					force: true,
					json: true,
				})
			),
	],
];

test.each(
	reportConsumers
)("%s resolves once and retains distinct selected-project configs", async (name, run) => {
	const fixture = await makeConsumerProject(
		`consumer-${name.replaceAll(" ", "-")}`
	);
	const { counts, spy } = observeContexts();
	try {
		await run(fixture);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(counts.resolutions).toBe(1);
		expect(counts.projects).toEqual([
			fixture.path("tsconfig.json"),
			fixture.path("tsconfig.scripts.json"),
		]);
		expect(counts.graphs).toEqual(counts.projects);
	} finally {
		spy.mockRestore();
	}
});

test.each([
	"naming",
	"mock-cleanup",
	"test-relocation",
] as const)("%s applies changes with one primary setup", async (command) => {
	const fixture = await makeProject({
		name: `consumer-apply-${command}`,
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"src/BadName.ts": "export const value = 1;\n",
			"tests/BadName.test.ts": [
				'import { value } from "../src/BadName";',
				"declare const vi: { mock(specifier: string, factory: () => Record<string, unknown>): void };",
				'vi.mock("../src/BadName", () => ({ value: 1, obsolete: 2 }));',
				"export const used = value;",
			].join("\n"),
		},
	});
	const { counts, spy } = observeContexts();
	try {
		const options = {
			directory: fixture.dir,
			fix: true,
			force: true,
			json: true,
		};
		if (command === "naming") {
			const result = await applyNamingFix({ ...options, case: "kebab-case" });
			expect(result.success).toBe(true);
			expect(result.renames).toEqual([
				{
					from: fixture.path("src/BadName.ts"),
					to: fixture.path("src/bad-name.ts"),
				},
			]);
			expect(await Bun.file(fixture.path("src/bad-name.ts")).exists()).toBe(
				true
			);
		} else {
			const run =
				command === "mock-cleanup" ? mockCleanupCommand : testRelocationCommand;
			const output = await fixture.captureOutput(async () => run(options));
			const result = JSON.parse(output.stdout);
			expect(result.success).toBe(true);
			if (command === "mock-cleanup") {
				expect(
					await Bun.file(fixture.path("tests/BadName.test.ts")).text()
				).not.toContain("obsolete");
			} else {
				expect(
					await Bun.file(fixture.path("src/__tests__/BadName.test.ts")).exists()
				).toBe(true);
			}
		}
		expect(counts.resolutions).toBe(1);
		expect(counts.projects).toEqual([fixture.path("tsconfig.json")]);
		expect(counts.graphs).toEqual(counts.projects);
	} finally {
		spy.mockRestore();
	}
});

function stableReport(value: unknown): unknown {
	return JSON.parse(
		JSON.stringify(value, (key, item: unknown) =>
			key === "generatedAt" ? "<timestamp>" : item
		)
	);
}

test("prepared consumer seams reuse reports without resolving or rebuilding", async () => {
	const fixture = await makeConsumerProject("consumer-prepared");
	const options = {
		directory: fixture.dir,
		case: "kebab-case" as const,
		dryRun: true,
	};
	const affectedOptions = { files: [fixture.path("src/BadName.ts")] };
	const expected = await Promise.all([
		buildOrganiseReport(options),
		buildMockCleanupReport(options),
		buildNamingReport(options),
		buildTestRelocationReport(options),
		affected(affectedOptions),
		findUnusedExports(fixture.dir),
		applyNamingFix(options),
	]);
	const request = resolveProjectGraphContext({ searchPath: fixture.dir });
	if (!request) {
		throw new Error("Expected a prepared project");
	}
	const project = request.loadProject(fixture.dir);
	const context = await request.buildGraphs();
	const spy = spyOn(
		contextModule,
		"resolveProjectGraphContext"
	).mockImplementation(() => {
		throw new Error("Prepared consumers must not resolve projects");
	});
	try {
		const actual = [
			buildOrganiseReportWithContext(options, context),
			buildMockCleanupReportWithContext(options, context),
			await buildNamingReportWithContext(options, context),
			buildTestRelocationReportWithContext(options, context),
			affectedWithContext(affectedOptions, context),
			await findUnusedExportsFromGraphs(fixture.dir, context.graphs),
			await applyNamingFixWithContext(options, { ...context, project }),
		];
		expect(stableReport(actual)).toEqual(stableReport(expected));
		expect(spy).not.toHaveBeenCalled();
	} finally {
		spy.mockRestore();
	}
});

test("missing projects retain command-specific errors and empty unused results", async () => {
	const fixture = await makeProject({
		name: "consumer-no-config",
		outsideRepo: true,
		files: { "source.ts": "export const value = 1;\n" },
	});
	for (const report of [
		buildOrganiseReport,
		buildMockCleanupReport,
		buildNamingReport,
		buildTestRelocationReport,
	]) {
		const failure = await report({ directory: fixture.dir }).catch(
			(error: unknown) => error
		);
		expect(failure).toMatchObject({
			message: `Could not find tsconfig.json for ${fixture.dir}`,
		});
	}
	const relativeFile = path.relative(process.cwd(), fixture.path("source.ts"));
	const failure = await affected({ files: [relativeFile] }).catch(
		(error: unknown) => error
	);
	expect(failure).toMatchObject({
		message: `Could not find tsconfig.json for ${relativeFile}`,
	});
	expect(
		await affected({ files: [], project: fixture.path("missing.json") })
	).toEqual([]);
	expect(await findUnusedExports(fixture.dir)).toEqual(
		await findUnusedExportsFromGraphs(fixture.dir, [])
	);
	expect(() =>
		affectedWithContext(
			{ files: [relativeFile] },
			{ graphs: [], workspaceRoot: null }
		)
	).toThrow("Could not build dependency graph");
});

test("[BDD:WSH-001,WSH-002] only explicit workspace reports expand selected-project scope", async () => {
	const fixture = await makeProject({
		name: "consumer-workspace-scope",
		outsideRepo: true,
		files: {
			"package.json": '{"name":"context-scope","private":true}',
			"pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
			"packages/a/package.json": '{"name":"@scope/a"}',
			"packages/a/tsconfig.json": JSON.stringify({ include: ["*.ts"] }),
			"packages/a/source.ts": "export const value = 1;\n",
			"packages/b/package.json": '{"name":"@scope/b"}',
			"packages/b/tsconfig.json": JSON.stringify({ include: ["*.ts"] }),
			"packages/b/source.ts":
				'import { value } from "../a/source"; export const consumer = value;\n',
		},
	});
	const { counts, spy } = observeContexts();
	try {
		const options = {
			directory: fixture.path("packages/a"),
			project: fixture.path("packages/a/tsconfig.json"),
		};
		const local = await buildOrganiseReport(options);
		const disabled = await buildOrganiseReport({
			...options,
			workspace: false,
		});
		expect(stableReport(disabled)).toEqual(stableReport(local));
		const workspace = await buildOrganiseReport({
			...options,
			workspace: true,
		});
		expect(workspace.coverage).toMatchObject({
			outcome: "success",
			scannedFiles: 2,
		});
		expect(workspace.summary.scannedFiles).toBe(1);
		await buildMockCleanupReport(options);
		expect(counts.graphs).toEqual(
			new Array(3).fill(fixture.path("packages/a/tsconfig.json"))
		);
		const expanded = await affected({
			files: [fixture.path("packages/a/source.ts")],
			project: options.project,
			workspace: true,
		});
		expect(expanded).toContain(
			path.relative(process.cwd(), fixture.path("packages/b/source.ts"))
		);
	} finally {
		spy.mockRestore();
	}
});
