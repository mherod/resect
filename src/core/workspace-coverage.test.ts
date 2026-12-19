import { expect, test } from "bun:test";
import { mkdir, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { createProjectFixtures } from "../commands/__test-helpers.ts";
import { buildDependencyGraph } from "./graph.ts";
import { resolveTsConfig } from "./project.ts";
import { prepareWorkspaceReport } from "./project-context.ts";
import { toProjectConfig } from "./tsconfig-discovery.ts";
import { discoverWorkspace } from "./workspace.ts";

const makeProject = createProjectFixtures();
const config = JSON.stringify({
	compilerOptions: { types: [], module: "preserve" },
	include: ["src/**/*.ts"],
});
const members = {
	"package.json": JSON.stringify({
		name: "test-workspace",
		private: true,
		workspaces: ["packages/*"],
	}),
	"packages/a/package.json": '{"name":"z-last"}',
	"packages/a/tsconfig.json": config,
	"packages/a/src/a.ts": "export const a=1;\n",
	"packages/b/package.json": '{"name":"a-first"}',
	"packages/b/tsconfig.json": config,
	"packages/b/src/b.ts": 'import {a} from "../../a/src/a"; export const b=a;\n',
};
async function fixture(files: Record<string, string>) {
	const f = await makeProject({
		name: "workspace-coverage",
		outsideRepo: true,
		files,
	});
	return realpath(f.dir);
}
test("[BDD:WSH-002,WSH-003,WSH-005,WSH-007] rootless membership, explicit anchors and overlapping sources reuse one setup per config", async () => {
	const directory = await fixture({
		...members,
		"packages/a/tsconfig.build.json": config,
	});
	let resolved = 0;
	let discovered = 0;
	const loaded: string[] = [];
	const built: string[] = [];
	const { coverage, graphs } = await prepareWorkspaceReport(
		{ directory },
		{
			resolveTsConfig(project, start) {
				resolved++;
				return resolveTsConfig(project, start);
			},
			async discoverWorkspace(dir, options) {
				discovered++;
				return discoverWorkspace(dir, options);
			},
			toProjectConfig(info) {
				loaded.push(info.path);
				return toProjectConfig(info);
			},
			async buildDependencyGraph(project, options) {
				built.push(project.tsconfigPath);
				return buildDependencyGraph(project, options);
			},
		}
	);
	expect(coverage).toMatchObject({
		reportRoot: directory,
		workspaceRoot: directory,
		outcome: "success",
		scannedFiles: 2,
	});
	expect(
		coverage.packages.map((p) => [p.name, p.scannedFiles, p.status])
	).toEqual([
		["z-last", 1, "scanned"],
		["a-first", 1, "scanned"],
	]);
	expect(coverage.configs.map((c) => c.path)).toEqual([...built].sort());
	expect(resolved).toBe(1);
	expect(discovered).toBe(1);
	expect(graphs).toHaveLength(3);
	expect(new Set(built).size).toBe(3);
	expect(loaded.sort()).toEqual([...built].sort());
	for (const project of [
		"packages/a",
		"packages/a/tsconfig.json",
		"packages/a/tsconfig.build.json",
	]) {
		const next = await prepareWorkspaceReport({
			directory,
			project: path.join(directory, project),
		});
		expect(next.coverage).toEqual(coverage);
	}
});

test("[BDD:WSH-003,WSH-009] retain failed manifests, configs, missing projects and graph failures beside usable packages", async () => {
	const directory = await fixture({
		...members,
		"packages/b/tsconfig.unusable.json": "{oops",
		"packages/d/package.json": "{}",
		"packages/e/package.json": "{broken",
		"packages/c/package.json": '{"name":"no-config"}',
	});
	const { coverage } = await prepareWorkspaceReport(
		{ directory },
		{
			async buildDependencyGraph(project, options) {
				if (project.rootDir.endsWith("/a")) {
					throw new Error("graph unavailable");
				}
				return buildDependencyGraph(project, options);
			},
		}
	);
	expect(coverage.outcome).toBe("partial");
	expect(coverage.scannedFiles).toBe(1);
	expect(coverage.packages.map((p) => p.status)).toEqual([
		"failed",
		"failed",
		"omitted",
		"failed",
		"failed",
	]);
	expect(coverage.packages.slice(3).map((p) => p.manifest)).toEqual(
		["d", "e"].map((name) =>
			path.join(directory, `packages/${name}/package.json`)
		)
	);
	expect(coverage.configs.map((c) => c.status)).toEqual([
		"failed",
		"scanned",
		"failed",
	]);
	expect(coverage.configs[0]?.reason).toContain("graph unavailable");
	for (const item of [...coverage.packages, ...coverage.configs]) {
		if (item.status !== "scanned") {
			expect(item.reason).toBeTruthy();
		}
	}
});

test("[BDD:WSH-004,WSH-010] reject bad anchors, mismatched roots and malformed workspace declarations", async () => {
	const directory = await fixture({
		...members,
		"packages/a/invalid.json": "{oops",
	});
	const outside = await fixture({
		"tsconfig.json": config,
		"src/x.ts": "export {};",
	});
	for (const project of [
		"missing",
		"missing.json",
		"packages/a/invalid.json",
		outside,
	]) {
		const { coverage } = await prepareWorkspaceReport({
			directory,
			project: path.resolve(directory, project),
		});
		expect(coverage.outcome).toBe("failure");
		expect(coverage.errors.join(" ")).toBeTruthy();
	}
	const mismatched = await prepareWorkspaceReport({
		directory: outside,
		project: directory,
	});
	expect(mismatched.coverage.outcome).toBe("failure");
	const invalidWorkspaces: Record<string, string>[] = [
		{ "package.json": '{"workspaces":"invalid"}' },
		{ "pnpm-workspace.yaml": 'packages: ["packages/*"' },
	];
	for (const files of invalidWorkspaces) {
		const invalid = await fixture({
			...files,
			"tsconfig.json": config,
			"src/value.ts": "export {};",
		});
		expect(
			(await prepareWorkspaceReport({ directory: invalid })).coverage.outcome
		).toBe("failure");
	}
});

test("[BDD:WSH-006,WSH-008,WSH-010] distinguish standalone, empty membership and no usable project", async () => {
	const directory = await fixture({
		"tsconfig.json": config,
		"src/example.ts": "export {};",
	});
	expect((await prepareWorkspaceReport({ directory })).coverage).toMatchObject({
		workspaceRoot: null,
		fallback: "no-workspace",
		outcome: "success",
		scannedFiles: 1,
	});
	await writeFile(path.join(directory, "package.json"), '{"workspaces":[]}');
	expect((await prepareWorkspaceReport({ directory })).coverage).toMatchObject({
		workspaceRoot: directory,
		fallback: "empty-workspace",
		outcome: "success",
	});
	const empty = await fixture({
		"package.json": '{"workspaces":["packages/*"]}',
		"packages/c/package.json": '{"name":"unconfigured"}',
	});
	expect(
		(await prepareWorkspaceReport({ directory: empty })).coverage.outcome
	).toBe("failure");
});

test("[BDD:WSH-007,WSH-009] warm discovery sees manifest repairs, configuration additions and removals immediately", async () => {
	const directory = await fixture({
		...members,
		"packages/b/package.json": "{broken",
	});
	await discoverWorkspace(directory);
	expect((await prepareWorkspaceReport({ directory })).coverage.outcome).toBe(
		"partial"
	);
	await writeFile(
		path.join(directory, "packages/b/package.json"),
		members["packages/b/package.json"]
	);
	expect((await prepareWorkspaceReport({ directory })).coverage.outcome).toBe(
		"success"
	);
	const added = path.join(directory, "packages/c");
	await mkdir(added);
	await writeFile(path.join(added, "package.json"), '{"name":"c"}');
	expect((await prepareWorkspaceReport({ directory })).coverage.outcome).toBe(
		"partial"
	);
	await writeFile(path.join(added, "tsconfig.json"), config);
	await writeFile(path.join(added, "tsconfig.extra.json"), "{bad");
	const next = await prepareWorkspaceReport({ directory });
	expect(next.coverage.configs).toHaveLength(4);
	expect(next.coverage.outcome).toBe("partial");
	await rename(added, path.join(directory, "prev-c"));
	expect((await prepareWorkspaceReport({ directory })).coverage.outcome).toBe(
		"success"
	);
});

test("[BDD:WSH-003,WSH-007] follow solution references once, report missing references and honor negative globs", async () => {
	const directory = await fixture({
		...members,
		"pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n  - "!packages/b"\n',
		"packages/a/tsconfig.json": JSON.stringify({
			files: [],
			references: [{ path: "../../shared" }, { path: "../../missing" }],
		}),
		"shared/tsconfig.json": config,
		"shared/src/other.ts": "export const other=1;",
	});
	const { coverage, projects } = await prepareWorkspaceReport({ directory });
	expect(coverage.outcome).toBe("partial");
	expect(coverage.packages.map((p) => p.name)).toEqual(["z-last"]);
	expect(projects.map((p) => p.tsconfigPath)).toEqual([
		path.join(directory, "shared/tsconfig.json"),
	]);
	expect(
		coverage.configs.find((c) => c.path.includes("/missing/"))?.reason
	).toBeTruthy();
});

test("[BDD:WSH-003,WSH-007] shared solution references reach each consumer without duplicate graph work", async () => {
	const delegate = JSON.stringify({
		files: [],
		references: [{ path: "../../shared" }],
	});
	const directory = await fixture({
		...members,
		"packages/a/tsconfig.json": delegate,
		"packages/b/tsconfig.json": delegate,
		"shared/tsconfig.json": JSON.stringify({
			files: [],
			references: [{ path: "../leaf" }],
		}),
		"leaf/tsconfig.json": config,
		"leaf/src/only.ts": "export {};",
	});
	const { coverage, graphs } = await prepareWorkspaceReport({ directory });
	expect(coverage.outcome).toBe("success");
	expect(coverage.packages.map((p) => p.scannedFiles)).toEqual([1, 1]);
	expect(coverage.configs.map((c) => [c.path, c.status])).toEqual([
		[path.join(directory, "leaf/tsconfig.json"), "scanned"],
	]);
	expect(graphs).toHaveLength(1);
});

test("[BDD:WSH-003,WSH-009] solution-only cycles cannot be masked by a valid sibling configuration", async () => {
	const directory = await fixture({
		...members,
		"packages/a/tsconfig.json": JSON.stringify({
			files: [],
			references: [{ path: "../../shared" }],
		}),
		"packages/a/tsconfig.build.json": config,
		"shared/tsconfig.json": JSON.stringify({
			files: [],
			references: [{ path: "../packages/a" }],
		}),
	});
	const { coverage } = await prepareWorkspaceReport({ directory });
	expect(coverage.outcome).toBe("partial");
	expect(coverage.configs.find((c) => c.status === "failed")?.reason).toContain(
		"ircular"
	);
});

test("[BDD:WSH-004] duplicate names cannot select an arbitrary sibling or a fallback", async () => {
	const directory = await fixture({
		...members,
		"packages/b/package.json": members["packages/a/package.json"],
	});
	const { coverage, graphs } = await prepareWorkspaceReport({ directory });
	expect(coverage.outcome).toBe("failure");
	expect(coverage.errors.join(" ")).toContain("z-last");
	expect(graphs).toHaveLength(0);
});

test("[BDD:WSH-003,WSH-004] directory names ending in .json are valid anchors and missing literal members remain visible", async () => {
	const directory = await fixture({
		"package.json": '{"workspaces":["pkg.json", "absent"]}',
		"pkg.json/package.json": '{"name":"only"}',
		"pkg.json/tsconfig.json": config,
		"pkg.json/src/only.ts": "export {};",
	});
	const { coverage } = await prepareWorkspaceReport({
		directory,
		project: path.join(directory, "pkg.json"),
	});
	expect(coverage.outcome).toBe("partial");
	expect(coverage.packages.map((p) => [p.status, p.scannedFiles])).toEqual([
		["failed", 0],
		["scanned", 1],
	]);
});

test("[BDD:WSH-009,WSH-010] one load failure preserves a usable second config, and skipped source reads stay visible", async () => {
	const directory = await fixture({
		...members,
		"packages/b/tsconfig.build.json": config,
	});
	const { coverage } = await prepareWorkspaceReport(
		{ directory },
		{
			toProjectConfig(info) {
				if (info.path.endsWith("build.json")) {
					throw new Error("Cannot load");
				}
				return toProjectConfig(info);
			},
			async buildDependencyGraph(project, options) {
				const graph = await buildDependencyGraph(project, options);
				if (!project.rootDir.endsWith("/a")) {
					return graph;
				}
				return {
					...graph,
					imports: new Map(),
					skippedFiles: [...graph.imports.keys()],
				};
			},
		}
	);
	expect(coverage.outcome).toBe("partial");
	expect(coverage.scannedFiles).toBe(1);
	expect(coverage.configs.map((c) => c.status)).toEqual([
		"failed",
		"failed",
		"scanned",
	]);
	expect(coverage.configs[0]?.reason).toContain("a.ts");
	expect(coverage.configs[1]?.reason).toContain("Cannot load");
});

test("[BDD:WSH-004] a source file under a valid project cannot silently select its enclosing config", async () => {
	const directory = await fixture(members);
	const { coverage, graphs } = await prepareWorkspaceReport({
		directory,
		project: path.join(directory, "packages/a/src/a.ts"),
	});
	expect(coverage.outcome).toBe("failure");
	expect(coverage.errors.join(" ")).toContain("a.ts");
	expect(graphs).toHaveLength(0);
});

test("[BDD:WSH-003,WSH-007] resolve a referenced directory with a .json suffix", async () => {
	const directory = await fixture({
		"tsconfig.json": JSON.stringify({
			files: [],
			references: [{ path: "./config.json" }],
		}),
		"config.json/tsconfig.json": config,
		"config.json/src/ok.ts": "export const ok=true;",
	});
	const { coverage, graphs } = await prepareWorkspaceReport({ directory });
	expect(coverage.outcome).toBe("success");
	expect(coverage.scannedFiles).toBe(1);
	expect(graphs.map((g) => g.tsconfigPath)).toEqual([
		path.join(directory, "config.json/tsconfig.json"),
	]);
});

test.each([
	{ patterns: ["packages/*", "!packages/b"] },
	{ patterns: ["packages/a"] },
])("[BDD:WSH-003,WSH-007,WSH-012] a base project cannot adopt an undeclared member matching %j", async ({
	patterns,
}) => {
	const directory = await fixture({
		...members,
		"package.json": JSON.stringify({
			name: "base",
			private: true,
			workspaces: patterns,
		}),
		"tsconfig.json": JSON.stringify({
			compilerOptions: { types: [] },
			include: ["**/*.ts"],
		}),
		"src/base.ts": "export const base=42;",
	});
	const result = await prepareWorkspaceReport({ directory });
	expect(result.coverage.outcome).toBe("success");
	expect(
		result.coverage.configs.map((entry) => path.relative(directory, entry.path))
	).toEqual(["packages/a/tsconfig.json", "tsconfig.json"]);
	expect(result.ownerOf(path.join(directory, "src/base.ts"))).toBe(directory);
	expect(
		result.ownerOf(path.join(directory, "packages/b/src/b.ts"))
	).toBeUndefined();
	expect(
		result.ownerOf(path.join(directory, "packages/b/src"))
	).toBeUndefined();
	expect(result.coverage.scannedFiles).toBe(2);
	expect(
		[...result.scannedSources]
			.map((file) => path.relative(directory, file))
			.sort()
	).toEqual(["packages/a/src/a.ts", "src/base.ts"]);
});
