import { expect, test } from "bun:test";
import { realpath, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
	applyWorkspaceMockCleanup,
	buildMockCleanupReport,
	type MockCleanupApplyResult,
	type MockCleanupReport,
} from "../index.ts";
import { mockCleanupTool } from "../mcp-tools/hygiene.ts";
import {
	createProjectFixtures,
	parseMcpTextPayload,
	runCli,
	runGitCommand,
} from "./__test-helpers.ts";

const fixture = createProjectFixtures();
const config = JSON.stringify({
	compilerOptions: {
		types: [],
		strict: true,
		module: "preserve",
		moduleResolution: "bundler",
		skipLibCheck: true,
	},
	include: ["src/**/*.ts"],
});
const prelude =
	"declare const vi: {mock(name:string,factory:()=>object):void};\n";
const source = `${prelude}vi.mock("../../b/src/mod",()=>({ value:1, /* keep */ default:2, stale:3 }));\n`;
const members = {
	"package.json": '{"name":"root","workspaces":["packages/*"]}',
	"packages/a/package.json": '{"name":"a"}',
	"packages/a/tsconfig.json": config,
	"packages/a/src/mock.test.ts": source,
	"packages/b/package.json": '{"name":"b"}',
	"packages/b/tsconfig.json": config,
	"packages/b/src/mod.ts":
		'export default function original(){}; export * from "./other";\n',
	"packages/b/src/other.ts": "export const { value }={ value:4 };\n",
	"packages/b/src/also.test.ts": `${prelude}vi.mock("./mod",()=>({ value:1, otherStale:2 }));\n`,
};
const location = "packages/a/src/mock.test.ts";
async function setup(extra: Record<string, string> = {}, git = false) {
	const directory = await realpath(
		(
			await fixture({
				name: "workspace-mocks",
				outsideRepo: true,
				files: { ...members, ...extra },
				git,
			})
		).dir
	);
	const file = path.join(directory, location);
	const options = { workspace: true as const, directory: path.dirname(file) };
	return { directory, file, options };
}
function stable({ generatedAt: _, ...report }: MockCleanupReport) {
	return report;
}
test("[BDD:WSH-002,WSH-007,WSH-013,WSH-015] resolve sibling barrels and defaults, collapse overlaps, preserve same-line calls and distinguish skipped factories", async () => {
	const other = `${source.trimEnd()}vi.mock("../../b/src/mod",()=>({ value:1, obsolete:2 }));\nvi.mock("../../b/src/mod",()=>({ ...extra }));\n`;
	const { directory, options, file } = await setup({
		"packages/a/tsconfig.build.json": config,
		[location]: other,
	});
	const report = await buildMockCleanupReport(options);
	expect(report.directory).toBe(options.directory);
	expect(report.coverage).toMatchObject({
		outcome: "success",
		workspaceRoot: directory,
		scannedFiles: 4,
	});
	expect(report.orphans.map((o) => o.orphanKey)).toEqual(["stale", "obsolete"]);
	expect(report.unknown).toEqual([]);
	expect(report.skipped.map((s) => s.reason)).toEqual(["spread"]);
	expect(report.summary).toMatchObject({
		totalMocks: 3,
		totalSkipped: 1,
		totalOrphans: 2,
	});
	expect(stable(await buildMockCleanupReport(options))).toEqual(stable(report));
	const cli = await runCli(
		[
			"mock-cleanup",
			path.relative(directory, options.directory),
			"--workspace",
			"--json",
			"--fix",
			"--dry-run",
		],
		{ cwd: directory }
	);
	expect(cli.exitCode).toBe(0);
	expect(stable(JSON.parse(cli.stdout))).toEqual(stable(report));
	for (const input of [{}, { fix: false, dryRun: false }]) {
		const result = await mockCleanupTool(options.directory, {
			...input,
			workspace: true,
		});
		expect(result.isError).toBeFalsy();
		const preview = parseMcpTextPayload<MockCleanupApplyResult>(result);
		expect(preview.dryRun).toBe(true);
		expect(stable(preview.report)).toEqual(stable(report));
	}
	expect(await Bun.file(file).text()).toBe(other);
	expect(
		await Bun.file(path.join(directory, ".resect/history.json")).exists()
	).toBe(false);
});

