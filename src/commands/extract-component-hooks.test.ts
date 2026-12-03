import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { readOperationJournal, undoJournalOperation } from "../core/journal.ts";
import {
	analyzeExtractComponentFreeVariables,
	buildExtractComponentModule,
	type ExtractComponentApplyResult,
	type ExtractComponentPreview,
	executeExtractComponent,
	previewExtractComponent,
} from "../index.ts";
import { extractComponentTool } from "../mcp-tools/read-only.ts";
import { makeProject, parseMcpTextPayload } from "./__test-helpers.ts";
import { extractionFixture } from "./extraction-test-helpers.ts";

const HOOKS = `let state: number | undefined;
let calls: string[] = [];
export function beginRender() { calls = []; }
export function hookCalls() { return [...calls]; }
export function useState(initial: number): [number, (next: number) => void] {
	calls.push("useState");
	state ??= initial;
	return [state, (next) => { state = next; }];
}
export function useMemo<T>(calculate: () => T, dependencies: unknown[]): T {
	calls.push("useMemo");
	return calculate();
}
export function useCallback<T>(callback: T, dependencies: unknown[]): T {
	calls.push("useCallback");
	return callback;
}
export function use<T>(value: T): T { return value; }
`;

const PARENT_HOOKS = `	const [count, setCount] = useState(0);
	const doubled = useMemo(() => count * 2, [count]);
	const increment = useCallback(() => setCount(count + 1), [count]);
	const unused = useMemo(() => 99, []);`;

const COUNTER = `import { useState, useMemo, useCallback } from "./hooks";
export function Card({ label }: { label: string }) {
${PARENT_HOOKS}
	return <main><aside data-label={label}><button onClick={() => setCount(count + 1)} onDoubleClick={increment}>{count}:{doubled}</button></aside><span>{count}</span></main>;
}
`;

async function hookFixture(
	source = COUNTER,
	files: Record<string, string> = {}
) {
	const fixture = await extractionFixture("component", {
		files: { "Card.tsx": source, "hooks.ts": HOOKS, ...files },
	});
	return {
		...fixture,
		options: {
			file: fixture.path("Card.tsx"),
			selector: "aside",
			newFile: fixture.path(fixture.target),
		},
	};
}

test("captures referenced parent state, setters, memo and callback values as typed props", async () => {
	const fixture = await hookFixture();
	const classification = analyzeExtractComponentFreeVariables(fixture.options);
	expect(classification.blocked).toBe(false);
	expect(classification.unliftableHooks).toEqual([]);
	expect(classification.propCandidates).toEqual([
		{ name: "label", type: "string" },
		{ name: "setCount", type: "(next: number) => void" },
		{ name: "count", type: "number" },
		{ name: "increment", type: "() => void" },
		{ name: "doubled", type: "number" },
	]);
	const preview = previewExtractComponent(fixture.options);
	expect(preview.writes).toHaveLength(2);
	expect(await Bun.file(fixture.options.file).text()).toBe(COUNTER);
	expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	const applied = await executeExtractComponent({
		...fixture.options,
		journal: true,
	});
	expect(applied.success).toBe(true);
	expect(applied.typecheck?.newErrors).toEqual([]);
	expect(applied.writes).toEqual(preview.writes);
	expect(applied.journalEntryId).toBeDefined();
	const rewritten = await Bun.file(fixture.options.file).text();
	expect(rewritten).toContain(PARENT_HOOKS);
	expect(rewritten).toContain("<span>{count}</span>");
	const generated = await Bun.file(fixture.options.newFile).text();
	expect(generated).not.toContain("unused");
	expect(generated).not.toContain("useState");
	await undoJournalOperation(fixture.dir);
	expect(await Bun.file(fixture.options.file).text()).toBe(COUNTER);
	expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);
});

