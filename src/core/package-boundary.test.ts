import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { cleanup, makeFixture } from "../commands/__test-helpers.ts";
import { analyzePackageBoundary } from "./package-boundary.ts";

test("traces public branches to the shortest eager, lazy and type-only paths", async () => {
	const directory = await makeFixture("package-boundary-paths", {
		"package.json": JSON.stringify({
			name: "fixture-root",
			private: true,
			workspaces: ["packages/*"],
		}),
		"packages/ui/package.json": JSON.stringify({
			name: "@fixture/ui",
			restrictedDependencies: ["next", "next"],
			exports: {
				".": { import: "./dist/index.mjs", require: "./src/index.cts" },
				"./compatible": "./src/compatible.ts",
				"./disabled": null,
			},
		}),
		"packages/ui/src/index.mts": [
			"export * from './long';",
			"export * from '@fixture/shared/widget';",
			"export const loadImage = () => import('next/image');",
			"export type Router = import('next/navigation').Router;",
		].join("\n"),
		"packages/ui/src/index.cts":
			"export const cjs = require('@fixture/shared/widget');",
		"packages/ui/src/long.ts": "export * from './longer';",
		"packages/ui/src/longer.ts":
			"export * from './long'; export * from 'next/head';",
		"packages/ui/src/compatible.ts":
			"export type { LinkProps } from 'next/link';",
		"packages/shared/package.json": JSON.stringify({
			name: "@fixture/shared",
			exports: {
				"./*": { import: "./src/*.ts", require: "./src/*.cts" },
			},
		}),
		"packages/shared/src/widget.ts": "export { default } from 'next/link';",
		"packages/shared/src/widget.cts": "export const value = 0;",
	});
	try {
		const report = await analyzePackageBoundary(
			path.join(directory, "packages/ui")
		);
		expect(report.issues).toEqual([]);
		expect(report.status).toBe("complete");
		expect(report.restrictedDependencies).toEqual(["next"]);
		expect(
			report.entries.map(({ subpath, conditions, findings }) => ({
				subpath,
				conditions,
				paths: findings.map(({ reach, path: steps }) => ({
					reach,
					steps: steps.map(({ specifier, line }) => [specifier, line]),
				})),
			}))
		).toEqual([
			{
				subpath: ".",
				conditions: ["import"],
				paths: [
					{ reach: "lazy", steps: [["next/image", 3]] },
					{ reach: "type-only", steps: [["next/navigation", 4]] },
					{
						reach: "eager",
						steps: [
							["@fixture/shared/widget", 2],
							["next/link", 1],
						],
					},
				],
			},
			{ subpath: ".", conditions: ["require"], paths: [] },
			{
				subpath: "./compatible",
				conditions: [],
				paths: [{ reach: "type-only", steps: [["next/link", 1]] }],
			},
			{ subpath: "./disabled", conditions: [], paths: [] },
		]);
	} finally {
		await cleanup(directory);
	}
});

test("reports dynamic, missing, ambiguous, and wildcard evidence as incomplete", async () => {
	const directory = await makeFixture("package-boundary-incomplete", {
		"package.json": JSON.stringify({
			name: "fixture-incomplete",
			restrictedDependencies: ["next"],
			exports: {
				".": "./src/index.ts",
				"./unmapped": "./dist/unknown.js",
				"./ambiguous": "./dist/shared.js",
				"./*": "./src/*/*.ts",
			},
		}),
		"src/index.ts":
			"import('./missing');\nconst path = 'next';\nimport(path);\nexport * from 'next/image';",
		"src/shared.ts": "export const value = 1;",
		"src/shared.tsx": "export const other = 1;",
	});
	try {
		const report = await analyzePackageBoundary(directory);
		expect(report.status).toBe("incomplete");
		expect(
			report.issues.map(({ line, specifier }) => ({ line, specifier }))
		).toEqual([
			{ line: 1, specifier: "./missing" },
			{ line: 3, specifier: undefined },
			{ line: undefined, specifier: "./unmapped" },
			{ line: undefined, specifier: "./ambiguous" },
			{ line: undefined, specifier: "./*" },
		]);
		expect(report.entries[0]?.findings[0]?.path[0]?.line).toBe(4);
	} finally {
		await cleanup(directory);
	}
});

