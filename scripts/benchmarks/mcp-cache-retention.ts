import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { arch, cpus, platform, release, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { mapConcurrent } from "../../src/core/concurrency.ts";
import { LARGE_PROJECT_SOURCE_FILES } from "../../src/core/project-scale.ts";
import { discoverProject } from "../../src/core/tsconfig-discovery.ts";
import { MEMORY_LIMIT_BYTES, outputHash, startMcp } from "./process.ts";
import { gitOutput, toolText } from "./vscode.ts";

const REPOSITORY = path.resolve(import.meta.dir, "../..");
const CORPUS_SEED = 260;
const SOURCE_COUNTS = [
	900, 975, 1075, 1125, 875, 750, 800, 825, 925, 1000, 1025, 1100, 1150, 1200,
	1250,
] as const;
const TOOLS = ["audit", "unused", "similar"] as const;
const ROUNDS = 3;
const WARM_PROJECTS = 5;
const DEFAULT_RUNS = 3;
const MODULES_PER_SECTION = 50;
const EXPORTED_SECTION_STEP = 13;
const MANIFEST_NAME = "receipts.json";
const USAGE =
	"Usage: bun scripts/benchmarks/mcp-cache-retention.ts --output <new directory> [--capture-baseline | --baseline <receipt directory>] [--server-repo <Resect checkout>] [--runs <count>]";

const callSchema = z.object({
	workload: z.enum(["retention", "warm"]),
	trial: z.number().int().positive(),
	round: z.number().int().positive(),
	project: z.string(),
	tool: z.enum(TOOLS),
	elapsedMs: z.number().positive(),
	hash: z.string(),
});

const comparableMetadata = z.object({
	bun: z.string(),
	platform: z.string(),
	osRelease: z.string(),
	arch: z.string(),
	cpu: z.string().nullable(),
	memoryBytes: z.number(),
	runs: z.number(),
	rounds: z.number(),
	seed: z.number(),
	sourceCounts: z.array(z.number()),
	warmProjects: z.number(),
	harnessHash: z.string(),
});

const baselineSchema = z.object({
	metadata: comparableMetadata.extend({
		revision: z.string(),
		sourceHash: z.string(),
	}),
	calls: z.array(callSchema),
	failures: z.array(z.string()),
});

type CallReceipt = z.infer<typeof callSchema>;
type Workload = CallReceipt["workload"];
type Baseline = z.infer<typeof baselineSchema>;
type McpSession = ReturnType<typeof startMcp>;
type MemoryReceipt = Awaited<ReturnType<McpSession["close"]>>;

interface Project {
	name: string;
	directory: string;
	project: string;
	expectedCount: number;
}

function createProject(
	root: string,
	index: number,
	expectedCount: number
): Project {
	const name = `cache-project-${String(index + 1).padStart(2, "0")}`;
	const directory = path.join(root, name);
	return {
		name,
		directory,
		project: path.join(directory, "tsconfig.json"),
		expectedCount,
	};
}

function modulePath(index: number): string {
	return `section-${Math.floor(index / MODULES_PER_SECTION)}/record-${index}`;
}

function recordDependencies(index: number, seed: number): number[] {
	const candidates = [
		index - 1,
		index - 7 - (seed % 11),
		Math.floor(index / 3),
	];
	return [
		...new Set(candidates.filter((value) => value >= 0 && value < index)),
	];
}

function recordSource(index: number, seed: number): string {
	const dependencies = recordDependencies(index, seed);
	const imports = dependencies.map(
		(dep) =>
			`import { score${dep}, threshold${dep}, type Record${dep} } from "../${modulePath(dep)}";`
	);
	const calculations = dependencies.map(
		(dep) =>
			`  const earlier${dep}: Record${dep} = { name, values };\n  score += score${dep}(earlier${dep}) % threshold${dep};`
	);
	const shape = (seed + index) % 4;
	const reduction = [
		"  for (const value of values) score += Math.max(0, value);",
		"  score += values.reduce((total, value) => total - Math.min(value, 0), 0);",
		"  const highest = Math.max(...values);\n  if (Number.isFinite(highest)) score += highest;",
		"  for (const value of values) {\n    if (value % 2 === 0) score ^= value;\n  }",
	][shape];
	return [
		...imports,
		`export interface Record${index} { name: string; values: readonly number[]; }`,
		`export const threshold${index} = ${2 + ((seed * 13 + index) % 127)};`,
		`export const group${index} = "${seed}-${shape}";`,
		`export function score${index}({ name, values }: Record${index}): number {`,
		"  let score = name.length;",
		...calculations,
		reduction,
		`  return score + threshold${index};`,
		"}",
		`export function label${index}(record: Record${index}): string {`,
		`  const suffix = score${index}(record) < threshold${index} ? "low" : "high";`,
		`  return [group${index}, record.name.trim(), suffix].join(":");`,
		"}",
		"",
	].join("\n");
}

async function writeProject(project: Project, seed: number): Promise<void> {
	const source = path.join(project.directory, "src");
	const records = Array.from(
		{ length: project.expectedCount - 1 },
		(_, index) => index
	);
	const sections = Math.ceil(records.length / MODULES_PER_SECTION);
	await mapConcurrent(
		Array.from({ length: sections }, (_, index) => `section-${index}`),
		async (section) => mkdir(path.join(source, section), { recursive: true })
	);
	await mapConcurrent(
		records.map((index) => ({ index })),
		async ({ index }) =>
			Bun.write(
				path.join(source, `${modulePath(index)}.ts`),
				recordSource(index, seed)
			),
		{ concurrency: 16 }
	);
	const entry = records
		.filter((index) => index % EXPORTED_SECTION_STEP === 0)
		.map(
			(index) =>
				`export { label${index}, type Record${index} } from "./${modulePath(index)}";`
		)
		.join("\n");
	await Promise.all([
		Bun.write(path.join(source, "index.ts"), `${entry}\n`),
		Bun.write(
			path.join(project.directory, "package.json"),
			JSON.stringify({
				name: project.name,
				private: true,
				exports: "./src/index.ts",
			})
		),
		Bun.write(
			project.project,
			JSON.stringify({
				compilerOptions: {
					target: "ES2022",
					module: "ESNext",
					moduleResolution: "Bundler",
					strict: true,
				},
				include: ["src/**/*.ts"],
			})
		),
	]);
	const { size } = discoverProject(project.directory).fileOwnership;
	if (size !== project.expectedCount || size >= LARGE_PROJECT_SOURCE_FILES) {
		throw new Error(
			`${project.name} discovered ${size} files, expected ${project.expectedCount} below ${LARGE_PROJECT_SOURCE_FILES}`
		);
	}
}

function callKey({
	workload,
	trial,
	round,
	project,
	tool,
}: CallReceipt): string {
	return `${workload}/${trial}/${round}/${project}/${tool}`;
}

function summarize(input: number[]) {
	const values = [...input].sort((a, b) => a - b);
	const quantile = (percentile: number): number | null => {
		if (values.length === 0) {
			return null;
		}
		const position = percentile * (values.length - 1);
		const low = values[Math.floor(position)] ?? 0;
		const high = values[Math.ceil(position)] ?? low;
		return low + (high - low) * (position % 1);
	};
	return {
		samples: values.length,
		min: quantile(0),
		median: quantile(0.5),
		p95: quantile(0.95),
		max: quantile(1),
	};
}

function warmthDistributions(calls: CallReceipt[], baseline?: Baseline) {
	const oldCalls = new Map(
		baseline?.calls.map((call) => [callKey(call), call])
	);
	return TOOLS.map((tool) => {
		const cold = calls.filter(
			(call) =>
				call.workload === "warm" && call.tool === tool && call.round === 1
		);
		const warm = calls.filter(
			(call) =>
				call.workload === "warm" && call.tool === tool && call.round !== 1
		);
		const times = (rows: CallReceipt[]) =>
			rows.map(({ elapsedMs }) => elapsedMs);
		const baselineTimes = (rows: CallReceipt[]) =>
			rows.flatMap((call) => {
				const old = oldCalls.get(callKey(call));
				return old ? [old.elapsedMs] : [];
			});
		const ratios = warm.flatMap((call) => {
			const old = oldCalls.get(callKey(call));
			return old ? [call.elapsedMs / old.elapsedMs] : [];
		});
		return {
			tool,
			coldMs: summarize(times(cold)),
			warmMs: summarize(times(warm)),
			...(baseline && {
				baselineColdMs: summarize(baselineTimes(cold)),
				baselineWarmMs: summarize(baselineTimes(warm)),
				pairedWarmLatencyRatio: summarize(ratios),
			}),
		};
	});
}

async function hashServerSources(serverRepo: string): Promise<string> {
	const sources = await gitOutput(serverRepo, [
		"ls-files",
		"--cached",
		"--others",
		"--exclude-standard",
		"-z",
		"--",
		"bin",
		"src",
		"package.json",
		"pnpm-lock.yaml",
	]);
	const hash = createHash("sha256");
	for (const relative of sources.split("\0").filter(Boolean).sort()) {
		const file = Bun.file(path.join(serverRepo, relative));
		hash.update(`${relative}\0`);
		if (await file.exists()) {
			hash.update(await file.bytes());
		}
		hash.update("\0");
	}
	return hash.digest("hex");
}

async function startMcpFrom(serverRepo: string): Promise<typeof startMcp> {
	if (serverRepo === (await realpath(REPOSITORY))) {
		return startMcp;
	}
	// The preload must observe the worker registry belonging to this server's checkout.
	const helper = pathToFileURL(
		path.join(serverRepo, "scripts/benchmarks/process.ts")
	);
	const candidate = (await import(helper.href)).startMcp as unknown;
	return z
		.custom<typeof startMcp>((value) => typeof value === "function")
		.parse(candidate);
}

async function runSession(options: {
	start: typeof startMcp;
	serverRepo: string;
	root: string;
	stderr: string;
	projects: Project[];
	workload: Workload;
	trial: number;
	record(call: CallReceipt): void;
	finish(memory: MemoryReceipt): void;
}): Promise<void> {
	const session = options.start(
		[process.execPath, path.join(options.serverRepo, "bin/resect-mcp.js")],
		options.root,
		options.stderr
	);
	try {
		await session.request("initialize", {
			protocolVersion: "2024-11-05",
			capabilities: {},
			clientInfo: { name: "resect-cache-retention-benchmark", version: "1" },
		});
		session.notify("notifications/initialized");
		for (let round = 1; round <= ROUNDS; round++) {
			for (const project of options.projects) {
				for (const tool of TOOLS) {
					const start = performance.now();
					const result = await session.request("tools/call", {
						name: tool,
						arguments: {
							directory: project.directory,
							project: project.project,
						},
					});
					const elapsedMs = performance.now() - start;
					const hash = outputHash(toolText(result), options.root);
					options.record({
						workload: options.workload,
						trial: options.trial,
						round,
						project: project.name,
						tool,
						elapsedMs,
						hash,
					});
				}
			}
			console.log(
				`${options.workload} session ${options.trial} finished round ${round}`
			);
		}
	} finally {
		options.finish(await session.close());
	}
}

async function run(): Promise<void> {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			output: { type: "string" },
			baseline: { type: "string" },
			"capture-baseline": { type: "boolean" },
			"server-repo": { type: "string" },
			runs: { type: "string", default: String(DEFAULT_RUNS) },
			help: { type: "boolean" },
		},
	});
	if (values.help) {
		console.log(USAGE);
		return;
	}
	if (!values.output) {
		throw new Error(USAGE);
	}
	if (values["capture-baseline"] && values.baseline) {
		throw new Error("Use --capture-baseline and --baseline in separate runs");
	}
	const runs = Number(values.runs);
	if (!Number.isInteger(runs) || runs < 1) {
		throw new Error("--runs must be a positive integer");
	}
	const output = path.resolve(values.output);
	const serverRepo = await realpath(values["server-repo"] ?? REPOSITORY);
	const baseline = values.baseline
		? baselineSchema.parse(
				await Bun.file(path.join(values.baseline, MANIFEST_NAME)).json()
			)
		: undefined;
	const [revision, sourceHash, harnessHash, start] = await Promise.all([
		gitOutput(serverRepo, ["rev-parse", "HEAD"]),
		hashServerSources(serverRepo),
		Bun.file(import.meta.path)
			.bytes()
			.then((source) => createHash("sha256").update(source).digest("hex")),
		startMcpFrom(serverRepo),
	]);
	const metadata = {
		revision,
		sourceHash,
		harnessHash,
		runs,
		rounds: ROUNDS,
		seed: CORPUS_SEED,
		sourceCounts: [...SOURCE_COUNTS],
		warmProjects: WARM_PROJECTS,
		bun: Bun.version,
		platform: platform(),
		osRelease: release(),
		arch: arch(),
		cpu: cpus()[0]?.model ?? null,
		memoryBytes: totalmem(),
		memoryLimitBytes: MEMORY_LIMIT_BYTES,
		isolationSourceFiles: LARGE_PROJECT_SOURCE_FILES,
		captureBaseline: values["capture-baseline"] ?? false,
		cacheConditions:
			"Fresh stdio server per session, round 1 cold and rounds 2–3 warm. Operating-system file caches are uncontrolled.",
	};
	const expectedCalls =
		runs * ROUNDS * TOOLS.length * (SOURCE_COUNTS.length + WARM_PROJECTS);
	if (
		baseline &&
		(baseline.failures.length > 0 ||
			baseline.calls.length !== expectedCalls ||
			JSON.stringify(comparableMetadata.parse(metadata)) !==
				JSON.stringify(comparableMetadata.parse(baseline.metadata)))
	) {
		throw new Error(
			"Baseline must have complete calls from the identical corpus, benchmark and runtime environment"
		);
	}
	const baselineCalls = new Map(
		baseline?.calls.map((call) => [callKey(call), call])
	);
	if (baseline && baselineCalls.size !== expectedCalls) {
		throw new Error("Baseline has duplicate call keys");
	}
	await mkdir(output); // Preserve all prior receipts.
	const scratch = await mkdtemp(path.join(tmpdir(), "resect-cache-corpus-"));
	const calls: CallReceipt[] = [];
	const sessions: Array<MemoryReceipt & { workload: Workload; trial: number }> =
		[];
	const failures: string[] = [];
	const memoryLimitViolations: string[] = [];
	const repeatHashes = new Map<string, string>();
	const save = async () =>
		Bun.write(
			path.join(output, MANIFEST_NAME),
			JSON.stringify(
				{
					metadata,
					baseline: baseline && {
						revision: baseline.metadata.revision,
						sourceHash: baseline.metadata.sourceHash,
					},
					calls,
					sessions,
					warmth: warmthDistributions(calls, baseline),
					memoryLimitViolations,
					failures,
				},
				null,
				2
			)
		);
	const record = (call: CallReceipt) => {
		calls.push(call);
		const key = `${call.project}/${call.tool}`;
		const prior = repeatHashes.get(key);
		if (prior && prior !== call.hash) {
			failures.push(`${callKey(call)} repeated report changed`);
		}
		repeatHashes.set(key, call.hash);
		if (baseline && baselineCalls.get(callKey(call))?.hash !== call.hash) {
			failures.push(`${callKey(call)} baseline report changed or is missing`);
		}
	};
	try {
		const root = await realpath(scratch);
		const projects = SOURCE_COUNTS.map((count, index) =>
			createProject(root, index, count)
		);
		await mapConcurrent(
			projects,
			async (project) => {
				const seed = CORPUS_SEED + project.expectedCount;
				await writeProject(project, seed);
			},
			{ concurrency: 2 }
		);
		for (const workload of ["retention", "warm"] as const) {
			for (let trial = 1; trial <= runs; trial++) {
				const name = `${workload}-${trial}`;
				await runSession({
					start,
					serverRepo,
					root,
					workload,
					trial,
					record,
					stderr: path.join(output, `${name}.stderr`),
					projects:
						workload === "retention"
							? projects
							: projects.slice(0, WARM_PROJECTS),
					finish(memory) {
						sessions.push({ workload, trial, ...memory });
						if (
							memory.exitCode !== 0 ||
							memory.peakRssBytes === null ||
							memory.workerCount !== 0
						) {
							failures.push(
								`${name} must close cleanly with native RSS evidence and without disposable workers: ${JSON.stringify(memory)}`
							);
						}
						if ((memory.peakRssBytes ?? 0) >= MEMORY_LIMIT_BYTES) {
							const reason = `${name} must stay below ${MEMORY_LIMIT_BYTES} bytes native peak RSS (measured ${memory.peakRssBytes})`;
							memoryLimitViolations.push(reason);
							if (!values["capture-baseline"]) {
								failures.push(reason);
							}
						}
						console.log(JSON.stringify({ session: name, ...memory }));
					},
				});
				await save();
			}
		}
		if ((await hashServerSources(serverRepo)) !== sourceHash) {
			failures.push(
				"The measured server source files changed during the benchmark"
			);
		}
	} catch (error) {
		failures.push(error instanceof Error ? error.message : String(error));
	} finally {
		await rm(scratch, { recursive: true, force: true });
		await save();
	}
	if (failures.length > 0) {
		throw new Error(failures.join("\n"));
	}
}

if (import.meta.main) {
	await run();
}
