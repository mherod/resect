import { expect, test } from "bun:test";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
	CLI,
	makeFixture,
	makeProject,
	parseMcpTextPayload,
} from "../commands/__test-helpers.ts";
import { analysisReportToJson } from "../commands/analyze.ts";
import { findReportToJson } from "../commands/find.ts";
import { loadProject } from "../core/project.ts";
import { setLargeProjectSourceFiles } from "../core/project-scale.ts";
import {
	analyze,
	analyzeImpact,
	buildTestRelocationReport,
	discoverProjectReport,
	executeWorkspaceAlias,
	findInProject,
	previewExtractComponent,
	runExtractCommon,
} from "../index.ts";
import {
	type ReadOnlyWorkerJob,
	runIsolatedReadOnlyTool,
	setIsolatedReadOnlyTools,
	shouldIsolateReadOnlyTool,
} from "./isolated-read-only.ts";
import { runProcessJob } from "./read-only-worker.ts";
import { registerAnalysisTools } from "./register-analysis.ts";
import { registerHygieneTools } from "./register-hygiene.ts";
import { registerMutationTools } from "./register-mutation.ts";

type Handler = (input: Record<string, unknown>) => Promise<CallToolResult>;
const registrations = new Map<
	string,
	{ schema: z.ZodObject; handler: Handler }
>();
const recorder = {
	registerTool(
		name: string,
		config: { inputSchema: z.ZodRawShape },
		handler: Handler
	) {
		registrations.set(name, { schema: z.object(config.inputSchema), handler });
	},
} as unknown as McpServer;
registerAnalysisTools(recorder);
registerHygieneTools(recorder);
registerMutationTools(recorder);

async function invoke(
	name: string,
	input: Record<string, unknown>
): Promise<CallToolResult> {
	const registration = registrations.get(name);
	if (!registration) {
		throw new Error(`Missing registration: ${name}`);
	}
	return registration.handler(registration.schema.parse(input));
}

