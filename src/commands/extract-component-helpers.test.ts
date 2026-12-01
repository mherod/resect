import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { extractComponentTool } from "../mcp-tools/read-only.ts";
import {
	createProjectFixtures,
	parseMcpTextPayload,
} from "./__test-helpers.ts";
import {
	analyzeExtractComponentFreeVariables,
	buildExtractComponentModule,
	executeExtractComponent,
} from "./extract-component.ts";

const makeProject = createProjectFixtures();

async function helperFixture(
	source: string,
	files: Record<string, string> = {}
) {
	const project = await makeProject({
		name: "extract-component-helpers",
		outsideRepo: true,
		tsconfig: {
			compilerOptions: {
				jsx: "preserve",
				strict: true,
				noEmit: true,
				skipLibCheck: true,
				module: "esnext",
				moduleResolution: "bundler",
				target: "esnext",
			},
			include: ["*.ts", "*.tsx"],
		},
		files: {
			"globals.d.ts": `declare namespace JSX {
	interface IntrinsicElements { [name: string]: unknown; }
	interface Element {}
}
`,
			"Widget.tsx": source,
			...files,
		},
	});
	return {
		...project,
		options: {
			file: project.path("Widget.tsx"),
			selector: "li",
			newFile: project.path("WidgetItem.tsx"),
		},
	};
}

const FUNCTION_HELPER = `function formatItem(value: string): string {
	return value.toUpperCase();
}`;

test.each([
	FUNCTION_HELPER,
	"const formatItem = (value: string): string => value.toUpperCase();",
	"const formatItem = function (value: string): string { return value.toUpperCase(); };",
	"const { formatItem } = { formatItem: (value: string): string => value.toUpperCase() };",
])("captures a module helper as a typed prop: %s", async (helper) => {
	const fixture = await helperFixture(`${helper}
export function Widget({ value }: { value: string }) {
	return <ul><li>{formatItem(value)}</li></ul>;
}
`);
	const report = analyzeExtractComponentFreeVariables(fixture.options);
	expect(report).toEqual({
		propCandidates: [
			{ name: "formatItem", type: "(value: string) => string" },
			{ name: "value", type: "string" },
		],
		unliftableHooks: [],
		blocked: false,
	});
	const result = await executeExtractComponent(fixture.options);
	expect(result.success).toBe(true);
	expect(result.typecheck).toMatchObject({
		errorsBefore: [],
		errorsAfter: [],
		verificationIncomplete: false,
	});
	expect(result.callSite).toBe(
		"<WidgetItem formatItem={formatItem} value={value} />"
	);
	expect(await Bun.file(fixture.options.file).text()).toContain(helper);
	expect(await Bun.file(fixture.options.newFile).text()).toContain(
		"formatItem: (value: string) => string;"
	);
});

test("preview and apply preserve helper identity, reuse and rendered behavior", async () => {
	const source = `${FUNCTION_HELPER}
export function Widget({ value }: { value: string }) {
	return <ul><li>{formatItem(value)}</li><span>{formatItem(value)}</span></ul>;
}
`;
	const fixture = await helperFixture(source);
	const preview = await executeExtractComponent({
		...fixture.options,
		dryRun: true,
	});
	const cli = await fixture.runJson<{ generatedModule: string }>([
		"extract-component",
		fixture.options.file,
		"li",
		fixture.options.newFile,
		"--dry-run",
		"--json",
	]);
	const mcp = parseMcpTextPayload<{ generatedModule: string }>(
		await extractComponentTool(
			fixture.options.file,
			"li",
			fixture.options.newFile
		)
	);
	const codegen = buildExtractComponentModule(fixture.options);
	expect(cli.generatedModule).toBe(codegen.moduleText);
	expect(mcp.generatedModule).toBe(codegen.moduleText);
	expect(await Bun.file(fixture.options.file).text()).toBe(source);
	expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);

	const applied = await executeExtractComponent(fixture.options);
	expect(applied.success).toBe(true);
	expect(applied.writes).toEqual(preview.writes);
	for (const write of preview.writes) {
		expect(await Bun.file(write.file).text()).toBe(write.content);
	}
	const rewritten = await Bun.file(fixture.options.file).text();
	expect(rewritten).toContain(FUNCTION_HELPER);
	expect(rewritten).toContain("<span>{formatItem(value)}</span>");
	expect(codegen.moduleText).not.toContain("toUpperCase");
	expect(rewritten).not.toContain("export function formatItem");

	// Execute the actual rewritten call site with a tiny JSX element factory.
	// Keeping elements unevaluated lets us compare the helper passed on two
	// renders, then invoke the extracted component and the remaining consumer.
	for (const write of applied.writes) {
		const output = ts.transpileModule(write.content, {
			compilerOptions: {
				jsx: ts.JsxEmit.React,
				jsxFactory: "globalThis.element",
				module: ts.ModuleKind.ESNext,
				target: ts.ScriptTarget.ESNext,
			},
		}).outputText;
		await Bun.write(
			fixture.path(`runtime/${path.basename(write.file, ".tsx")}.js`),
			output
		);
	}
	await Bun.write(
		fixture.path("runtime/check.js"),
		`import { Widget } from "./Widget.js";
globalThis.element = (type, props, ...children) => ({ type, props, children });
const first = Widget({ value: "hello" });
const second = Widget({ value: "world" });
const item = first.children[0];
const nextItem = second.children[0];
console.log(JSON.stringify({
	sameHelper: item.props.formatItem === nextItem.props.formatItem,
	extracted: item.type(item.props).children[0],
	remaining: first.children[1].children[0],
}));
`
	);
	const proc = Bun.spawn(["bun", fixture.path("runtime/check.js")], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
	expect(JSON.parse(stdout)).toEqual({
		sameHelper: true,
		extracted: "HELLO",
		remaining: "HELLO",
	});
});

