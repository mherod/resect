import { afterEach, expect, test } from "bun:test";
import type { ModuleMutationRefusal } from "../core/module-mutation-inventory.ts";
import { loadProjectDirect } from "../core/project.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { makeProject } from "./__test-helpers.ts";
import { executeConvertExport } from "./convert-export.ts";
import { planConvertExport } from "./convert-export-plan.ts";

afterEach(() => {
	setRuntime(bunRuntime);
});

interface SafetyExample {
	name: string;
	files: Record<string, string>;
	code: ModuleMutationRefusal["code"];
	oldName?: string;
	newName?: string;
}

const examples: SafetyExample[] = [
	...[
		'import * as ns from "./source"; ns.Foo;',
		'export * from "./source";',
		'export * as ns from "./source";',
		'import("./source");',
		'require("./source");',
		'vi.mock("./source");',
		'type Value = import("./source").Foo;',
		'export {}; declare module "./source" { interface Foo { extra: string } }',
		'const target = "./source"; import(target);',
		'import Missing, { Foo } from "./source"; export { Missing, Foo };',
		'export { Foo, default as Missing } from "./source";',
		'import { value } from "./missing";',
	].map((consumer) => ({
		name: consumer,
		files: { "source.ts": "export class Foo {}", "consumer.ts": consumer },
		code: "IncompleteCoverage" as const,
	})),
	...[
		'/** @type {import("./source").Foo} */\nexport const value = {};',
		'/** @import { Foo } from "./source" */\nexport const value = {};',
	].map((consumer) => ({
		name: consumer,
		files: { "source.ts": "export class Foo {}", "consumer.js": consumer },
		code: "IncompleteCoverage" as const,
	})),
	{
		name: "malformed untouched member",
		files: {
			"source.ts": "export const Foo = 1;",
			"broken.ts": "export const = ;",
		},
		code: "InvalidSource",
	},
	{
		name: "imported root",
		files: {
			"source.ts": 'import { Foo } from "./other"; export { Foo };',
			"other.ts": "export const Foo = 1;",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "direct re-export root",
		files: {
			"source.ts": 'export { Foo } from "./other";',
			"other.ts": "export const Foo = 1;",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "wildcard root surface",
		files: {
			"source.ts": 'export const Foo = 1; export * from "./other";',
			"other.ts": "export const Other = 2;",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "decorated class",
		files: {
			"source.ts":
				"function identity(value: unknown) { return value; } @identity export class Foo {}",
		},
		code: "UnsupportedTarget",
	},
	{
		name: "ambient consumer",
		files: {
			"source.ts": "export const Foo = 1;",
			"consumer.d.ts": 'import { Foo } from "./source"; export { Foo };',
		},
		code: "UnsupportedTarget",
	},
	...[
		"export default function() {}",
		"export default class {}",
		"export default 1;",
		"const Foo = 1; export default Foo;",
		"const Foo = 1; export = Foo;",
	].map((source) => ({
		name: source,
		files: { "source.ts": source },
		oldName: "default",
		newName: "Public",
		code: "UnsupportedTarget" as const,
	})),
	{
		name: "destination binding capture",
		files: {
			"source.ts": "export default class Local {}",
			"consumer.ts":
				'import Local, { Public } from "./source"; export { Local, Public };',
		},
		oldName: "default",
		newName: "Public",
		code: "IncompleteCoverage",
	},
	{
		name: "same-binding destination conflict",
		files: {
			"source.ts":
				"class Local {} export { Local as default, Local as Public };",
		},
		oldName: "default",
		newName: "Public",
		code: "NameConflict",
	},
	{
		name: "duplicate selected export",
		files: { "source.ts": "export const Foo = 1; export { Foo };" },
		code: "AmbiguousTarget",
	},
];

for (const example of examples) {
	test(`[BDD:EXPC-006,EXPC-007] force leaves every file unchanged for ${example.name}`, async () => {
		const fixture = await makeProject({
			name: "conversion-safety",
			files: example.files,
			outsideRepo: true,
			tsconfig: {
				compilerOptions: {
					module: "ESNext",
					moduleResolution: "Bundler",
					target: "ESNext",
					allowJs: true,
					checkJs: true,
					noEmit: true,
					types: [],
				},
				include: ["**/*"],
			},
		});
		const project = loadProjectDirect(fixture.path("tsconfig.json"));
		let writes = 0;
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async () => {
					writes++;
					throw new Error("Refused conversion attempted a write");
				},
			},
		});
		const outcome = await executeConvertExport(
			{
				file: fixture.path("source.ts"),
				oldName: example.oldName ?? "Foo",
				newName: example.newName ?? "default",
				force: true,
				verify: true,
				journal: true,
			},
			project
		);
		expect(outcome.success).toBe(false);
		expect(outcome.result?.errors[0]?.code).toBe(example.code);
		expect(outcome.result?.errors[0]?.file.length).toBeGreaterThan(0);
		expect(outcome.result?.errors[0]?.message.length).toBeGreaterThan(0);
		expect(outcome.result?.edits).toEqual([]);
		expect(writes).toBe(0);
		expect(await Bun.file(fixture.path(".resect/history.json")).exists()).toBe(
			false
		);
		for (const [file, content] of Object.entries(example.files)) {
			expect(await Bun.file(fixture.path(file)).text()).toBe(content);
		}
	});
}

test("[BDD:EXPC-006] required local modules outside declared project inputs refuse conversion", async () => {
	const files = {
		"source.ts": "export const Foo = 1;",
		"outside.ts": 'export { Foo } from "./source";',
		"consumer.ts": 'import { Foo } from "./outside"; Foo;',
	};
	const fixture = await makeProject({
		name: "conversion-scope",
		files,
		outsideRepo: true,
		tsconfig: {
			compilerOptions: { module: "ESNext", moduleResolution: "Bundler" },
			files: ["source.ts", "consumer.ts"],
		},
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	for (const [file, code] of [
		["source.ts", "IncompleteCoverage"],
		["outside.ts", "InvalidScope"],
	] as const) {
		const plan = await planConvertExport(
			fixture.path(file),
			"Foo",
			"default",
			project
		);
		expect(plan.result.errors[0]?.code).toBe(code);
		expect(plan.result.edits).toEqual([]);
		expect(plan.writes).toEqual([]);
	}
});

test("[BDD:EXPC-006] unreadable members cannot disappear from conversion coverage", async () => {
	const files = {
		"source.ts": "export const Foo = 1;",
		"consumer.ts": 'import { Foo } from "./source";',
	};
	const fixture = await makeProject({
		name: "conversion-unreadable",
		files,
		outsideRepo: true,
		tsconfig: "bundler",
	});
	const project = loadProjectDirect(fixture.path("tsconfig.json"));
	setRuntime({
		...bunRuntime,
		fs: {
			...bunRuntime.fs,
			readFile: async (file) => {
				if (file === fixture.path("consumer.ts")) {
					throw new Error("injected unreadable consumer");
				}
				return bunRuntime.fs.readFile(file);
			},
		},
	});
	const plan = await planConvertExport(
		fixture.path("source.ts"),
		"Foo",
		"default",
		project
	);
	expect(plan.result.errors[0]).toMatchObject({
		file: fixture.path("consumer.ts"),
		code: "IncompleteCoverage",
	});
	expect(plan.writes).toEqual([]);
});