test("expands wildcard source roots and respects exact and more-specific null exports", async () => {
	const directory = await makeFixture("package-boundary-wildcards", {
		"package.json": JSON.stringify({
			name: "fixture-wildcard",
			restrictedDependencies: ["next"],
			exports: {
				"./*": { import: "./dist/*.mjs" },
				"./blocked": null,
				"./hidden/*": null,
				"./aliased": "./src/replacement.ts",
			},
		}),
		"src/allowed.ts": "import 'next/image';",
		"src/blocked.ts": "import 'next/link';",
		"src/hidden/private.ts": "import 'next/navigation';",
		"src/aliased.ts": "import 'next/dynamic';",
		"src/replacement.ts": "export const number = 1;",
		"src/types.d.ts": "export type Declaration = string;",
	});
	try {
		const added = path.join(directory, "src", "planned.ts");
		const removed = path.join(directory, "src", "allowed.ts");
		const before = await analyzePackageBoundary(directory);
		const after = await analyzePackageBoundary(directory, {
			overlayFiles: [added],
			overlay: {
				...ts.sys,
				fileExists: (file) =>
					file === added || (file !== removed && ts.sys.fileExists(file)),
				readFile: (file) =>
					file === added ? "import 'next/router';" : ts.sys.readFile(file),
			},
		});
		expect(before.status).toBe("complete");
		expect(after.status).toBe("complete");
		expect(before.entries.map(({ subpath }) => subpath)).toEqual([
			"./allowed",
			"./replacement",
			"./blocked",
			"./hidden/*",
			"./aliased",
		]);
		expect(after.entries.map(({ subpath }) => subpath)).toEqual([
			"./planned",
			"./replacement",
			"./blocked",
			"./hidden/*",
			"./aliased",
		]);
		expect(
			before.entries.flatMap(({ findings }) =>
				findings.map(({ path: steps }) => steps[0]?.specifier)
			)
		).toEqual(["next/image"]);
		expect(
			after.entries.flatMap(({ findings }) =>
				findings.map(({ path: steps }) => steps[0]?.specifier)
			)
		).toEqual(["next/router"]);
	} finally {
		await cleanup(directory);
	}
});

test("uses overlaid source, deletions and manifests without touching disk", async () => {
	const directory = await makeFixture("package-boundary-overlay", {
		"package.json": JSON.stringify({
			name: "fixture",
			exports: "./index.ts",
			restrictedDependencies: ["next"],
		}),
		"index.ts": "export * from './old';",
		"old.ts": "export const value = 1;",
	});
	try {
		const edited = new Map<string, string | undefined>([
			[
				path.join(directory, "package.json"),
				JSON.stringify({
					name: "fixture",
					exports: "./index.ts",
					restrictedDependencies: ["next", "@fixture/lib"],
				}),
			],
			[path.join(directory, "index.ts"), "export * from './new';"],
			[path.join(directory, "old.ts"), undefined],
			[
				path.join(directory, "new.ts"),
				"import type { Page } from 'next';\nexport * from '@fixture/lib';",
			],
		]);
		const overlay = {
			...ts.sys,
			fileExists: (file: string) =>
				edited.has(file)
					? edited.get(file) !== undefined
					: ts.sys.fileExists(file),
			readFile: (file: string) =>
				edited.has(file) ? edited.get(file) : ts.sys.readFile(file),
		};
		const report = await analyzePackageBoundary(directory, { overlay });
		expect(report.issues).toEqual([]);
		expect(
			report.entries[0]?.findings.map(({ dependency, reach }) => [
				dependency,
				reach,
			])
		).toEqual([
			["next", "type-only"],
			["@fixture/lib", "eager"],
		]);
		expect(report.entries[0]?.findings[0]?.path[1]?.file).toBe(
			path.join(directory, "new.ts")
		);
		expect(await Bun.file(path.join(directory, "new.ts")).exists()).toBe(false);
		expect(
			(await analyzePackageBoundary(directory)).entries[0]?.findings
		).toEqual([]);
	} finally {
		await cleanup(directory);
	}
});

test("keeps declared type provenance separate from projected implementation imports", async () => {
	const directory = await makeFixture("package-boundary-types", {
		"package.json": JSON.stringify({
			name: "fixture-types",
			restrictedDependencies: ["next"],
			exports: {
				".": { "types@>=5": "./dist/index.d.ts", import: "./dist/index.mjs" },
				"./implicit-types": "./dist/index.d.ts",
				"./authored": "./src/authored.d.mts",
			},
		}),
		"src/index.ts":
			"import 'next/image';\nexport type { LinkProps } from 'next/link';",
		"src/authored.d.mts":
			"import { Router } from 'next/navigation';\nexport declare const route: Router;",
	});
	try {
		const report = await analyzePackageBoundary(directory);
		expect(report.issues).toEqual([]);
		expect(
			report.entries.map(({ findings }) =>
				findings.map(({ reach, path: steps }) => [reach, steps[0]?.specifier])
			)
		).toEqual([
			[["type-only", "next/link"]],
			[
				["eager", "next/image"],
				["type-only", "next/link"],
			],
			[["type-only", "next/link"]],
			[["type-only", "next/navigation"]],
		]);
	} finally {
		await cleanup(directory);
	}
});
