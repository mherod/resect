import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPackageExportManifest } from "./package-export-targets.ts";
import { checkPackageRuntime } from "./package-runtime-check.ts";

const fixtures: string[] = [];

async function makePackage(
	manifest: object,
	files: Record<string, string>
): Promise<string> {
	const directory = await mkdtemp(path.join(tmpdir(), "resect-runtime-test-"));
	fixtures.push(directory);
	await Promise.all([
		writeFile(path.join(directory, "package.json"), JSON.stringify(manifest)),
		...Object.entries(files).map(async ([name, source]) =>
			writeFile(path.join(directory, name), source)
		),
	]);
	return directory;
}

afterEach(async () => {
	await Promise.all(
		fixtures
			.splice(0)
			.map(async (directory) => rm(directory, { recursive: true, force: true }))
	);
});

test("reports missing JavaScript and transitive entrypoint failures independently", async () => {
	const directory = await makePackage(
		{
			name: "@fixture/export-runtime-formats",
			exports: {
				".": {
					types: "./index.d.ts",
					import: "./index.mjs",
					require: "./index.cjs",
				},
				"./widget": { import: "./widget.mjs" },
			},
		},
		{
			"index.d.ts": "export declare const widget: string;",
			"index.mjs": 'export const widget = "works";',
			"widget.mjs": 'import "./missing-dependency.mjs";',
		}
	);
	const manifest = await loadPackageExportManifest(directory);
	const report = await checkPackageRuntime(manifest);
	expect(report.success).toBe(false);
	expect(report.incomplete).toBe(false);
	expect(report.checks).toEqual([
		{
			subpath: ".",
			conditions: ["import"],
			target: "./index.mjs",
			mode: "import",
			status: "passed",
			resolved: "index.mjs",
		},
		expect.objectContaining({
			subpath: ".",
			mode: "require",
			status: "failed",
			reason: expect.stringContaining("index.cjs"),
		}),
		expect.objectContaining({
			subpath: "./widget",
			mode: "import",
			status: "failed",
			resolved: "widget.mjs",
			reason: expect.stringContaining("missing-dependency.mjs"),
		}),
		expect.objectContaining({ conditions: ["types"], status: "skipped" }),
	]);

	await Promise.all([
		writeFile(path.join(directory, "index.cjs"), 'exports.widget = "works";'),
		writeFile(path.join(directory, "missing-dependency.mjs"), "export {};"),
	]);
	const repaired = await checkPackageRuntime(manifest);
	expect(repaired.success).toBe(true);
	expect(
		repaired.checks.filter(({ status }) => status === "passed")
	).toHaveLength(3);
});

test("lets Node select nested conditions and array fallbacks", async () => {
	const directory = await makePackage(
		{
			name: "fixture-node-conditions",
			exports: {
				browser: "./browser.mjs",
				node: { require: null, import: [null, "./entry%20point.mjs"] },
				require: "./unreachable-require.cjs",
			},
		},
		{ "entry point.mjs": "export {};" }
	);
	const report = await checkPackageRuntime(
		await loadPackageExportManifest(directory)
	);
	expect(report).toMatchObject({
		success: true,
		incomplete: false,
		issues: [],
	});
	expect(report.checks).toEqual([
		expect.objectContaining({
			conditions: ["node", "import"],
			target: "./entry%20point.mjs",
			mode: "import",
			status: "passed",
			resolved: "entry point.mjs",
		}),
		expect.objectContaining({
			conditions: ["node", "require"],
			target: null,
			mode: "require",
			status: "skipped",
		}),
		expect.objectContaining({ conditions: ["browser"], status: "skipped" }),
	]);
});

test("checks legacy package main by public package name in both Node profiles", async () => {
	const directory = await makePackage(
		{ name: "legacy-fixture", main: "main.cjs" },
		{ "main.cjs": "module.exports = 42;" }
	);
	const report = await checkPackageRuntime(
		await loadPackageExportManifest(directory)
	);
	expect(report.success).toBe(true);
	expect(report.checks).toEqual([
		expect.objectContaining({
			mode: "import",
			status: "passed",
			resolved: "main.cjs",
		}),
		expect.objectContaining({
			mode: "require",
			status: "passed",
			resolved: "main.cjs",
		}),
	]);
});