async function cli(directory: string, args: readonly string[]) {
	const proc = Bun.spawn([...CLI, ...args], {
		cwd: directory,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exitCode };
}

const compilerOptions = {
	module: "ESNext",
	moduleResolution: "Bundler",
	target: "ESNext",
	strict: true,
	noEmit: true,
	types: [],
};
const duplicate =
	"export function calculate(value: number) {\n const next = value + 2;\n const square = next * next;\n return square;\n}\n";

test("[BDD:EXPT-003] re-export provenance agrees across CLI, registered MCP and library reports", async () => {
	const barrel =
		'export { value as Alias } from "./origin";\nexport * as Namespace from "./origin";\nexport const local = 2;\n';
	const root = await makeFixture(
		"export-provenance-surfaces",
		{
			"package.json": JSON.stringify({
				name: "provenance-fixture",
				exports: "./public.ts",
			}),
			"tsconfig.json": JSON.stringify({ compilerOptions, include: ["*.ts"] }),
			"origin.ts": "export const value = 1;\n",
			"public.ts": barrel,
			"private.ts": barrel,
		},
		{ outsideRepo: true }
	);
	const project = path.join(root, "tsconfig.json");
	const config = loadProject(project);
	for (const name of ["public.ts", "private.ts"]) {
		const file = path.join(root, name);
		const result = await analyze(file, config);
		const expected = analysisReportToJson(result, config.rootDir);
		const command = await cli(root, ["analyze", file, "-p", project, "--json"]);
		expect(command.exitCode, command.stderr).toBe(0);
		expect(JSON.parse(command.stdout)).toEqual(expected);
		expect(
			parseMcpTextPayload<unknown>(await invoke("analyze", { file, project }))
		).toEqual(expected);
		const classified =
			name === "public.ts" ? result.publicApiExports : result.unusedExports;
		expect(
			classified.map(({ name: exportName, from }) => ({
				name: exportName,
				from,
			}))
		).toEqual([
			{ name: "Alias", from: "./origin" },
			{ name: "Namespace", from: "./origin" },
			{ name: "local", from: undefined },
		]);
		expect(Object.hasOwn(result.exports[2] ?? {}, "from")).toBe(false);
	}
	const result = await findInProject({ query: "Alias", project });
	const expected = findReportToJson("Alias", result);
	const command = await cli(root, ["find", "Alias", "-p", project, "--json"]);
	expect(command.exitCode, command.stderr).toBe(0);
	expect(JSON.parse(command.stdout)).toEqual(expected);
	expect(
		parseMcpTextPayload<unknown>(
			await invoke("find", { query: "Alias", project })
		)
	).toEqual(expected);
	expect(result.exports).toHaveLength(2);
	expect(
		result.exports.every(({ export: entry }) => entry.from === "./origin")
	).toBe(true);
});

async function workspace() {
	const config = JSON.stringify({
		compilerOptions: {
			...compilerOptions,
			paths: { "@local/*": ["./src/*"] },
		},
		include: ["src/**/*.ts"],
	});
	return makeFixture(
		"capability-workspace",
		{
			"package.json": JSON.stringify({
				private: true,
				workspaces: ["packages/*"],
			}),
			"tsconfig.json": JSON.stringify({ compilerOptions, files: [] }),
			".resect/config.json": JSON.stringify({
				prefer: "relative",
			}),
			"packages/core/package.json": JSON.stringify({ name: "@fixture/core" }),
			"packages/core/tsconfig.json": config,
			"packages/core/src/value.ts": duplicate,
			"packages/core/src/local.ts":
				'import { calculate } from "@local/value"; export const local = calculate(2);\n',
			"packages/app/package.json": JSON.stringify({ name: "@fixture/app" }),
			"packages/app/tsconfig.json": config,
			"packages/app/src/value.ts": duplicate,
			"packages/app/src/local.ts":
				'import { calculate } from "@local/value"; export const local = calculate(3);\n',
			"packages/app/src/consumer.ts":
				'import { calculate } from "../../core/src/value"; export const consumed = calculate(4);\n',
		},
		{ outsideRepo: true }
	);
}

test("workspace queries and filters agree across CLI, registered MCP and library", async () => {
	const root = await workspace();
	const project = path.join(root, "packages/core/tsconfig.json");
	const file = path.join(root, "packages/core/src/value.ts");
	const target = path.join(root, "packages/core/src/renamed.ts");
	const onlyRelatedTo = path.join(root, "packages/app");
	const cases = [
		{
			name: "find",
			input: { query: "calculate", project, workspace: true, onlyRelatedTo },
			args: [
				"find",
				"calculate",
				"-p",
				project,
				"--workspace",
				"--only-related-to",
				onlyRelatedTo,
				"--json",
			],
			library: async () =>
				findReportToJson(
					"calculate",
					await findInProject({
						query: "calculate",
						project,
						workspace: true,
						onlyRelatedTo,
					})
				),
		},
		{
			name: "analyze",
			input: { file, project, workspace: true, onlyRelatedTo },
			args: [
				"analyze",
				file,
				"-p",
				project,
				"--workspace",
				"--only-related-to",
				onlyRelatedTo,
				"--json",
			],
			library: async () => {
				const config = loadProject(project, file);
				return analysisReportToJson(
					await analyze(file, config, { workspace: true, onlyRelatedTo }),
					config.rootDir
				);
			},
		},
		{
			name: "analyze-impact",
			input: { source: file, target, project, workspace: true },
			args: [
				"analyze-impact",
				file,
				target,
				"-p",
				project,
				"--workspace",
				"--json",
			],
			library: async () =>
				analyzeImpact({ source: file, target, project, workspace: true }),
		},
		{
			name: "discover",
			input: { directory: root, workspace: true, onlyRelatedTo },
			args: [
				"discover",
				root,
				"--workspace",
				"--only-related-to",
				onlyRelatedTo,
				"--json",
			],
			library: async () =>
				discoverProjectReport({
					directory: root,
					workspace: true,
					onlyRelatedTo,
				}),
		},
	] as const;
	for (const item of cases) {
		const mcp = await invoke(item.name, item.input);
		expect(mcp.isError).not.toBeTrue();
		const command = await cli(root, item.args);
		expect(command.exitCode, command.stderr).toBe(0);
		expect(parseMcpTextPayload<unknown>(mcp)).toEqual(
			JSON.parse(command.stdout)
		);
		expect(parseMcpTextPayload<unknown>(mcp)).toEqual(await item.library());
	}
	const found = parseMcpTextPayload<{ exports: Array<{ file: string }> }>(
		await invoke("find", cases[0].input)
	);
	// A matching sibling declaration proves workspace traversal, not only schema acceptance.
	expect(found.exports.map((entry) => entry.file)).toEqual([
		"../app/src/value.ts",
	]);
	const analyzed = parseMcpTextPayload<{
		referencedBy: Array<{ file: string }>;
		unusedExports: unknown[];
		noExternalUsage: boolean;
	}>(await invoke("analyze", cases[1].input));
	expect(analyzed.referencedBy.map((entry) => entry.file)).toEqual([
		"../app/src/consumer.ts",
	]);
	expect(analyzed.unusedExports).toEqual([]);
	const filtered = parseMcpTextPayload<typeof analyzed>(
		await invoke("analyze", {
			...cases[1].input,
			onlyRelatedTo: "does-not-match",
		})
	);
	expect(filtered.referencedBy).toEqual([]);
	expect(filtered.unusedExports).toEqual([]);
	expect(filtered.noExternalUsage).toBeFalse();
	const impact = parseMcpTextPayload<{ impactedFiles: string[] }>(
		await invoke("analyze-impact", cases[2].input)
	);
	expect(impact.impactedFiles).toContain("../app/src/consumer.ts");
	const discovery = parseMcpTextPayload<{
		packages: Array<{
			totalFiles: number;
			fileOwnership: Record<string, string>;
		}>;
		resectConfig: { defaults: { prefer: string } };
	}>(await invoke("discover", cases[3].input));
	expect(discovery.packages.map((entry) => entry.totalFiles).sort()).toEqual([
		0, 3,
	]);
	expect(discovery.resectConfig.defaults.prefer).toBe("relative");
	expect(
		discovery.packages.flatMap((entry) => Object.keys(entry.fileOwnership))
	).toHaveLength(3);
}, 20_000);

test("find accepts a named config on all surfaces and preserves invalid-input errors", async () => {
	const root = await makeFixture(
		"capability-config",
		{
			"tsconfig.tools.json": JSON.stringify({
				compilerOptions,
				include: ["tools/*.ts"],
			}),
			"tools/widget.ts": "export const Widget = 1;",
			"src/widget.ts": "export const Widget = 2;",
		},
		{ outsideRepo: true }
	);
	const project = path.join(root, "tsconfig.tools.json");
	const response = await invoke("find", { query: "Widget", project });
	const command = await cli(root, ["find", "Widget", "-p", project, "--json"]);
	expect(command.exitCode).toBe(0);
	expect(parseMcpTextPayload<unknown>(response)).toEqual(
		JSON.parse(command.stdout)
	);
	expect(parseMcpTextPayload<{ files: string[] }>(response).files).toEqual([
		"tools/widget.ts",
	]);
	expect(
		(
			await invoke("find", {
				query: "Widget",
				project: path.join(root, "missing.json"),
			})
		).isError
	).toBeTrue();
	expect(
		(await invoke("discover", { directory: root, workspace: true })).isError
	).toBeTrue();
});

test("similar workspace, filtering and strict mode have the CLI's observable behavior", async () => {
	const root = await workspace();
	const project = path.join(root, "packages/core/tsconfig.json");
	const input = {
		directory: root,
		project,
		workspace: true,
		strict: true,
		threshold: 1,
		minLines: 1,
		maxGroups: 0,
		onlyRelatedTo: "**/value.ts",
	};
	const response = await invoke("similar", input);
	const payload = parseMcpTextPayload<{
		totalGroups: number;
		groups: Array<{ members: Array<{ file: string }> }>;
	}>(response);
	expect(response.isError).toBeTrue();
	expect(
		payload.groups[0]?.members.map((member) => member.file).sort()
	).toEqual(["packages/app/src/value.ts", "packages/core/src/value.ts"]);
	const command = await cli(root, [
		"similar",
		root,
		"-p",
		project,
		"--workspace",
		"--strict",
		"--threshold=1",
		"--min-lines=1",
		"--max-groups=0",
		"--only-related-to=**/value.ts",
		"--json",
	]);
	expect(command.exitCode).toBe(1);
	expect(payload.totalGroups).toBe(JSON.parse(command.stdout).totalGroups);
	const empty = await invoke("similar", {
		...input,
		onlyRelatedTo: "does-not-match",
	});
	expect(empty.isError).not.toBeTrue();
	expect(parseMcpTextPayload<{ totalGroups: number }>(empty).totalGroups).toBe(
		0
	);
});

test("similar directive and wrapper exclusions reach the discovery engine", async () => {
	const fixture = await makeProject({
		name: "capability-exclusions",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"server-a.ts": duplicate.replace("{\n", '{\n "use server";\n'),
			"server-b.ts": duplicate.replace("{\n", '{\n "use server";\n'),
			"wrapper-a.ts":
				"declare function target(value:number):number; export function wrapper(value:number) { return target(value); }",
			"wrapper-b.ts":
				"declare function target(value:number):number; export function wrapper(value:number) { return target(value); }",
		},
	});
	for (const [option, filter] of [
		["skipDirectives", "**/server-*.ts"],
		["skipWrappers", "**/wrapper-*.ts"],
	] as const) {
		const input = {
			directory: fixture.dir,
			minLines: 1,
			threshold: 1,
			onlyRelatedTo: filter,
		};
		expect(
			parseMcpTextPayload<{ totalGroups: number }>(
				await invoke("similar", input)
			).totalGroups
		).toBeGreaterThan(0);
		expect(
			parseMcpTextPayload<{ totalGroups: number }>(
				await invoke("similar", { ...input, [option]: true })
			).totalGroups
		).toBe(0);
	}
});