test("[BDD:WSH-009,WSH-011,WSH-014,WSH-016] missing, malformed, transitive and unscanned targets never imply empty export sets", async () => {
	const code =
		source +
		["missing", "bad", "broken", "js"]
			.map((name) => `vi.mock("../../b/src/${name}",()=>({ doubtful:1 }));\n`)
			.join("");
	const { directory, file, options } = await setup(
		{
			[location]: code,
			"packages/b/src/bad.ts": "export const = ;",
			"packages/b/src/broken.ts": 'export * from "./missing"',
			"packages/b/src/js.js": "exports.ok=1;",
		},
		true
	);
	const report = await buildMockCleanupReport(options);
	expect(report.orphans.map((o) => o.orphanKey)).toEqual(["stale"]);
	expect(report.unknown?.map((u) => u.specifier.split("/").at(-1))).toEqual([
		"missing",
		"bad",
		"broken",
		"js",
	]);
	expect(report.unknown?.every((u) => u.reason)).toBe(true);
	const failed = await applyWorkspaceMockCleanup(report, {
		...options,
		fix: true,
		force: true,
	});
	expect(failed.success).toBe(false);
	expect(failed.errors.join(" ")).toContain("target");
	await writeFile(path.join(directory, "packages/b/tsconfig.json"), "{broken");
	const partial = await mockCleanupTool(options.directory, {
		workspace: true,
		dryRun: false,
		force: true,
	});
	expect(partial.isError).toBe(true);
	const result = parseMcpTextPayload<MockCleanupApplyResult>(partial);
	expect(result.report.coverage?.outcome).toBe("partial");
	expect(result.report.orphans).toEqual([]);
	expect(result.success).toBe(false);
	const cli = await runCli([
		"mock-cleanup",
		options.directory,
		"--workspace",
		"--json",
	]);
	expect(cli.exitCode).toBe(1);
	expect(JSON.parse(cli.stdout).coverage.outcome).toBe("partial");
	expect(await Bun.file(file).text()).toBe(code);
});

test("[BDD:WSH-007,WSH-014] conflicting resolutions cannot prove a mock orphan", async () => {
	const conf = (name: string) =>
		JSON.stringify({
			compilerOptions: {
				types: [],
				module: "preserve",
				paths: { alias: [`../b/src/${name}`] },
			},
			include: ["src/**/*.ts"],
		});
	const { options } = await setup({
		"packages/a/tsconfig.json": conf("mod"),
		"packages/a/tsconfig.extra.json": conf("other"),
		[location]: `${prelude}vi.mock("alias",()=>({ stale:2 }));`,
	});
	const report = await buildMockCleanupReport(options);
	expect(report.unknown).toHaveLength(1);
	expect(report.orphans).toHaveLength(0);
});

test("[BDD:WSH-015,WSH-016,WSH-017,WSH-018] stale, forged, disabled, dirty and unverified plans preserve files, history and the index", async () => {
	const { file, options, directory } = await setup({}, true);
	const report = await buildMockCleanupReport(options);
	const apply = { ...options, fix: true };
	expect(report.orphans).toHaveLength(1);
	for (const input of [
		{ ...options },
		{ ...apply, dryRun: true },
		{ ...apply, fix: false },
	]) {
		expect((await applyWorkspaceMockCleanup(report, input)).dryRun).toBe(true);
	}
	const refused = await applyWorkspaceMockCleanup(report, {
		...apply,
		force: true,
		verify: false,
	});
	expect(refused.success).toBe(false);
	const cli = await runCli([
		"mock-cleanup",
		options.directory,
		"--workspace",
		"--json",
		"--fix",
		"--force",
		"--no-verify",
	]);
	expect(cli.exitCode).toBe(1);
	expect(JSON.parse(cli.stdout).success).toBe(false);
	const forged = structuredClone(report);
	const first = forged.orphans[0];
	if (!first) {
		throw new Error("Missing orphan");
	}
	first.mockFile = path.join(directory, "packages/b/src/also.test.ts");
	expect((await applyWorkspaceMockCleanup(forged, apply)).success).toBe(false);
	await writeFile(file, source.replace("stale:3", "stale:4"));
	await runGitCommand(directory, ["add", location]);
	const index = await runGitCommand(directory, ["diff", "--cached"]);
	expect(
		(await applyWorkspaceMockCleanup(report, apply)).errors.join(" ")
	).toContain("Stale");
	const dirty = await mockCleanupTool(options.directory, {
		workspace: true,
		dryRun: false,
		force: true,
	});
	expect(dirty.isError).toBe(true);
	expect(
		parseMcpTextPayload<MockCleanupApplyResult>(dirty).errors.join(" ")
	).toContain("clean");
	expect(await runGitCommand(directory, ["diff", "--cached"])).toBe(index);
	expect(await Bun.file(file).text()).toBe(
		source.replace("stale:3", "stale:4")
	);
	expect(
		await Bun.file(path.join(directory, ".resect/history.json")).exists()
	).toBe(false);
});