test("reports wildcard coverage as incomplete when no built subpaths can be discovered", async () => {
	const directory = await makePackage(
		{
			name: "fixture-export-patterns",
			exports: {
				"./widgets/*": "./widget-*.mjs",
				"./opaque/*": "./same-target.mjs",
				"./types/*": { types: "./widget-*.d.ts" },
			},
		},
		{}
	);
	const report = await checkPackageRuntime(
		await loadPackageExportManifest(directory)
	);
	expect(report).toMatchObject({
		success: false,
		incomplete: true,
		issues: [
			"Cannot derive concrete subpaths for ./opaque/* from ./same-target.mjs",
			"No built files expose concrete subpaths for wildcard export ./widgets/*",
		],
	});
	expect(report.checks.map(({ status }) => status)).toEqual([
		"skipped",
		"skipped",
		"skipped",
	]);
});

test("discovers wildcard subpaths across formats and honors exact and null exclusions", async () => {
	const directory = await makePackage(
		{
			name: "fixture-built-export-patterns",
			exports: {
				"./widgets/*": {
					import: "./widget-*.mjs",
					require: "./widget-*.cjs",
				},
				"./widgets/private-*": null,
				"./widgets/pinned": "./pinned.cjs",
			},
		},
		{
			"widget-alpha.mjs": "export {};",
			"widget-label#1.mjs": "export {};",
			"widget-label#1.cjs": "module.exports = 1;",
			"widget-private-hidden.mjs": 'throw new Error("Excluded export ran");',
			"widget-pinned.mjs": 'throw new Error("Shadowed export ran");',
			"pinned.cjs": "module.exports = 42;",
		}
	);
	const manifest = await loadPackageExportManifest(directory);
	const report = await checkPackageRuntime(manifest);
	expect(report).toMatchObject({
		success: false,
		incomplete: false,
		issues: [],
	});
	expect(report.checks).toContainEqual(
		expect.objectContaining({
			subpath: "./widgets/alpha",
			mode: "import",
			status: "passed",
			resolved: "widget-alpha.mjs",
		})
	);
	expect(report.checks).toContainEqual(
		expect.objectContaining({
			subpath: "./widgets/alpha",
			mode: "require",
			status: "failed",
			reason: expect.stringContaining("widget-alpha.cjs"),
		})
	);
	expect(report.checks).toContainEqual(
		expect.objectContaining({
			subpath: "./widgets/label%231",
			mode: "require",
			status: "passed",
			resolved: "widget-label#1.cjs",
		})
	);
	expect(report.checks).toContainEqual(
		expect.objectContaining({
			subpath: "./widgets/private-hidden",
			mode: "import",
			status: "skipped",
		})
	);
	expect(report.checks).toContainEqual(
		expect.objectContaining({
			subpath: "./widgets/pinned",
			mode: "import",
			status: "passed",
			resolved: "pinned.cjs",
		})
	);
	await writeFile(
		path.join(directory, "widget-alpha.cjs"),
		"module.exports = 1;"
	);
	expect((await checkPackageRuntime(manifest)).success).toBe(true);
});

test("rejects early exits and unbounded output while evaluating package entrypoints", async () => {
	const directory = await makePackage(
		{
			name: "fixture-load-exits",
			exports: {
				"./exit": { require: "./exit.cjs" },
				"./flood": { require: "./flood.cjs" },
			},
		},
		{
			"exit.cjs": "process.exit(0);",
			"flood.cjs": 'console.log("x".repeat(100000));',
		}
	);
	// Use the normal startup budget when testing completion/output safeguards.
	// A timeout before Node starts does not exercise either assertion below.
	const report = await checkPackageRuntime(
		await loadPackageExportManifest(directory)
	);
	expect(report.success).toBe(false);
	expect(report.checks).toEqual([
		expect.objectContaining({
			subpath: "./exit",
			status: "failed",
			reason: expect.stringContaining("before confirming"),
		}),
		expect.objectContaining({
			subpath: "./flood",
			status: "failed",
			resolved: "flood.cjs",
			reason: expect.stringContaining("output limit"),
		}),
	]);
});

test("times out a hanging package entrypoint with the requested deadline", async () => {
	const directory = await makePackage(
		{ name: "fixture-load-hangs", exports: { ".": { require: "./hang.cjs" } } },
		{ "hang.cjs": "while (true) {}" }
	);
	const report = await checkPackageRuntime(
		await loadPackageExportManifest(directory),
		{ timeoutMs: 1000 }
	);
	expect(report.success).toBe(false);
	expect(report.checks).toEqual([
		expect.objectContaining({
			subpath: ".",
			status: "failed",
			reason: expect.stringContaining("timed out"),
		}),
	]);
});