test("extract-common applies the same related-path scope to its preview", async () => {
	const fixture = await makeProject({
		name: "capability-extract",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"selected/a.ts": duplicate,
			"selected/b.ts": duplicate,
			"excluded/c.ts":
				"export function combine(items: string[]) { return items.map(String).join('-'); }",
			"excluded/d.ts":
				"export function combine(items: string[]) { return items.map(String).join('-'); }",
		},
	});
	const options = {
		directory: fixture.dir,
		onlyRelatedTo: path.join(fixture.dir, "selected"),
		threshold: 1,
		minLines: 1,
		dryRun: true,
	};
	const response = parseMcpTextPayload<{
		totalGroups: number;
		groups: Array<{ functions: Array<{ file: string }> }>;
	}>(await invoke("extract-common", options));
	const library = await runExtractCommon(options);
	expect(response.totalGroups).toBe(1);
	expect(
		response.groups.flatMap((group) => group.functions.map((fn) => fn.file))
	).toEqual(
		library.groups.flatMap((group) =>
			group.functions.map((fn) => path.relative(fixture.dir, fn.file))
		)
	);
	expect(
		response.groups.flatMap((group) => group.functions.map((fn) => fn.file))
	).toEqual(["selected/a.ts", "selected/b.ts"]);
	expect(await Bun.file(fixture.path("selected/b.ts")).text()).toBe(duplicate);
});

