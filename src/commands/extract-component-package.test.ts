import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import path from "node:path";
import { cleanup, makeFixture } from "./__test-helpers.ts";
import {
	executeExtractComponent,
	previewExtractComponent,
} from "./extract-component.ts";

const APP = "apps/main-web";
const UI = "packages/admin-web-ui";
const BARREL = `${UI}/src/molecules/index.ts`;
const ENTRY = "@example/admin-web-ui/molecules";
const CALLER = `${APP}/Dashboard.tsx`;
const ORIGINAL_BARREL = "export const existingMolecule = true;\n";
const JSX_SHIM =
	"declare namespace JSX { interface Element {} interface IntrinsicElements { [tag: string]: unknown } }";

const BULK_ACTIONS = `"use client";
export function BulkActionsBar(selectedCount: number, onClear: () => void) {
	return <section><button onClick={onClear}>Clear {selectedCount}</button></section>;
}
`;
const TASK_PROGRESS = `import { Progress } from "@example/shared-progress";
export function TaskProgress(current: number, max: number, labels: string[]) {
	const percentage = Math.min(100, Math.round(current / max * 100));
	return <section><Progress value={percentage} />{labels[0].toUpperCase()}</section>;
}
`;
const VIRTUAL_PROGRESS = TASK_PROGRESS.replace(
	"@example/shared-progress",
	"virtual:progress"
);
const AMBIENT_PROGRESS =
	'declare module "virtual:progress" { export function Progress(props: { value: number }): JSX.Element; }';

function config(options: Record<string, boolean>) {
	return JSON.stringify({
		compilerOptions: {
			jsx: "preserve",
			strict: true,
			types: [],
			module: "esnext",
			moduleResolution: "bundler",
			paths: {
				[ENTRY]: ["../../packages/admin-web-ui/src/molecules/index.ts"],
				"@example/admin-web-ui": [
					"../../packages/admin-web-ui/src/molecules/index.ts",
				],
				"@example/shared-progress": [
					"../../packages/shared-progress/progress.tsx",
				],
			},
			...options,
		},
		include: ["**/*.ts", "**/*.tsx"],
	});
}

async function makePackageFixture(
	name: string,
	files: Record<string, string>,
	options: { callerFails?: boolean; destinationFails?: boolean } = {}
) {
	return makeFixture(
		name,
		{
			[`${APP}/package.json`]: '{"name":"@example/main-web"}',
			[`${UI}/package.json`]:
				'{"name":"@example/admin-web-ui","exports":{"./molecules":"./src/molecules/index.ts"}}',
			"packages/shared-progress/progress.tsx":
				"export function Progress({ value }: {value: number}) { return <meter value={value} />; }",
			[`${APP}/tsconfig.json`]: config({
				noUnusedLocals: options.callerFails ?? false,
			}),
			[`${UI}/tsconfig.json`]: config({
				noUncheckedIndexedAccess: options.destinationFails ?? false,
			}),
			[`${APP}/globals.d.ts`]: JSX_SHIM,
			[`${UI}/globals.d.ts`]: JSX_SHIM,
			...files,
		},
		{ outsideRepo: true }
	);
}

const cases = [
	{ name: "BulkActionControls", source: BULK_ACTIONS, selector: "button" },
	{
		name: "TypeOnlyCallerLink",
		source: `${BULK_ACTIONS}\nexport interface CallerConfig { enabled: boolean }\n`,
		selector: "button",
		barrel:
			'export type { CallerConfig } from "../../../../apps/main-web/Dashboard";\n',
	},
	{
		name: "SpecifierTypeOnlyCallerLink",
		source: `${BULK_ACTIONS}\nexport interface CallerConfig { enabled: boolean }\n`,
		selector: "button",
		barrel:
			'export { type CallerConfig } from "../../../../apps/main-web/Dashboard";\n',
	},
	{
		name: "ShorthandRootBarrel",
		source: BULK_ACTIONS,
		selector: "button",
		entry: "@example/admin-web-ui",
		files: {
			[`${UI}/package.json`]:
				'{"name":"@example/admin-web-ui","exports":"./src/molecules/index.ts"}',
		},
	},
	{
		name: "AmbientProgressDisplay",
		source: VIRTUAL_PROGRESS,
		selector: "section",
		files: Object.fromEntries(
			[APP, UI].map((directory) => [
				`${directory}/virtual.d.ts`,
				AMBIENT_PROGRESS,
			])
		),
	},
	{ name: "TaskProgressDisplay", source: TASK_PROGRESS, selector: "section" },
	{
		name: "CallerFailure",
		source: TASK_PROGRESS,
		selector: "section",
		callerFails: true,
	},
	{
		name: "DestinationFailure",
		source: TASK_PROGRESS,
		selector: "section",
		destinationFails: true,
	},
];

