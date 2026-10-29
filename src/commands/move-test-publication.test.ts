import { expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import { removeExtension } from "../core/constants.ts";
import { loadProject } from "../core/project.ts";
import { findCrossPackageImport } from "../core/resolver.ts";
import { shouldPublishMovedModule } from "../core/test-files.ts";
import { applyStructuredEdits } from "../core/text-changes.ts";
import { discoverWorkspace } from "../core/workspace.ts";
import { createProjectFixtures } from "./__test-helpers.ts";
import { applyMoveModulePlan } from "./move-apply.ts";
import { moveBatch } from "./move-batch.ts";
import { planMoveModule } from "./move-module-plan.ts";

const makeProject = createProjectFixtures();

interface PublicationScenario {
	source: string;
	target: string;
	specifier: string;
	exports?: Record<string, unknown>;
	publish?: boolean;
	barrelContent?: string;
}

async function publicationFixture(
	scenario: PublicationScenario,
	usePackageExports = false
) {
	const sourceSpecifier = `./${removeExtension(scenario.source)}`;
	const files: Record<string, string> = {
		"pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "packages/*"\n',
		"apps/web/package.json": JSON.stringify({ name: "@scope/web" }),
		[`apps/web/src/${scenario.source}`]: "export const moved = 1;\n",
		"apps/web/src/keep.ts": "export const keep = 2;\n",
		"apps/web/src/index.ts": `export * from "${sourceSpecifier}";\nexport * from "./keep";\n`,
		"apps/web/src/direct.ts": `import { moved } from "${sourceSpecifier}";\nexport const direct = moved;\n`,
		"apps/web/src/all.ts":
			'import { moved } from ".";\nexport const all = moved;\n',
		"apps/web/src/mixed.ts":
			'import { moved, keep } from ".";\nexport const mixed = [moved, keep];\n',
		"packages/lib/package.json": JSON.stringify({
			name: "@scope/lib",
			exports: {
				".": "./src/index.ts",
				"./unit": "./src/unit/index.ts",
				...scenario.exports,
			},
		}),
		"packages/lib/src/index.ts": 'export { retained } from "./retained";\n',
		"packages/lib/src/retained.ts": "export const retained = 3;\n",
		"packages/lib/src/unit/index.ts":
			scenario.barrelContent ?? "export const existing = 4;\n",
	};
	const fixture = await makeProject({
		name: "move-test-publication",
		outsideRepo: true,
		files,
		tsconfig: {
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				baseUrl: ".",
				noEmit: true,
				types: [],
				paths: usePackageExports
					? undefined
					: {
							"@scope/lib": ["packages/lib/src/index.ts"],
							"@scope/lib/src/*": ["packages/lib/src/*"],
							"@scope/lib/*": ["packages/lib/src/*"],
						},
			},
			include: ["apps/**/*.ts", "packages/**/*.ts"],
		},
	});
	const workspace = await discoverWorkspace(fixture.dir);
	if (!workspace) {
		throw new Error("Expected test-publication workspace");
	}
	return {
		...fixture,
		files,
		workspace,
		project: loadProject(fixture.path("tsconfig.json")),
		source: fixture.path(`apps/web/src/${scenario.source}`),
		target: fixture.path(`packages/lib/src/${scenario.target}`),
	};
}