test("preserves imported hook-value types and shadowed callback bindings", async () => {
	const source = `import { useMemo } from "./hooks";
import type { Item as ViewItem } from "./types";
export function Card({ rows }: { rows: ViewItem[] }) {
	const selected = useMemo<ViewItem>(() => ({ label: "outer" }), []);
	return <aside>{selected.label}{rows.map((selected) => <span>{selected.label}</span>)}</aside>;
}
`;
	const fixture = await hookFixture(source, {
		"types.ts": "export interface Item { label: string; }\n",
	});
	const classification = analyzeExtractComponentFreeVariables(fixture.options);
	expect(classification.blocked).toBe(false);
	expect(classification.propCandidates).toEqual([
		{ name: "selected", type: "ViewItem" },
		{ name: "rows", type: "ViewItem[]" },
	]);
	const codegen = buildExtractComponentModule(fixture.options);
	expect(codegen.moduleText).toContain(
		'import type { Item as ViewItem } from "./types";'
	);
	expect(codegen.moduleText).toContain(
		"rows.map((selected) => <span>{selected.label}</span>)"
	);
	expect(codegen.moduleText).not.toContain(": any");
	const applied = await executeExtractComponent(fixture.options);
	expect(applied.success).toBe(true);
	expect(applied.typecheck?.errorsBefore).toEqual([]);
	expect(applied.typecheck?.errorsAfter).toEqual([]);
});

test("retains imported generic setter types and functional state updates", async () => {
	const source = `import { useState, type Dispatch, type SetStateAction } from "./state";
export function Card() {
	const [count, setCount]: [number, Dispatch<SetStateAction<number>>] = useState(0);
	return <aside onClick={() => setCount((previous) => previous + 1)}>{count}</aside>;
}
`;
	const fixture = await hookFixture(source, {
		"state.ts": `export type SetStateAction<T> = T | ((previous: T) => T);
export type Dispatch<T> = (value: T) => void;
export function useState<T>(initial: T): [T, Dispatch<SetStateAction<T>>] {
	return [initial, () => undefined];
}
`,
	});
	const preview = previewExtractComponent(fixture.options);
	expect(preview.classification?.propCandidates).toEqual([
		{ name: "setCount", type: "Dispatch<SetStateAction<number>>" },
		{ name: "count", type: "number" },
	]);
	expect(preview.generatedModule).toContain(
		'import type { Dispatch, SetStateAction } from "./state";'
	);
	expect(preview.generatedModule).not.toContain(": any");
	const result = await executeExtractComponent(fixture.options);
	expect(result.success).toBe(true);
	expect(result.typecheck?.errorsBefore).toEqual([]);
	expect(result.typecheck?.errorsAfter).toEqual([]);
	expect(await Bun.file(fixture.options.file).text()).toContain(
		"const [count, setCount]: [number, Dispatch<SetStateAction<number>>] = useState(0);"
	);
});

const UNSAFE_CALLS = [
	[
		"direct",
		'import { useMemo } from "./hooks";',
		"",
		"useMemo(() => 1, [])",
		"useMemo",
	],
	[
		"import alias",
		'import { useMemo as calculate } from "./hooks";',
		"",
		"calculate(() => 1, [])",
		"useMemo",
	],
	[
		"namespace",
		'import * as React from "./hooks";',
		"",
		"React.useMemo(() => 1, [])",
		"useMemo",
	],
	[
		"literal member",
		'import * as React from "./hooks";',
		"",
		'React["useMemo"](() => 1, [])',
		"useMemo",
	],
	[
		"call member",
		'import { useMemo } from "./hooks";',
		"",
		"useMemo.call(undefined, () => 1, [])",
		"useMemo",
	],
	[
		"apply member",
		'import { useMemo } from "./hooks";',
		"",
		"useMemo.apply(undefined, [() => 1, []])",
		"useMemo",
	],
	[
		"local alias",
		'import { useMemo } from "./hooks";',
		"const calculate = useMemo;",
		"calculate(() => 1, [])",
		"useMemo",
	],
	[
		"local alias call",
		'import { useMemo } from "./hooks";',
		"const calculate = useMemo;",
		"calculate.call(undefined, () => 1, [])",
		"useMemo",
	],
	[
		"local alias apply",
		'import { useMemo } from "./hooks";',
		"const calculate = useMemo;",
		"calculate.apply(undefined, [() => 1, []])",
		"useMemo",
	],
	[
		"destructured alias",
		'import * as React from "./hooks";',
		"const { useMemo: calculate } = React;",
		"calculate(() => 1, [])",
		"useMemo",
	],
	[
		"nested callback",
		'import { useMemo } from "./hooks";',
		"",
		"[1].map(() => useMemo(() => 1, []))",
		"useMemo",
	],
	["use", 'import { use } from "./hooks";', "", "use(1)", "use"],
] as const;