for (const fixture of cases) {
	test(`cross-package component extraction: ${fixture.name}`, async () => {
		const originalBarrel = fixture.barrel ?? ORIGINAL_BARREL;
		const root = await makePackageFixture(
			fixture.name,
			{ [CALLER]: fixture.source, [BARREL]: originalBarrel, ...fixture.files },
			fixture
		);

		try {
			const options = {
				file: path.join(root, CALLER),
				selector: fixture.selector,
				newFile: path.join(root, path.dirname(BARREL), `${fixture.name}.tsx`),
			};
			const barrel = Bun.file(path.join(root, BARREL));
			const preview = previewExtractComponent(options);
			expect(preview.classificationError).toBeNull();
			expect(preview.writes).toHaveLength(3);
			expect(await Bun.file(options.newFile).exists()).toBe(false);
			expect(await barrel.text()).toBe(originalBarrel);

			const result = await executeExtractComponent(options);
			expect(result.verificationProjects).toEqual([
				path.join(root, APP, "tsconfig.json"),
				path.join(root, UI, "tsconfig.json"),
			]);
			if (fixture.callerFails || fixture.destinationFails) {
				expect(result.success).toBe(false);
				expect(result.rolledBack).toBe(true);
				expect(result.errors.join("\n")).toContain(
					fixture.callerFails ? "never read" : "possibly 'undefined'"
				);
				expect(await Bun.file(options.file).text()).toBe(fixture.source);
				expect(await barrel.text()).toBe(originalBarrel);
				expect(await Bun.file(options.newFile).exists()).toBe(false);
				return;
			}
			expect(result.errors).toEqual([]);
			expect(result.success).toBe(true);
			expect(await Bun.file(options.file).text()).toContain(
				`from "${fixture.entry ?? ENTRY}"`
			);
			expect(await barrel.text()).toContain(`export { ${fixture.name} }`);
			expect(await Bun.file(options.newFile).text()).toContain(
				fixture.selector === "button" ? '"use client"' : "percentage: number"
			);
		} finally {
			await cleanup(root);
		}
	}, 20_000);
}

const unsafeExports = [
	{
		name: "wildcard export collision",
		barrel: 'export * from "./existing";\n',
		dependency: "export function BulkActionControls() { return 'existing'; }",
		file: "existing.ts",
		reason: "already exports BulkActionControls",
	},
	{
		name: "transitive dependency cycle",
		barrel: 'export { existing } from "./bridge";\n',
		dependency:
			'import { callerConfig } from "../../../../apps/main-web/Dashboard";\nexport const existing = callerConfig;',
		file: "bridge.ts",
		reason: "dependency cycle",
	},
	{
		name: "specifier-level export retained under verbatim emit",
		barrel: 'export { type CallerConfig } from "./bridge";\n',
		dependency:
			'import { callerConfig } from "../../../../apps/main-web/Dashboard";\nexport type CallerConfig = typeof callerConfig;',
		file: "bridge.ts",
		// Retain the value import so the first attempted edge still reaches the caller.
		verbatim: true,
		reason: "dependency cycle",
	},
	{
		name: "transitive type specifier retained by its owning project",
		barrel: 'export { settings } from "@example/shared-progress";\n',
		dependency:
			'export { type CallerConfig } from "../../apps/main-web/Dashboard";\nexport const settings = {};',
		file: "../../../../packages/shared-progress/progress.tsx",
		source: `${BULK_ACTIONS}\nexport interface CallerConfig { enabled: boolean }\n`,
		files: {
			"packages/shared-progress/package.json":
				'{"name":"@example/shared-progress"}',
			"packages/shared-progress/tsconfig.json": config({
				verbatimModuleSyntax: true,
			}),
		},
		reason: "dependency cycle",
	},
	{
		name: "generated dependency cycle back to barrel",
		barrel: "export const existingMolecule = 10;\n",
		dependency: `import { existingMolecule } from "${ENTRY}";
export function Progress({ value }: { value: number }) {
	return <meter value={value + existingMolecule} />;
}
`,
		file: "../../../../packages/shared-progress/progress.tsx",
		source: TASK_PROGRESS,
		selector: "section",
		reason: "dependency cycle",
	},
	{
		name: "ambient dependency missing from destination",
		barrel: ORIGINAL_BARREL,
		dependency: AMBIENT_PROGRESS,
		file: "../../../../apps/main-web/virtual.d.ts",
		source: VIRTUAL_PROGRESS,
		selector: "section",
		reason:
			"Destination project cannot resolve extracted dependency virtual:progress",
	},
];

for (const fixture of unsafeExports) {
	test(`cross-package component extraction refuses ${fixture.name} before writing`, async () => {
		const source =
			fixture.source ??
			`${BULK_ACTIONS}\nexport const callerConfig = "configured";\n`;
		const directory = path.dirname(BARREL);
		const dependency = path.join(directory, fixture.file);
		const root = await makePackageFixture(fixture.name, {
			[CALLER]: source,
			[BARREL]: fixture.barrel,
			[dependency]: fixture.dependency,
			...fixture.files,
			...(fixture.verbatim && {
				[`${UI}/tsconfig.json`]: config({ verbatimModuleSyntax: true }),
			}),
		});
		try {
			const options = {
				file: path.join(root, CALLER),
				selector: fixture.selector ?? "button",
				newFile: path.join(root, directory, "BulkActionControls.tsx"),
			};
			const preview = previewExtractComponent(options);
			expect(preview.classificationError).toContain(fixture.reason);
			expect(preview.writes).toEqual([]);
			await assert.rejects(
				executeExtractComponent({ ...options, force: true }),
				{
					message: new RegExp(fixture.reason),
				}
			);
			expect(await Bun.file(options.file).text()).toBe(source);
			expect(await Bun.file(path.join(root, BARREL)).text()).toBe(
				fixture.barrel
			);
			expect(await Bun.file(path.join(root, dependency)).text()).toBe(
				fixture.dependency
			);
			expect(await Bun.file(options.newFile).exists()).toBe(false);
		} finally {
			await cleanup(root);
		}
	});
}