test.each<PublicationScenario>([
	{
		source: "__tests__/helper.ts",
		target: "unit/helper.ts",
		specifier: "@scope/lib/src/unit/helper",
	},
	{
		source: "helper.test.ts",
		target: "unit/helper.ts",
		specifier: "@scope/lib/src/unit/helper",
	},
	{
		source: "helper.spec.ts",
		target: "unit/helper.ts",
		specifier: "@scope/lib/src/unit/helper",
	},
	{
		source: "helper.ts",
		target: "unit/__tests__/helper.ts",
		specifier: "@scope/lib/src/unit/__tests__/helper",
	},
	{
		source: "helper.ts",
		target: "helper.test.ts",
		specifier: "@scope/lib/src/helper.test",
	},
	{
		source: "helper.ts",
		target: "unit/helper.spec.ts",
		specifier: "@scope/lib/src/unit/helper.spec",
	},
	{
		source: "__tests__/helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/unit/helper.test",
		exports: { "./unit/helper.test": "./src/unit/helper.test.ts" },
	},
	{
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/unit/helper.test",
		exports: { "./*": "./src/*.ts" },
	},
	{
		source: "helper.test.ts",
		target: "helper.test.ts",
		specifier: "@scope/lib",
		exports: { ".": "./src/helper.test.ts" },
	},
	{
		source: "helper.ts",
		target: "__tests__/index.ts",
		specifier: "@scope/lib/testing",
		exports: {
			"./testing": {
				types: "./dist/__tests__/index.d.ts",
				import: "./src/__tests__/index.ts",
			},
		},
	},
	{
		source: "helper.ts",
		target: "__tests__/index.ts",
		specifier: "@scope/lib/__tests__/index",
		exports: { "./*": "./src/*.ts" },
	},
	{
		source: "helper.ts",
		target: "__tests__/index.ts",
		specifier: "@scope/lib/__tests__",
		exports: { "./*": "./src/*/index.ts" },
	},
	{
		source: "helper.test.ts",
		target: "unit/helper.ts",
		specifier: "@scope/lib/src/unit/helper",
		barrelContent: "export const moved = 99;\n",
	},
	{
		source: "helper.ts",
		target: "unit/helper.ts",
		specifier: "@scope/lib/unit",
		publish: true,
	},
])("move publication and consumer routing agree: $source -> $target", async (scenario) => {
	const fixture = await publicationFixture(scenario);
	const { files, source, target, project, workspace } = fixture;
	const plan = await planMoveModule(source, target, project, false, workspace);
	expect(plan.result.success).toBe(true);
	const expected = new Map<string, string>();
	for (const [relative, original] of Object.entries(files)) {
		const file = fixture.path(relative);
		expect(await Bun.file(file).text()).toBe(original);
		if (file !== source) {
			expected.set(
				file,
				applyStructuredEdits(
					original,
					plan.result.edits.filter((edit) => edit.file === file)
				)
			);
		}
	}
	expect(await Bun.file(target).exists()).toBe(false);
	for (const consumer of ["direct", "all", "mixed"]) {
		expect(expected.get(fixture.path(`apps/web/src/${consumer}.ts`))).toContain(
			`from "${scenario.specifier}"`
		);
	}
	expect(expected.get(fixture.path("apps/web/src/mixed.ts"))).toContain(
		'import { keep } from "."'
	);
	const rootBarrel = fixture.path("packages/lib/src/index.ts");
	expect(expected.get(rootBarrel)).toBe(files["packages/lib/src/index.ts"]);
	const folderBarrel = fixture.path("packages/lib/src/unit/index.ts");
	if (scenario.publish) {
		expect(expected.get(folderBarrel)).toContain("export * from './helper'");
	} else {
		expect(expected.get(folderBarrel)).toBe(
			files["packages/lib/src/unit/index.ts"]
		);
	}
	expect(await applyMoveModulePlan(plan)).toEqual(plan.result);
	for (const [file, content] of expected) {
		expect(await Bun.file(file).text()).toBe(content);
	}
	expect(await Bun.file(source).exists()).toBe(false);
	expect(files[`apps/web/src/${scenario.source}`]).toBe(
		await Bun.file(target).text()
	);
});

test("the public resolver retains existing-root routing without automatic publication", async () => {
	const fixture = await publicationFixture({
		source: "helper.ts",
		target: "unit/helper.ts",
		specifier: "@scope/lib",
		exports: { "./*": { types: "./src/*.ts", default: "./src/*.ts" } },
	});
	expect(findCrossPackageImport(fixture.target, fixture.workspace, false)).toBe(
		"@scope/lib"
	);
});

test.each([
	"__tests__/helper.ts",
	"src/__tests__/index.ts",
	"src\\__tests__\\helper.ts",
	"src/helper.test.ts",
	"src/helper.spec.tsx",
	"src/helper.test.mts",
	"src/helper.spec.cts",
	"src/helper.spec.jsx",
	"src/helper.test.vue",
])("test publication classification covers either path: %s", (testPath) => {
	expect(shouldPublishMovedModule(testPath, "src/helper.ts")).toBe(false);
	expect(shouldPublishMovedModule("src/helper.ts", testPath)).toBe(false);
});

test.each([
	"src/helper.ts",
	"src/tests/helper.ts",
	"src/__tests__helpers/helper.ts",
	"src/helper.test-utils.ts",
])("ordinary module publication remains eligible: %s", (filePath) => {
	expect(shouldPublishMovedModule(filePath, "src/helper.ts")).toBe(true);
	expect(shouldPublishMovedModule("src/helper.ts", filePath)).toBe(true);
});