test("captures hook values from a nested parent callback selection", async () => {
	const source = `import { useState } from "./hooks";
export function Card({ rows }: { rows: number[] }) {
	const [count, setCount] = useState(0);
	return <main>{rows.map((row) => <aside onClick={() => setCount(count + row)}>{count}</aside>)}</main>;
}
`;
	const fixture = await hookFixture(source);
	const report = analyzeExtractComponentFreeVariables(fixture.options);
	expect(report.blocked).toBe(false);
	expect(report.propCandidates).toEqual([
		{ name: "setCount", type: "(next: number) => void" },
		{ name: "count", type: "number" },
		{ name: "row", type: "number" },
	]);
	const applied = await executeExtractComponent(fixture.options);
	expect(applied.success).toBe(true);
	expect(applied.typecheck?.errorsAfter).toEqual([]);
	expect(await Bun.file(fixture.options.file).text()).toContain(
		"const [count, setCount] = useState(0);"
	);
});

test("a shadowed imported hook alias resolves to the ordinary callback symbol", async () => {
	const fixture =
		await hookFixture(`import { useMemo as calculate } from "./hooks";
export function Card({ calculate }: { calculate: () => number }) {
	return <aside>{calculate()}</aside>;
}
`);
	const report = analyzeExtractComponentFreeVariables(fixture.options);
	expect(report.blocked).toBe(false);
	expect(report.propCandidates).toEqual([
		{ name: "calculate", type: "() => number" },
	]);
	expect((await executeExtractComponent(fixture.options)).success).toBe(true);
});

