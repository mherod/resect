import { expect, test } from "bun:test";
import { devNull } from "node:os";
import path from "node:path";
import { createProjectFixtures } from "../commands/__test-helpers.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import { loadProjectDirect } from "./project.ts";
import {
	runWithWorkspaceTypecheckGuard,
	type VerificationResult,
} from "./verify.ts";

const fixture = createProjectFixtures();
function projects(): ProjectConfig[] {
	return ["a", "b"].map((name) => ({
		rootDir: `/workspace/${name}`,
		tsconfigPath: `/workspace/${name}/tsconfig.json`,
		compilerOptions: {},
		include: [],
		exclude: [],
		pathAliases: new Map(),
		files: [],
	}));
}

test.each([
	"incomplete",
	"exception",
])("[BDD:WSH-020] strict workspace verification blocks writes on a baseline %s", async (kind) => {
	const inputs = projects();
	const receipts: string[] = [];
	let writes = 0;
	const calls: string[] = [];
	const failure = await runWithWorkspaceTypecheckGuard(
		inputs,
		async () => {
			writes++;
		},
		{
			requireCompleteBaseline: true,
			async check(project) {
				calls.push(project.tsconfigPath);
				if (project.rootDir.endsWith("/a")) {
					if (kind === "exception") {
						throw new Error("compiler unavailable");
					}
					return { incomplete: true, errors: ["missing type packages"] };
				}
				return { incomplete: false, errors: [] };
			},
			onCheck(project, phase, result) {
				receipts.push(
					`${phase} ${project.tsconfigPath} ${result.verificationIncomplete}`
				);
			},
		}
	).catch((error: unknown) => error);
	expect(writes).toBe(0);
	expect(calls.sort()).toEqual(inputs.map((p) => p.tsconfigPath));
	expect(String(failure)).toContain("/workspace/a/tsconfig.json");
	expect(String(failure)).toContain(
		kind === "exception" ? "compiler unavailable" : "missing type packages"
	);
	expect(receipts).toEqual([
		"baseline /workspace/a/tsconfig.json true",
		"baseline /workspace/b/tsconfig.json false",
	]);
});

test("[BDD:WSH-019,WSH-022,WSH-023] compare each closing check against its own baseline in config order", async () => {
	const inputs = projects();
	const prior = "src/value.ts(3,1): error TS2322: prior error";
	const checks = new Map<string, VerificationResult>();
	let wrote = false;
	const { delta } = await runWithWorkspaceTypecheckGuard(
		[...inputs, ...inputs],
		async () => {
			wrote = true;
		},
		{
			requireCompleteBaseline: true,
			async check(project) {
				const first = project.rootDir.endsWith("/a");
				if (wrote && first) {
					throw new Error("closing unavailable");
				}
				return { incomplete: false, errors: first || wrote ? [prior] : [] };
			},
			onCheck(project, phase, result) {
				checks.set(`${phase} ${project.tsconfigPath}`, result);
			},
		}
	);
	expect(wrote).toBe(true);
	expect(delta.success).toBe(false);
	expect(delta.verificationIncomplete).toBe(true);
	expect(delta.newErrors).toEqual([prior]);
	expect(checks.size).toBe(4);
	expect(
		checks.get("closing /workspace/a/tsconfig.json")?.verificationException
	).toContain("closing unavailable");
	expect(checks.get("closing /workspace/b/tsconfig.json")?.newErrors).toEqual([
		prior,
	]);
});

test("[BDD:WSH-019,WSH-020] strict no-emit checks do not write workspace incremental build metadata", async () => {
	const work = await fixture({
		name: "strict-verify",
		outsideRepo: true,
		files: {
			"tsconfig.json": JSON.stringify({
				compilerOptions: {
					incremental: true,
					tsBuildInfoFile: "./baseline.tsbuildinfo",
					types: [],
				},
				include: ["*.ts"],
			}),
			"example.ts": "export const value=1;",
		},
	});
	const config = loadProjectDirect(work.path("tsconfig.json"));
	const flags: string[][] = [];
	setRuntime({
		...bunRuntime,
		process: {
			async exec(args) {
				flags.push([...args]);
				return {
					exitCode: 0,
					stdout: "",
					stderr: "",
					outputTruncated: false,
					termination: { kind: "exit", exitCode: 0 },
				};
			},
		},
	});
	try {
		const result = await runWithWorkspaceTypecheckGuard(
			[config],
			async () => "applied",
			{ requireCompleteBaseline: true }
		);
		expect(result.delta.success).toBe(true);
		expect(flags).toHaveLength(2);
		for (const args of flags) {
			expect(args).toContain(path.join(work.dir, "tsconfig.json"));
			expect(args.indexOf("--tsBuildInfoFile")).toBeGreaterThan(0);
			expect(args[args.indexOf("--tsBuildInfoFile") + 1]).toBe(devNull);
		}
	} finally {
		setRuntime(bunRuntime);
	}
});

test("[BDD:WSH-020] standalone and composite compiler checks leave incremental metadata untouched", async () => {
	const work = await fixture({
		name: "no-build-info",
		outsideRepo: true,
		files: {
			"tsconfig.json": JSON.stringify({
				compilerOptions: {
					composite: true,
					skipLibCheck: true,
					tsBuildInfoFile: "./existing.tsbuildinfo",
					types: [],
				},
				include: ["*.ts"],
			}),
			"existing.tsbuildinfo": "caller metadata",
			"example.ts": "export const ready=1;",
		},
	});
	const config = loadProjectDirect(work.path("tsconfig.json"));
	const guarded = await runWithWorkspaceTypecheckGuard(
		[config],
		async () => true,
		{ requireCompleteBaseline: true }
	);
	expect(guarded.delta.success).toBe(true);
	expect(await Bun.file(work.path("existing.tsbuildinfo")).text()).toBe(
		"caller metadata"
	);
});
