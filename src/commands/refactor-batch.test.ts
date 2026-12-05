import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { mkdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { cleanup, makeFixture, runCli } from "./__test-helpers.ts";
import {
	executeRefactorBatch,
	recoverRefactorBatchCommand,
	refactorBatchStatus,
	startRefactorBatch,
} from "./refactor-batch.ts";
import type { RefactorBatchManifest } from "./refactor-batch-input.ts";

const JSX =
	"declare namespace JSX { interface IntrinsicElements { [tag: string]: unknown } }";
const APP =
	"export function App() { return <section><button>Save</button></section>; }\n";
const config = (extra = {}) =>
	JSON.stringify({
		compilerOptions: {
			jsx: "preserve",
			module: "esnext",
			moduleResolution: "bundler",
			types: [],
			strict: true,
			...extra,
		},
		include: ["**/*.ts", "**/*.tsx"],
	});

test("ordered batch previews a generated source, then applies its exact proposed writes", async () => {
	const root = await makeFixture(
		"ordered-component-batch",
		{
			"tsconfig.json": config(),
			"jsx.d.ts": JSX,
			"App.tsx": APP,
		},
		{ outsideRepo: true }
	);
	try {
		const manifest: RefactorBatchManifest = {
			root,
			steps: [
				{
					kind: "extract-component",
					file: "App.tsx",
					selector: "section",
					newFile: "Panel.tsx",
				},
				{
					kind: "extract-component",
					file: "Panel.tsx",
					selector: "button",
					newFile: "Action.tsx",
				},
			],
		};
		const preview = await executeRefactorBatch(manifest);
		expect(preview.error).toBeUndefined();
		expect(preview.success).toBe(true);
		expect(preview.writes).toHaveLength(3);
		expect(await Bun.file(path.join(root, "App.tsx")).text()).toBe(APP);
		expect(await Bun.file(path.join(root, "Panel.tsx")).exists()).toBe(false);

		const applied = await executeRefactorBatch(manifest, false);
		expect(applied.error).toBeUndefined();
		expect(applied.typecheck?.newErrors).toEqual([]);
		expect(applied.success).toBe(true);
		expect(applied.writes).toEqual(preview.writes);
		for (const write of preview.writes) {
			expect(await Bun.file(write.file).text()).toBe(write.content ?? "");
		}
		expect(applied.checkpoint).toBeUndefined();
	} finally {
		await cleanup(root);
	}
}, 20_000);

test("a closing typecheck failure restores every batch write", async () => {
	const source =
		'import { Widget } from "./Widget";\nexport const App = () => <section><Widget /></section>;\n';
	const root = await makeFixture(
		"batch-rollback",
		{
			"tsconfig.json": config({ noUnusedLocals: true }),
			"jsx.d.ts": JSX,
			"App.tsx": source,
			"Widget.tsx": "export const Widget = () => <span />;",
		},
		{ outsideRepo: true }
	);
	try {
		const manifest: RefactorBatchManifest = {
			root,
			steps: [
				{
					kind: "extract-component",
					file: "App.tsx",
					selector: "section",
					newFile: "Panel.tsx",
				},
				{
					kind: "extract-component",
					file: "Panel.tsx",
					selector: "Widget",
					newFile: "Part.tsx",
				},
			],
		};
		const report = await executeRefactorBatch(manifest, false);
		expect(report.success).toBe(false);
		expect(report.typecheck?.newErrors.join("\n")).toContain("never read");
		expect(report.recovery?.pending).toEqual([]);
		expect(report.recovery?.restored).toHaveLength(3);
		expect(report.verifiedImprovements).toBe(0);
		expect(await Bun.file(path.join(root, "App.tsx")).text()).toBe(source);
		expect(await Bun.file(path.join(root, "Panel.tsx")).exists()).toBe(false);
		expect(await Bun.file(path.join(root, "Part.tsx")).exists()).toBe(false);
	} finally {
		await cleanup(root);
	}
}, 20_000);

test("background jobs report measured improvement only after the final verification", async () => {
	const source =
		'import { status } from "./legacy";\nexport const result = status();\n';
	const root = await makeFixture(
		"batch-job",
		{
			"tsconfig.json": config(),
			"source.ts": source,
			"round-trip.ts": source,
			"legacy.ts": 'export function status(): string { return "ready"; }',
			"adapter.ts": 'export function status(): string { return "ready"; }',
			"view.stories.ts": 'export { status } from "./legacy";',
		},
		{ outsideRepo: true }
	);
	try {
		const manifest: RefactorBatchManifest = {
			root,
			steps: [
				{
					kind: "substitute-import",
					file: "source.ts",
					fromModule: "./legacy",
					fromName: "status",
					toModule: "./adapter",
					toName: "status",
					boundary: {
						owner: "adapter",
						rule: "source uses the public adapter",
						measure: { kind: "dependency", from: "source.ts", to: "legacy.ts" },
					},
				},
				{
					kind: "substitute-import",
					file: "round-trip.ts",
					fromModule: "./legacy",
					fromName: "status",
					toModule: "./adapter",
					toName: "status",
				},
				{
					kind: "substitute-import",
					file: "round-trip.ts",
					fromModule: "./adapter",
					fromName: "status",
					toModule: "./legacy",
					toName: "status",
					boundary: {
						owner: "legacy",
						rule: "round-trip never depends on the adapter in the completed batch",
						measure: {
							kind: "dependency",
							from: "round-trip.ts",
							to: "adapter.ts",
						},
					},
				},
			],
		};
		const preview = await executeRefactorBatch(manifest);
		expect(preview.verifiedImprovements).toBe(0);
		expect(preview.steps[0]?.boundary).toMatchObject({
			baseline: 1,
			before: 1,
			after: 0,
			final: 0,
		});
		expect(preview.steps[2]?.boundary).toMatchObject({
			baseline: 0,
			before: 1,
			after: 0,
			final: 0,
		});
		expect(preview.steps[0]?.substitution?.affectedTestsAndStories).toEqual([
			path.join(await realpath(root), "view.stories.ts"),
		]);
		const job = startRefactorBatch(manifest);
		expect(job.state).toBe("running");
		expect(path.basename(job.checkpointPath ?? "")).toBe(
			`resect-refactor-${job.id}.json`
		);
		let status = refactorBatchStatus(job.id);
		for (
			let attempt = 0;
			status?.state === "running" && attempt < 500;
			attempt++
		) {
			await setTimeout(40);
			status = refactorBatchStatus(job.id);
		}
		expect(status?.report?.error).toBeUndefined();
		expect(status?.state).toBe("completed");
		expect(status?.report?.verifiedImprovements).toBe(1);
		expect(await Bun.file(path.join(root, "source.ts")).text()).toContain(
			'"./adapter"'
		);
	} finally {
		await cleanup(root);
	}
}, 30_000);

test("a concurrent edit during final verification survives and recovery can resume", async () => {
	const root = await makeFixture(
		"batch-resume",
		{
			"tsconfig.json": config(),
			"jsx.d.ts": JSX,
			"App.tsx": APP,
		},
		{ outsideRepo: true }
	);
	try {
		const app = path.join(root, "App.tsx");
		const manifest: RefactorBatchManifest = {
			root,
			steps: [
				{
					kind: "extract-component",
					file: app,
					selector: "section",
					newFile: "Panel.tsx",
				},
			],
		};
		const changed = `${APP}// edited by another process\n`;
		const report = await executeRefactorBatch(manifest, false, (progress) => {
			if (progress.detail === "Checking final TypeScript diagnostics") {
				writeFileSync(app, changed);
			}
		});
		expect(report.success).toBe(false);
		expect(report.error).toContain("final contents changed");
		expect(report.recovery?.pending).toHaveLength(1);
		expect(await Bun.file(app).text()).toBe(changed);
		expect(await Bun.file(path.join(root, "Panel.tsx")).exists()).toBe(false);
		const checkpoint = report.checkpoint?.path;
		const planned = report.writes.find(
			({ file }) => path.basename(file) === "App.tsx"
		)?.content;
		if (!(checkpoint && planned)) {
			throw new Error(
				"The incomplete rollback did not retain its checkpoint and planned write."
			);
		}
		// Simulate the operator reconciling the later edit before retrying.
		await Bun.write(app, planned);
		expect(
			(await recoverRefactorBatchCommand(root, checkpoint)).pending
		).toEqual([]);
		expect(await Bun.file(app).text()).toBe(APP);
		expect(await Bun.file(checkpoint).exists()).toBe(false);
	} finally {
		await cleanup(root);
	}
}, 20_000);

test("CLI batches run each affected workspace build once in provider order", async () => {
	const root = await makeFixture(
		"batch-builds",
		{
			"package.json": '{"private":true}',
			"pnpm-workspace.yaml": "packages:\n  - packages/*\n",
			"packages/consumer/package.json":
				'{"name":"consumer","dependencies":{"middle":"*"},"scripts":{"build":"node build.cjs"}}',
			"packages/middle/package.json":
				'{"name":"middle","dependencies":{"provider":"*"},"scripts":{"build":"node unexpected-build.cjs"}}',
			"packages/provider/package.json":
				'{"name":"provider","scripts":{"build":"node build.cjs"}}',
			"packages/consumer/build.cjs":
				'require("node:fs").appendFileSync("../../build-order", "consumer\\n");',
			"packages/provider/build.cjs":
				'require("node:fs").appendFileSync("../../build-order", "provider\\n");',
			"packages/consumer/tsconfig.json": config(),
			"packages/provider/tsconfig.json": config(),
			"packages/consumer/jsx.d.ts": JSX,
			"packages/provider/jsx.d.ts": JSX,
			"packages/consumer/App.tsx": APP,
			"packages/provider/App.tsx": APP,
		},
		{ outsideRepo: true }
	);
	try {
		const manifest: RefactorBatchManifest = {
			root,
			rebuild: true,
			steps: [
				{
					kind: "extract-component",
					file: "packages/consumer/App.tsx",
					selector: "section",
					newFile: "packages/consumer/Panel.tsx",
				},
				{
					kind: "extract-component",
					file: "packages/provider/App.tsx",
					selector: "section",
					newFile: "packages/provider/Panel.tsx",
				},
				{
					kind: "extract-component",
					file: "packages/provider/Panel.tsx",
					selector: "button",
					newFile: "packages/provider/Action.tsx",
				},
			],
		};
		const manifestPath = path.join(root, "changes.json");
		await Bun.write(manifestPath, JSON.stringify(manifest));
		// Keep this outside workspace independent of any globally installed compiler.
		const bin = path.join(root, "fixture-bin");
		await mkdir(bin);
		for (const command of ["bun", "git", "node", "pnpm", "sh"]) {
			const executable = Bun.which(command);
			if (!executable) {
				throw new Error(`The CLI fixture requires ${command}.`);
			}
			await symlink(executable, path.join(bin, command));
		}
		expect(Bun.which("tsc", { PATH: bin, cwd: root })).toBeNull();
		const result = await runCli(["refactor-batch", manifestPath], {
			cwd: root,
			env: { PATH: bin },
		});
		expect(result.exitCode, `${result.stderr}\n${result.stdout}`).toBe(0);
		const report = JSON.parse(result.stdout);
		expect(report.typecheck).toMatchObject({
			success: true,
			errorsBefore: [],
			errorsAfter: [],
		});
		expect(report.rebuiltPackages).toEqual(["provider", "consumer"]);
		expect(await Bun.file(path.join(root, "build-order")).text()).toBe(
			"provider\nconsumer\n"
		);
	} finally {
		await cleanup(root);
	}
}, 20_000);