test("component extraction honors an explicit named project in preview and apply", async () => {
	const source =
		"export function App({label}:{label:string}) { return <section>{label}</section>; }\n";
	const root = await makeFixture(
		"capability-component",
		{
			"tsconfig.components.json": JSON.stringify({
				compilerOptions: { ...compilerOptions, jsx: "preserve" },
				include: ["*.tsx", "*.d.ts"],
			}),
			"jsx.d.ts":
				"declare namespace JSX { interface IntrinsicElements { section: {children?: unknown} } }",
			"App.tsx": source,
		},
		{ outsideRepo: true }
	);
	const options = {
		file: path.join(root, "App.tsx"),
		selector: "section",
		newFile: path.join(root, "Section.tsx"),
		project: path.join(root, "tsconfig.components.json"),
	};
	const preview = parseMcpTextPayload<{
		classificationError: string | null;
		generatedModule: string | null;
	}>(await invoke("extract-component", options));
	expect(preview.classificationError).toBeNull();
	expect(preview.generatedModule).toBe(
		previewExtractComponent(options).generatedModule
	);
	expect(await Bun.file(options.newFile).exists()).toBeFalse();
	const applied = parseMcpTextPayload<{ result: { success: boolean } }>(
		await invoke("extract-component", { ...options, dryRun: false })
	);
	expect(applied.result.success, JSON.stringify(applied)).toBeTrue();
	expect(preview.generatedModule).toBe(await Bun.file(options.newFile).text());
	expect(await Bun.file(options.file).text()).toContain("<Section");
}, 20_000);