for (const [
	label,
	imports,
	declarations,
	expression,
	hookName,
] of UNSAFE_CALLS) {
	test(`refuses a selected ${label} hook call before writes, including force`, async () => {
		const source = `${imports}\nexport function Card() { ${declarations} return <aside>{${expression}}</aside>; }\n`;
		const fixture = await hookFixture(source);
		const preview = previewExtractComponent(fixture.options);
		expect(preview.classification?.blocked).toBe(true);
		expect(
			preview.classification?.unliftableHooks.map((hook) => hook.derivedFrom)
		).toContain(hookName);
		expect(preview.generatedModule).toBeNull();
		expect(preview.writes).toEqual([]);
		for (const force of [false, true]) {
			const result = await executeExtractComponent({
				...fixture.options,
				force,
				journal: true,
			});
			expect(result.blocked).toBe(true);
			expect(result.success).toBe(false);
			expect(result.modifiedFiles).toEqual([]);
			expect(result.errors.join(" ")).toContain("hook invocation");
			expect(result.errors.join(" ")).toContain(hookName);
		}
		expect(await Bun.file(fixture.options.file).text()).toBe(source);
		expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}

async function executeCounter(files: Record<string, string>): Promise<unknown> {
	const runtimeFiles: Record<string, string> = {};
	for (const [file, content] of Object.entries(files)) {
		if (!(file.endsWith(".ts") || file.endsWith(".tsx"))) {
			continue;
		}
		if (file.endsWith(".d.ts")) {
			continue;
		}
		runtimeFiles[`${path.basename(file, path.extname(file))}.js`] =
			ts.transpileModule(content, {
				compilerOptions: {
					jsx: ts.JsxEmit.React,
					jsxFactory: "globalThis.element",
					module: ts.ModuleKind.ESNext,
					target: ts.ScriptTarget.ESNext,
				},
			}).outputText;
	}
	runtimeFiles["check.js"] = `import { Card } from "./Card.js";
import { beginRender, hookCalls } from "./hooks.js";
globalThis.element = (type, props, ...children) => ({ type, props: props ?? {}, children });
function render() {
	beginRender();
	const parent = Card({ label: "counter" });
	const first = parent.children[0];
	const aside = typeof first.type === "function" ? first.type(first.props) : first;
	return { parent, button: aside.children[0], hooks: hookCalls() };
}
const before = render();
before.button.props.onClick();
const afterSetter = render();
afterSetter.button.props.onDoubleClick();
const afterCallback = render();
console.log(JSON.stringify({
	initial: before.button.children[0],
	afterSetter: afterSetter.button.children[0],
	afterCallback: afterCallback.button.children[0],
	remainingParent: afterCallback.parent.children[1].children[0],
	hooks: [before.hooks, afterSetter.hooks, afterCallback.hooks],
}));
`;
	const runtime = await makeProject({
		name: "extracted-hook-runtime",
		outsideRepo: true,
		files: runtimeFiles,
	});
	const child = Bun.spawn(["bun", runtime.path("check.js")], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (exitCode !== 0 || stderr !== "") {
		throw new Error(`Counter runtime failed (${exitCode}): ${stderr}`);
	}
	const result: unknown = JSON.parse(stdout);
	return result;
}

test("the extracted event handlers update the original parent state with unchanged hook order", async () => {
	const fixture = await hookFixture();
	const applied = await executeExtractComponent(fixture.options);
	expect(applied.success).toBe(true);
	const rewritten = { ...fixture.files };
	for (const write of applied.writes) {
		rewritten[path.basename(write.file)] = write.content;
	}
	const before = await executeCounter(fixture.files);
	const after = await executeCounter(rewritten);
	const order = ["useState", "useMemo", "useCallback", "useMemo"];
	expect(before).toEqual({
		initial: 0,
		afterSetter: 1,
		afterCallback: 2,
		remainingParent: 2,
		hooks: [order, order, order],
	});
	expect(after).toEqual(before);
});

const CLI_OPTIONS = {
	env: {
		PATH: `${path.resolve(import.meta.dir, "../../node_modules/.bin")}${path.delimiter}${process.env.PATH ?? ""}`,
	},
};

for (const surface of ["CLI", "MCP"] as const) {
	test(`${surface} passes hook values through exact preview, apply and undo`, async () => {
		const fixture = await hookFixture();
		const libraryPreview = previewExtractComponent(fixture.options);
		const preview =
			surface === "CLI"
				? await fixture.runJson<ExtractComponentPreview>(
						[...fixture.cliArgs, "--dry-run", "--journal", "--json"],
						CLI_OPTIONS
					)
				: parseMcpTextPayload<ExtractComponentPreview>(
						await extractComponentTool(
							fixture.options.file,
							"aside",
							fixture.options.newFile,
							{ journal: true }
						)
					);
		expect(preview.classification?.blocked).toBe(false);
		expect(preview.writes).toEqual(libraryPreview.writes);
		expect(await Bun.file(fixture.options.file).text()).toBe(COUNTER);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
		const applied =
			surface === "CLI"
				? await fixture.runJson<ExtractComponentApplyResult>(
						[...fixture.cliArgs, "--journal", "--json"],
						CLI_OPTIONS
					)
				: parseMcpTextPayload<{ result: ExtractComponentApplyResult }>(
						await extractComponentTool(
							fixture.options.file,
							"aside",
							fixture.options.newFile,
							{ dryRun: false, journal: true }
						)
					).result;
		expect(applied.success).toBe(true);
		expect(applied.journalEntryId).toBeDefined();
		expect(applied.writes).toEqual(libraryPreview.writes);
		await undoJournalOperation(fixture.dir);
		expect(await Bun.file(fixture.options.file).text()).toBe(COUNTER);
		expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);
	});

	test(`${surface} refuses moving a hook invocation even when forced`, async () => {
		const source =
			'import { useMemo as calculate } from "./hooks";\nexport function Card() { return <aside>{calculate(() => 1, [])}</aside>; }\n';
		const fixture = await hookFixture(source);
		let result: ExtractComponentApplyResult;
		if (surface === "CLI") {
			const cli = await fixture.run(
				[...fixture.cliArgs, "--force", "--journal", "--json"],
				CLI_OPTIONS
			);
			expect(cli.exitCode).toBe(1);
			result = JSON.parse(cli.stdout) as ExtractComponentApplyResult;
		} else {
			result = parseMcpTextPayload<{ result: ExtractComponentApplyResult }>(
				await extractComponentTool(
					fixture.options.file,
					"aside",
					fixture.options.newFile,
					{ dryRun: false, force: true, journal: true }
				)
			).result;
		}
		expect(result).toMatchObject({
			success: false,
			blocked: true,
			writes: [],
			modifiedFiles: [],
		});
		expect(result.errors.join(" ")).toContain("hook invocation");
		expect(await Bun.file(fixture.options.file).text()).toBe(source);
		expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);
		expect((await readOperationJournal(fixture.dir)).entries).toEqual([]);
	});
}