test.each([
	"cli",
	"mcp",
	"library",
])("[BDD:WSH-019] %s applies only proven keys in scope and tolerates existing errors", async (surface) => {
	const { directory, options, file } = await setup(
		{ "packages/a/src/unrelated.ts": "const problem: string=2;\n" },
		true
	);
	const sibling = path.join(directory, "packages/b/src/also.test.ts");
	const getResult = async (): Promise<MockCleanupApplyResult> => {
		if (surface === "cli") {
			const response = await runCli([
				"mock-cleanup",
				options.directory,
				"--fix",
				"--json",
				"--workspace",
			]);
			expect(response.exitCode).toBe(0);
			return JSON.parse(response.stdout);
		}
		if (surface === "mcp") {
			const response = await mockCleanupTool(options.directory, {
				workspace: true,
				dryRun: false,
			});
			expect(response.isError).toBeFalsy();
			return parseMcpTextPayload<MockCleanupApplyResult>(response);
		}
		const report = await buildMockCleanupReport(options);
		return applyWorkspaceMockCleanup(JSON.parse(JSON.stringify(report)), {
			...options,
			fix: true,
		});
	};
	const result = await getResult();
	expect(result.success).toBe(true);
	expect(result.modifiedFiles).toEqual([file]);
	expect(result.checks?.filter((c) => c.phase === "closing")).toHaveLength(2);
	expect(result.checks?.some((c) => c.errorsBefore.length > 0)).toBe(true);
	expect(
		result.checks?.every(
			(c) => !(c.verificationIncomplete || c.newErrors.length)
		)
	).toBe(true);
	expect(await Bun.file(file).text()).toContain("/* keep */ default:2");
	expect(await Bun.file(file).text()).not.toContain("stale");
	expect(await Bun.file(sibling).text()).toBe(
		members["packages/b/src/also.test.ts"]
	);
	expect(await runGitCommand(directory, ["diff", "--name-only"])).toBe(
		`${location}\n`
	);
	expect(
		await runGitCommand(directory, ["diff", "--cached", "--name-only"])
	).toBe("");
});

test("[BDD:WSH-019,WSH-022] cross-package cleanup restores both files on a real TypeScript regression", async () => {
	const required = source.replace("()=>object", "()=>{stale:number}");
	const { file, directory } = await setup({ [location]: required }, true);
	const result = await mockCleanupTool(directory, {
		workspace: true,
		dryRun: false,
	});
	expect(result.isError).toBe(true);
	const payload = parseMcpTextPayload<MockCleanupApplyResult>(result);
	expect(payload.success).toBe(false);
	expect(payload.rolledBack).toBe(true);
	expect(payload.errors.join(" ")).toContain("packages/a/tsconfig.json");
	expect(payload.unrestoredFiles).toEqual([]);
	expect(await Bun.file(file).text()).toBe(required);
	expect(await runGitCommand(directory, ["status", "--porcelain"])).toBe("");
});

test("[BDD:WSH-020] an incomplete real sibling baseline discloses the configuration and leaves every file untouched", async () => {
	const { directory, file, options } = await setup(
		{
			"packages/b/tsconfig.json": JSON.stringify({
				compilerOptions: {
					types: ["unavailable-fixture-ambient-types"],
					module: "preserve",
					skipLibCheck: true,
				},
				include: ["src/**/*.ts"],
			}),
		},
		true
	);
	const report = await buildMockCleanupReport(options);
	expect(report.coverage?.outcome).toBe("success");
	expect(report.orphans).toHaveLength(1);
	const result = await applyWorkspaceMockCleanup(report, {
		...options,
		fix: true,
	});
	expect(result.success).toBe(false);
	expect(result.modifiedFiles).toEqual([]);
	expect(result.rolledBack).toBe(false);
	expect(result.errors.join(" ")).toContain("packages/b/tsconfig.json");
	expect(
		result.checks
			?.filter((item) => item.verificationIncomplete)
			.map((item) => item.phase)
	).toEqual(["baseline"]);
	expect(await Bun.file(file).text()).toBe(source);
	expect(await runGitCommand(directory, ["status", "--porcelain"])).toBe("");
});