test("workspace alias preview and apply share the library plan and reject mixed modes", async () => {
	const root = await workspace();
	const input = { target: root, workspace: true, prefer: "relative" as const };
	const preview = parseMcpTextPayload<{
		dryRun: boolean;
		importsUpdated: number;
		changes: unknown[];
		success: boolean;
	}>(await invoke("alias", input));
	const library = await executeWorkspaceAlias({ ...input, dryRun: true });
	expect(preview.dryRun).toBeTrue();
	expect(preview.importsUpdated).toBe(2);
	expect(library.result.importsUpdated).toBe(preview.importsUpdated);
	expect(
		await Bun.file(path.join(root, "packages/core/src/local.ts")).text()
	).toContain("@local/value");
	const mixed = await invoke("alias", {
		...input,
		renameSpecifiers: ["old=new"],
	});
	expect(mixed.isError).toBeTrue();
	const applied = parseMcpTextPayload<typeof preview>(
		await invoke("alias", { ...input, dryRun: false, verify: true })
	);
	expect(applied.success, JSON.stringify(applied)).toBeTrue();
	for (const name of ["core", "app"]) {
		expect(
			await Bun.file(path.join(root, `packages/${name}/src/local.ts`)).text()
		).toContain('from "./value"');
	}
}, 20_000);

test("explicit report-only hygiene modes never apply fixes, even with dryRun false", async () => {
	const fixture = await makeProject({
		name: "capability-hygiene",
		outsideRepo: true,
		tsconfig: "bundler",
		files: {
			"src/value.ts": "export const value = 1;\n",
			"src/BadName.ts": "export const bad = 2;\n",
			"tests/value.test.ts": 'import {value} from "../src/value"; value;\n',
			"src/__mocks__/missing.ts": "export const mock = 3;\n",
		},
	});
	const original = await Bun.file(fixture.path("src/value.ts")).text();
	for (const name of ["tidy", "test-relocation", "mock-cleanup"]) {
		const input = {
			directory: fixture.dir,
			fix: false,
			dryRun: false,
			experimental: true,
			workspace: false,
			out: name === "tidy" ? fixture.path("report.json") : undefined,
		};
		const response = await invoke(name, input);
		expect(response.isError).not.toBeTrue();
		const result = parseMcpTextPayload<{
			dryRun: boolean;
			report: Record<string, unknown>;
		}>(response);
		expect(result.dryRun).toBeTrue();
		const args = [
			name,
			fixture.dir,
			"--json",
			...(name === "tidy" ? ["--experimental"] : []),
		];
		const command = await fixture.run(args, { cwd: process.cwd() });
		expect(command.exitCode, command.stderr).toBe(0);
		const { generatedAt: _mcpTime, ...mcpReport } = result.report;
		const { generatedAt: _cliTime, ...cliReport } = JSON.parse(command.stdout);
		expect(mcpReport).toEqual(cliReport);
		if (name === "tidy") {
			expect(await Bun.file(fixture.path("report.json")).json()).toEqual(
				result.report
			);
		}
	}
	expect(await Bun.file(fixture.path("src/value.ts")).text()).toBe(original);
	expect(
		await Bun.file(fixture.path("tests/value.test.ts")).exists()
	).toBeTrue();
	expect(
		await Bun.file(fixture.path("src/__mocks__/missing.ts")).exists()
	).toBeTrue();
	const naming = parseMcpTextPayload<{
		dryRun: boolean;
		renames: Array<{ from: string; to: string }>;
	}>(
		await invoke("naming", {
			directory: fixture.dir,
			case: "kebab-case",
			fix: true,
		})
	);
	expect(naming.dryRun).toBeTrue();
	expect(naming.renames).toContainEqual({
		from: fixture.path("src/BadName.ts"),
		to: fixture.path("src/bad-name.ts"),
	});
	expect(await Bun.file(fixture.path("src/BadName.ts")).exists()).toBeTrue();
}, 20_000);