test.each([
	{
		name: "closed exports fail verification",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/src/unit/helper.test",
		success: false,
	},
	{
		name: "conditional wildcard preserves a declared file route",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/unit/helper.test",
		exports: { "./*": { types: "./src/*.ts", default: "./src/*.ts" } },
		success: true,
	},
	{
		name: "remapped wildcard preserves a declared file route",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/testing/helper.test",
		exports: { "./testing/*": "./src/unit/*.ts" },
		success: true,
	},
	{
		name: "remapped conditional wildcard retains the public suffix",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/testing/helper.test.js",
		exports: {
			"./testing/*.js": {
				types: "./src/unit/*.ts",
				default: "./src/unit/*.ts",
			},
		},
		success: true,
	},
	{
		name: "matching public key cannot route to a different target",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/src/unit/helper.test",
		exports: { "./unit/*": "./src/other/*.ts" },
		success: false,
	},
	{
		name: "nested conditional wildcard preserves an index file route",
		source: "helper.test.ts",
		target: "__tests__/index.ts",
		specifier: "@scope/lib/__tests__/index",
		exports: {
			"./*": {
				types: { default: "./src/*.ts" },
				default: "./src/*.ts",
			},
		},
		success: true,
	},
	{
		name: "exact null export blocks a broad wildcard route",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/src/unit/helper.test",
		exports: {
			"./testing/*": "./src/unit/*.ts",
			"./testing/helper.test": null,
		},
		success: false,
	},
	{
		name: "narrow null pattern blocks a broad wildcard route",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/src/unit/helper.test",
		exports: { "./testing/*": "./src/*.ts", "./testing/unit/*": null },
		success: false,
	},
	{
		name: "narrow mapping wins over a divergent broad wildcard",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/testing/unit/helper.test",
		exports: {
			"./testing/*": "./src/other/*.ts",
			"./testing/unit/*": "./src/unit/*.ts",
		},
		success: true,
	},
	{
		name: "suffix mapping wins over a wildcard with the same prefix",
		source: "helper.test.ts",
		target: "unit/helper.test.ts",
		specifier: "@scope/lib/testing/helper.test.js",
		exports: {
			"./testing/*": "./src/other/*.ts",
			"./testing/*.js": "./src/unit/*.ts",
		},
		success: true,
	},
	{
		name: "repeated target stars share one public capture",
		source: "helper.test.ts",
		target: "unit/helper.test/helper.test.ts",
		specifier: "@scope/lib/testing/helper.test",
		exports: { "./testing/*": "./src/unit/*/*.ts" },
		success: true,
	},
	{
		name: "literal captures survive rewriting when TypeScript rejects them",
		source: "helper.test.ts",
		target: "unit/helper$&.test.ts",
		specifier: "@scope/lib/testing/helper$&.test",
		exports: { "./testing/*": "./src/unit/*.ts" },
		// TypeScript substitutes this capture as a replacement string itself.
		// Preserve the intended import while reporting its TS2307 verification error.
		success: false,
	},
])("strict package verification without automatic publication: $name", async (scenario) => {
	const fixture = await publicationFixture(scenario, true);
	await mkdir(fixture.path("node_modules/@scope"), { recursive: true });
	await symlink(
		fixture.path("packages/lib"),
		fixture.path("node_modules/@scope/lib")
	);
	const result = await moveBatch({
		baseDir: fixture.dir,
		project: fixture.path("tsconfig.json"),
		verify: true,
		moves: [{ source: fixture.source, target: fixture.target }],
	});
	expect(result.success).toBe(scenario.success);
	expect(result.typecheck?.errorsBefore).toEqual([]);
	expect(result.typecheck?.success).toBe(scenario.success);
	if (scenario.success) {
		expect(result.typecheck?.newErrors).toEqual([]);
	} else {
		expect(
			result.typecheck?.newErrors.some((error) => error.includes("TS2307"))
		).toBe(true);
		expect(result.journalEntryId).toBeUndefined();
	}
	for (const consumer of ["direct", "all", "mixed"]) {
		expect(
			await Bun.file(fixture.path(`apps/web/src/${consumer}.ts`)).text()
		).toContain(`from "${scenario.specifier}"`);
	}
	for (const barrel of ["index.ts", "unit/index.ts"]) {
		const relative = `packages/lib/src/${barrel}`;
		expect(fixture.files[relative]).toBe(
			await Bun.file(fixture.path(relative)).text()
		);
	}
});
