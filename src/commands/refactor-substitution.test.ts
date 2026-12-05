import { expect, test } from "bun:test";
import path from "node:path";
import { loadProject } from "../core/project.ts";
import { makeFixture } from "./__test-helpers.ts";
import { planRefactorSubstitution } from "./refactor-substitution.ts";

const ORIGINAL = `import { useToast as toast, other } from "./legacy";
export function show(message: string) { return toast().show(message) + other; }
export function unrelated(toast: () => number) { return toast(); }
`;

async function setup(source = ORIGINAL) {
	const directory = await makeFixture(
		"refactor-substitution",
		{
			"screen.ts": source,
			"legacy.ts": `export function useToast() { return { show: (message: string) => message }; }
export function useProjectedToast(options: { prefix: string }) {
	return { toast: (message: string) => options.prefix + message };
}
export const other = "shared";
export type ToastOptions = { message: string };
`,
			"adapter.ts": `export function useAdminToast() { return { show: (message: string) => message }; }
export function useDirectToast(options: { prefix: string }) {
	return (message: string) => options.prefix + message;
}
export function incompatibleInputs(value: number) {
	return (message: string) => value + message;
}
export function incompatibleReturn(options: { prefix: string }) {
	return (value: number) => options.prefix + value;
}
export function unsupported() { return (message: string) => message; }
export type AdminToastOptions = { message: string; action?: () => void };
`,
			"__tests__/screen.test.ts": `import { useToast } from "../legacy";
export const note = useToast;
`,
			"screen.stories.ts": `import { other } from "./legacy";
export const story = other;
`,
			"unaffected.test.ts": "export {};\n",
		},
		{ tsconfig: "bundler", outsideRepo: true }
	);
	return {
		directory,
		project: loadProject(path.join(directory, "tsconfig.json")),
		options: {
			file: path.join(directory, "screen.ts"),
			fromModule: "./legacy",
			fromName: "useToast",
			toModule: "./adapter",
			toName: "useAdminToast",
		},
	};
}

const PROJECTED_TOAST = `import { useProjectedToast as useToast } from "./legacy";
export function showMessage(prefix: string) {
	const { toast: show } = useToast({ prefix });
	return show("done");
}
`;

test("maps an explicit return property to the replacement result while preserving both local names", async () => {
	const { project, options } = await setup(PROJECTED_TOAST);
	const plan = planRefactorSubstitution(
		{
			...options,
			fromName: "useProjectedToast",
			toName: "useDirectToast",
			returnProperty: "toast",
		},
		project
	);
	expect(plan.original).toBe(PROJECTED_TOAST);
	expect(plan.writes[0]?.content).toBe(
		PROJECTED_TOAST.replace(
			'useProjectedToast as useToast } from "./legacy"',
			'useDirectToast as useToast } from "./adapter"'
		).replace("{ toast: show }", "show")
	);
	expect(await Bun.file(options.file).text()).toBe(PROJECTED_TOAST);
});

test("refuses return projection if the compiler finds incompatible call inputs or return values", async () => {
	const { project, options } = await setup(PROJECTED_TOAST);
	const mapped = {
		...options,
		fromName: "useProjectedToast",
		returnProperty: "toast",
	};
	expect(() =>
		planRefactorSubstitution(
			{ ...mapped, toName: "incompatibleInputs" },
			project
		)
	).toThrow("does not accept the selected call's inputs");
	expect(() =>
		planRefactorSubstitution(
			{ ...mapped, toName: "incompatibleReturn" },
			project
		)
	).toThrow("return value is incompatible");
});

test("refuses return projection with another property, a default or an unfamiliar binding use", async () => {
	const { project, options } = await setup(PROJECTED_TOAST);
	const mapped = {
		...options,
		fromName: "useProjectedToast",
		toName: "useDirectToast",
		returnProperty: "toast",
	};
	for (const pattern of [
		"{ toast: show, other }",
		"{ toast: show = fallback }",
		"{ ...show }",
	]) {
		expect(() =>
			planRefactorSubstitution(
				mapped,
				project,
				new Map([
					[options.file, PROJECTED_TOAST.replace("{ toast: show }", pattern)],
				])
			)
		).toThrow("requires plain destructuring");
	}
	for (const otherUse of [
		"export const alias = useToast;",
		"export { useToast as useStatus };",
	]) {
		expect(() =>
			planRefactorSubstitution(
				mapped,
				project,
				new Map([[options.file, `${PROJECTED_TOAST}\n${otherUse}\n`]])
			)
		).toThrow("requires direct calls");
	}
});