test("captures shorthand and repeated helpers alongside imported helpers", async () => {
	const fixture = await helperFixture(
		`import { decorate } from "./decorate";
${FUNCTION_HELPER}
export function Widget({ value }: { value: string }) {
	return <li data-helpers={{ formatItem }}>{decorate(({ formatItem }).formatItem(value))}</li>;
}
`,
		{
			"decorate.ts":
				"export const decorate = (value: string) => value.toLowerCase();",
		}
	);
	const codegen = buildExtractComponentModule(fixture.options);
	expect(codegen.props).toEqual([
		{ name: "formatItem", type: "(value: string) => string" },
		{ name: "value", type: "string" },
	]);
	expect(codegen.moduleText).toContain(
		'import { decorate } from "./decorate";'
	);
	expect((await executeExtractComponent(fixture.options)).success).toBe(true);
});

test("uses the shadowing helper and ignores helpers bound inside the selection", async () => {
	const fixture = await helperFixture(`${FUNCTION_HELPER}
export function Widget({ value }: { value: number }) {
	const formatItem = (item: number) => item.toFixed(2);
	return <li>{formatItem(value)}{["inner"].map((formatItem) => <b>{formatItem}</b>)}</li>;
}
`);
	expect(
		analyzeExtractComponentFreeVariables(fixture.options).propCandidates
	).toEqual([
		{ name: "formatItem", type: "(item: number) => string" },
		{ name: "value", type: "number" },
	]);
	expect((await executeExtractComponent(fixture.options)).success).toBe(true);
});

test("does not capture subtree-bound helpers or ambient globals", async () => {
	const fixture = await helperFixture(`${FUNCTION_HELPER}
export function Widget() {
	return <li>{(() => {
		const formatItem = (value: number) => String(value);
		return formatItem(42);
	})()}</li>;
}
`);
	expect(
		analyzeExtractComponentFreeVariables(fixture.options).propCandidates
	).toEqual([]);
	const result = await executeExtractComponent(fixture.options);
	expect(result.success).toBe(true);
	expect(result.callSite).toBe("<WidgetItem />");
});

test("refuses a generated component name that collides with a source helper", async () => {
	const source = `function WidgetItem(value: string) { return value.toUpperCase(); }
export function Widget({ value }: { value: string }) {
	return <li>{WidgetItem(value)}</li>;
}
`;
	const fixture = await helperFixture(source);
	const result = await executeExtractComponent(fixture.options);
	expect(result.success).toBe(false);
	expect(result.conflict).toContain('"WidgetItem" is already declared');
	expect(result.modifiedFiles).toEqual([]);
	expect(await Bun.file(fixture.options.file).text()).toBe(source);
	expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);
});

test("rolls back when a captured helper signature exposes a private type", async () => {
	const source = `interface PrivateItem { label: string; }
function createItem(value: string): PrivateItem { return { label: value }; }
export function Widget({ value }: { value: string }) {
	return <li>{createItem(value).label}</li>;
}
`;
	const fixture = await helperFixture(source);
	const result = await executeExtractComponent(fixture.options);
	expect(result.success).toBe(false);
	expect(result.rolledBack).toBe(true);
	expect(result.typecheck?.errorsBefore).toEqual([]);
	expect(result.errors.join("\n")).toContain("Cannot find name 'PrivateItem'");
	expect(await Bun.file(fixture.options.file).text()).toBe(source);
	expect(await Bun.file(fixture.options.newFile).exists()).toBe(false);
});