test("[BDD:WSH-018,WSH-019] a whole-workspace repair can empty a factory without touching unrelated comments", async () => {
	const code = `${prelude}vi.mock("../../b/src/mod",()=>({ stale:1 /* keep, comma */, obsolete:2, }));\n`;
	const { directory, file } = await setup({ [location]: code }, true);
	const input = { directory, workspace: true, fix: true };
	const report = await buildMockCleanupReport(input);
	const result = await applyWorkspaceMockCleanup(report, input);
	expect(result.errors).toEqual([]);
	expect(result.modifiedFiles).toEqual([
		file,
		path.join(directory, "packages/b/src/also.test.ts"),
	]);
	const applied = await Bun.file(file).text();
	expect(applied).toContain("/* keep, comma */");
	expect(applied).toContain("vi.mock(");
	expect(applied).not.toContain("stale:");
	expect(applied).not.toContain("obsolete:");
	expect(result.report.summary.filesTouched).toBe(2);
});

test("[BDD:WSH-013,WSH-014,WSH-016] mixed CommonJS and ESM targets do not prove absent keys, including through barrels", async () => {
	const mocks = ["legacy", "mixed", "dynamic", "barrel"]
		.map((name) => `vi.mock("../../b/src/${name}",()=>({ runtime:1 }));\n`)
		.join("");
	const { file, options } = await setup(
		{
			[location]: source + mocks,
			"packages/b/src/legacy.ts":
				"export const stable=1; module.exports.runtime=2;",
			"packages/b/src/mixed.ts": "export default 1; exports.runtime=2;",
			"packages/b/src/dynamic.ts":
				'export const stable=1; Object.defineProperty(module["exports"],"runtime",{value:2});',
			"packages/b/src/barrel.ts": 'export * from "./mixed";',
		},
		true
	);
	const report = await buildMockCleanupReport(options);
	expect(report.orphans.map((item) => item.orphanKey)).toEqual(["stale"]);
	expect(report.unknown).toHaveLength(4);
	const outcome = await applyWorkspaceMockCleanup(report, {
		...options,
		fix: true,
	});
	expect(outcome.success).toBe(false);
	expect(outcome.errors.join(" ")).toContain("target");
	expect(await Bun.file(file).text()).toBe(source + mocks);
});

test("[BDD:WSH-002,WSH-007,WSH-018] linked mock files do not widen the requested directory", async () => {
	const { directory, options } = await setup();
	await symlink(
		path.join(directory, "packages/b/src/also.test.ts"),
		path.join(options.directory, "link.test.ts")
	);
	const report = await buildMockCleanupReport(options);
	expect(report.summary.totalMocks).toBe(1);
	expect(report.coverage?.outcome).toBe("partial");
	expect(report.orphans.map((item) => item.orphanKey)).toEqual(["stale"]);
});

test("[BDD:WSH-007,WSH-013,WSH-014,WSH-018] unchanged mocks see sibling additions, replacements and removals on the next invocation", async () => {
	const code = `${prelude}vi.mock("../../b/src/new",()=>({ live:1, unused:2 }));\n`;
	const { directory, options, file } = await setup({ [location]: code });
	const target = path.join(directory, "packages/b/src/new.ts");
	const report = async () => buildMockCleanupReport(options);
	const first = await report();
	expect(first.unknown).toHaveLength(1);
	expect(first.orphans).toEqual([]);
	await writeFile(target, "export const live = 1;");
	const next = await report();
	expect(next.unknown).toEqual([]);
	expect(next.orphans.map((item) => item.orphanKey)).toEqual(["unused"]);
	await writeFile(target, "export const unused = 2;");
	const changed = await report();
	expect(changed.orphans.map((item) => item.orphanKey)).toEqual(["live"]);
	expect(changed.workspaceSnapshot).not.toBe(next.workspaceSnapshot);
	const stale = await applyWorkspaceMockCleanup(next, {
		...options,
		fix: true,
	});
	expect(stale.errors.join(" ")).toContain("Stale");
	await rename(target, path.join(directory, "outside.ts"));
	const removed = await report();
	expect(removed.unknown).toHaveLength(1);
	expect(removed.orphans).toEqual([]);
	expect(await Bun.file(file).text()).toBe(code);
});