test("splits the named binding, keeps its alias and reports dependent tests and stories", async () => {
	const { directory, project, options } = await setup();
	const plan = planRefactorSubstitution(options, project);
	expect(plan.writes).toEqual([
		{
			file: options.file,
			kind: "modify",
			content: ORIGINAL.replace(
				'import { useToast as toast, other } from "./legacy";',
				'import { other } from "./legacy";\nimport { useAdminToast as toast } from "./adapter";'
			),
		},
	]);
	expect(plan.evidence).toEqual({
		before: 1,
		after: 0,
		references: [{ file: options.file, line: 2, column: 48 }],
		affectedTestsAndStories: [
			path.join(directory, "__tests__/screen.test.ts"),
			path.join(directory, "screen.stories.ts"),
		],
	});
	expect(await Bun.file(options.file).text()).toBe(ORIGINAL);
});

test("rejects missing target exports, incompatible call shapes and ambiguous import aliases", async () => {
	const { project, options } = await setup();
	expect(() =>
		planRefactorSubstitution({ ...options, toName: "absent" }, project)
	).toThrow("Cannot prove the import absent");
	expect(() =>
		planRefactorSubstitution({ ...options, toName: "unsupported" }, project)
	).toThrow("call contract");
	const overlay = new Map([
		[
			options.file,
			ORIGINAL.replace(
				"useToast as toast,",
				"useToast as toast, useToast as otherToast,"
			),
		],
	]);
	expect(() => planRefactorSubstitution(options, project, overlay)).toThrow(
		"exactly one"
	);
	const plan = planRefactorSubstitution(
		{ ...options, localName: "toast" },
		project,
		overlay
	);
	expect(plan.writes[0]?.content).toContain("useToast as otherToast");
});

test("preserves type-only bindings and resolves a destination supplied by an earlier batch step", async () => {
	const source =
		'import type { ToastOptions } from "./legacy";\nexport const settings: ToastOptions = { message: "hi" };\n';
	const { directory, project, options } = await setup(source);
	const virtualFile = path.join(directory, "support/new.ts");
	const plan = planRefactorSubstitution(
		{
			...options,
			fromName: "ToastOptions",
			toModule: "./support/new",
			toName: "AdminToastOptions",
		},
		project,
		new Map([
			[virtualFile, "export type AdminToastOptions = { message: string };\n"],
		])
	);
	expect(plan.writes[0]?.content).toBe(
		source.replace(
			'ToastOptions } from "./legacy"',
			'AdminToastOptions as ToastOptions } from "./support/new"'
		)
	);
	expect(await Bun.file(virtualFile).exists()).toBe(false);
});

test("refuses namespace and side-effect imports with no named binding", async () => {
	const { project, options } = await setup(
		'import * as legacy from "./legacy";\nimport "./legacy";\n'
	);
	expect(() => planRefactorSubstitution(options, project)).toThrow(
		"exactly one static named import"
	);
});

test("resolves workspace test and story references through their own projects", async () => {
	const config = (paths?: Record<string, string[]>) =>
		JSON.stringify({
			compilerOptions: {
				module: "ESNext",
				moduleResolution: "Bundler",
				strict: true,
				types: [],
				paths,
			},
			include: ["*.ts"],
		});
	const directory = await makeFixture(
		"refactor-substitution-workspace",
		{
			"app/tsconfig.json": config(),
			"app/screen.ts":
				'import { useToast } from "./legacy";\nexport const show = useToast;\n',
			"app/legacy.ts": "export function useToast() { return 1; }\n",
			"app/adapter.ts": "export function useAdminToast() { return 2; }\n",
			"storybook/tsconfig.json": config({
				"@demo/legacy": ["../app/legacy.ts"],
			}),
			"storybook/screen.stories.ts":
				'export { useToast } from "@demo/legacy";\n',
			"other/tsconfig.json": config({ "@demo/legacy": ["./other.ts"] }),
			"other/other.ts": "export function useToast() { return 3; }\n",
			"other/no-match.test.ts": 'export { useToast } from "@demo/legacy";\n',
			"broken/tsconfig.json": "{ invalid",
			"broken/unknown.test.ts": 'export { useToast } from "../app/legacy";\n',
		},
		{ outsideRepo: true }
	);
	const project = loadProject(path.join(directory, "app/tsconfig.json"));
	const options = {
		file: path.join(directory, "app/screen.ts"),
		fromModule: "./legacy",
		fromName: "useToast",
		toModule: "./adapter",
		toName: "useAdminToast",
	};
	expect(
		planRefactorSubstitution(options, project).evidence.affectedTestsAndStories
	).toEqual([]);
	const { evidence } = planRefactorSubstitution(
		options,
		project,
		new Map(),
		directory
	);
	expect(evidence.affectedTestsAndStories).toEqual([
		path.join(directory, "storybook/screen.stories.ts"),
	]);
	expect(evidence.coverageLimits).toEqual([
		{
			file: path.join(directory, "broken/unknown.test.ts"),
			reason: expect.stringContaining("Could not load"),
		},
	]);
});