test("test relocation includes sibling tests only when workspace scope is enabled", async () => {
	const root = await workspace();
	await Bun.write(
		path.join(root, "packages/app/src/consumer.test.ts"),
		'import {calculate} from "../../core/src/value"; calculate(1);\n'
	);
	const project = path.join(root, "packages/core/tsconfig.json");
	const options = { directory: root, project, workspace: true, fix: false };
	const report = await buildTestRelocationReport(options);
	expect(report.findings).toContainEqual(
		expect.objectContaining({
			testFile: "packages/app/src/consumer.test.ts",
			suggestedLocation: "packages/core/src/__tests__/value.test.ts",
		})
	);
	expect(
		(await buildTestRelocationReport({ ...options, workspace: false })).findings
	).toEqual([]);
	const mcp = parseMcpTextPayload<{ report: typeof report }>(
		await invoke("test-relocation", options)
	);
	const stableReport = { ...report, generatedAt: expect.any(String) };
	expect(mcp.report).toEqual(stableReport);
	const command = await cli(process.cwd(), [
		"test-relocation",
		root,
		"-p",
		project,
		"--workspace",
		"--json",
	]);
	expect(command.exitCode, command.stderr).toBe(0);
	expect(JSON.parse(command.stdout)).toEqual(stableReport);
});

test("workspace options survive worker sizing and process serialization", async () => {
	const root = await workspace();
	const project = path.join(root, "packages/core/tsconfig.json");
	const jobs: ReadOnlyWorkerJob[] = [
		{
			kind: "find",
			args: [
				"calculate",
				project,
				"export",
				{ workspace: true, onlyRelatedTo: "**/app/**" },
			],
		},
		{
			kind: "analyze",
			args: [
				path.join(root, "packages/core/src/value.ts"),
				{ project, workspace: true, onlyRelatedTo: "**/app/**" },
			],
		},
		{
			kind: "similar",
			args: [
				root,
				{
					project,
					workspace: true,
					strict: true,
					minLines: 1,
					threshold: 1,
					onlyRelatedTo: "**/value.ts",
					skipDirectives: true,
					skipWrappers: true,
				},
			],
		},
	];
	try {
		setLargeProjectSourceFiles(3);
		for (const job of jobs) {
			setIsolatedReadOnlyTools(true);
			expect(await shouldIsolateReadOnlyTool(job)).toBeTrue();
			setIsolatedReadOnlyTools(false);
			const direct = await runProcessJob(job);
			expect(await runIsolatedReadOnlyTool(job)).toEqual(direct);
		}
	} finally {
		setIsolatedReadOnlyTools(false);
		setLargeProjectSourceFiles(undefined);
	}
}, 20_000);
