import { describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import ts from "typescript";
import { MutationExecutionError } from "../core/mutation-pipeline.ts";
import { createSourceFileFromText } from "../core/source-file.ts";
import {
	analyzeExtractComponentFreeVariables,
	buildExtractComponentModule,
	type ExtractComponentApplyResult,
	executeExtractComponent,
} from "../index.ts";
import { bunRuntime, setRuntime } from "../runtime/index.ts";
import { captureOutput, cleanup, makeFixture, runCli } from "./__test-helpers";
import {
	classifyFreeVariables,
	componentNamesFromNewFile,
	extractComponentCommand,
	generateComponentModule,
	type LocatedJsxNode,
	locateExtractComponentTarget,
	locateJsxNode,
	parseSelector,
	resolveJsxTsNode,
	toPascalCase,
} from "./extract-component.ts";
import { prepareExtractComponent } from "./extract-component-analyze.ts";
import { executePreparedExtractComponent } from "./extract-component-apply.ts";

const SAMPLE = `export function App() {
	const title = "hi";
	return (
		<div className="root">
			<Card title={title}>
				<span>body</span>
			</Card>
			<Footer />
		</div>
	);
}
`;

function parse(text = SAMPLE) {
	return createSourceFileFromText("sample.tsx", text);
}

describe("parseSelector", () => {
	test("parses an L-prefixed line range", () => {
		expect(parseSelector("L12-40")).toEqual({
			type: "range",
			start: 12,
			end: 40,
		});
	});

	test("parses a bare line range", () => {
		expect(parseSelector("3-9")).toEqual({ type: "range", start: 3, end: 9 });
	});

	test("treats a tag name as a name selector", () => {
		expect(parseSelector("Card")).toEqual({ type: "name", name: "Card" });
	});

	test("rejects an empty selector", () => {
		expect(() => parseSelector("   ")).toThrow(/must not be empty/);
	});

	test("rejects an inverted line range", () => {
		expect(() => parseSelector("L40-12")).toThrow(/must not exceed end/);
	});
});

describe("locateJsxNode — name selector", () => {
	test("locates a named element with children", () => {
		const node = locateJsxNode(parse(), "Card");
		expect(node.kind).toBe("element");
		expect(node.tagName).toBe("Card");
		expect(node.startLine).toBe(5);
	});

	test("locates a self-closing element", () => {
		const node = locateJsxNode(parse(), "Footer");
		expect(node.kind).toBe("self-closing");
		expect(node.tagName).toBe("Footer");
	});

	test("throws when no element matches the name", () => {
		expect(() => locateJsxNode(parse(), "Nope")).toThrow(
			/No JSX element named/
		);
	});

	test("throws an ambiguous error when a name matches twice", () => {
		const text = `export const A = () => (
	<div>
		<Card a={1} />
		<Card a={2} />
	</div>
);
`;
		expect(() => locateJsxNode(parse(text), "Card")).toThrow(
			/ambiguous — 2 matches/
		);
	});
});

describe("locateJsxNode — line-range selector", () => {
	test("selects the outermost node fully contained in the range", () => {
		// Lines 4-9 wrap the whole <div> subtree.
		const node = locateJsxNode(parse(), "L4-9");
		expect(node.kind).toBe("element");
		expect(node.tagName).toBe("div");
		expect(node.startLine).toBe(4);
	});

	test("selects an inner node when the range only covers it", () => {
		// Line 6 is just <span>body</span>.
		const node = locateJsxNode(parse(), "6-6");
		expect(node.tagName).toBe("span");
	});

	test("locates a fragment subtree", () => {
		const text = `export const F = () => (
	<>
		<a href="/">home</a>
	</>
);
`;
		const node: LocatedJsxNode = locateJsxNode(parse(text), "2-4");
		expect(node.kind).toBe("fragment");
		expect(node.tagName).toBeNull();
	});

	test("throws when nothing is contained in the range", () => {
		expect(() => locateJsxNode(parse(), "1-1")).toThrow(
			/No JSX element fully contained/
		);
	});

	test("throws when the file has no JSX at all", () => {
		const node = parse("export const x = 1;\n");
		expect(() => locateJsxNode(node, "Card")).toThrow(/No JSX elements found/);
	});
});

describe("locateExtractComponentTarget", () => {
	test("reads a file from disk and reports the located node", async () => {
		const dir = await makeFixture(
			"extract-locate",
			{ "App.tsx": SAMPLE },
			{ outsideRepo: true }
		);
		try {
			const file = path.join(dir, "App.tsx");
			const report = locateExtractComponentTarget(file, "Card", "Card.tsx");
			expect(report.file).toBe(file);
			expect(report.newFile).toBe("Card.tsx");
			expect(report.located.tagName).toBe("Card");
		} finally {
			await cleanup(dir);
		}
	});

	test("rejects an empty destination", async () => {
		const dir = await makeFixture(
			"extract-locate-empty",
			{ "App.tsx": SAMPLE },
			{ outsideRepo: true }
		);
		try {
			const file = path.join(dir, "App.tsx");
			expect(() => locateExtractComponentTarget(file, "Card", "  ")).toThrow(
				/must not be empty/
			);
		} finally {
			await cleanup(dir);
		}
	});

	test("throws when the file cannot be parsed/read", () => {
		expect(() =>
			locateExtractComponentTarget("/no/such/file-xyz.tsx", "Card", "Card.tsx")
		).toThrow(/Could not parse file/);
	});
});

/**
 * Build an in-memory, type-bound program for a single `.tsx` source so the
 * checker-based classifier can be exercised without disk fixtures. The source
 * file is genuinely bound (parent pointers + a working checker), which is what
 * symbol-identity resolution requires.
 */
function buildProgram(text: string): {
	sourceFile: ts.SourceFile;
	checker: ts.TypeChecker;
} {
	const fileName = "sample.tsx";
	const options: ts.CompilerOptions = {
		jsx: ts.JsxEmit.ReactJSX,
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		strict: true,
		noEmit: true,
		skipLibCheck: true,
	};
	const host = ts.createCompilerHost(options);
	const originalGetSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (name, langVersion, onError, shouldCreate) => {
		if (name === fileName) {
			return ts.createSourceFile(
				name,
				text,
				ts.ScriptTarget.ESNext,
				true,
				ts.ScriptKind.TSX
			);
		}
		return originalGetSourceFile(name, langVersion, onError, shouldCreate);
	};
	const originalReadFile = host.readFile.bind(host);
	host.readFile = (name) => (name === fileName ? text : originalReadFile(name));
	const originalFileExists = host.fileExists.bind(host);
	host.fileExists = (name) => name === fileName || originalFileExists(name);
	const program = ts.createProgram([fileName], options, host);
	const sourceFile = program.getSourceFile(fileName);
	if (!sourceFile) {
		throw new Error("Failed to build in-memory program");
	}
	return { sourceFile, checker: program.getTypeChecker() };
}

function classify(text: string, selector: string) {
	const { sourceFile, checker } = buildProgram(text);
	const node = resolveJsxTsNode(sourceFile, selector);
	return classifyFreeVariables(node, sourceFile, checker);
}

describe("classifyFreeVariables — prop candidates", () => {
	test("collects a free param referenced in the subtree with its type", () => {
		const text = `function Greeting({ name }: { name: string }) {
	return <h1>Hello {name}</h1>;
}
`;
		const report = classify(text, "h1");
		expect(report.propCandidates).toEqual([{ name: "name", type: "string" }]);
		expect(report.unliftableHooks).toEqual([]);
		expect(report.blocked).toBe(false);
	});

	test("captures a destructured object-prop's resolved type", () => {
		const text = `function Profile({ user }: { user: { name: string } }) {
	return <div>{user.name}</div>;
}
`;
		const report = classify(text, "div");
		expect(report.propCandidates).toHaveLength(1);
		const [prop] = report.propCandidates;
		expect(prop?.name).toBe("user");
		expect(prop?.type).toContain("name");
		expect(report.blocked).toBe(false);
	});

	test("a member name is not surfaced as a free variable", () => {
		const text = `function Profile({ user }: { user: { name: string } }) {
	return <div>{user.name}</div>;
}
`;
		const report = classify(text, "div");
		expect(report.propCandidates.map((p) => p.name)).not.toContain("name");
	});
});

describe("classifyFreeVariables — parent hook props", () => {
	test("captures referenced parent state and its setter as typed props", () => {
		const text = `declare function useState<T>(init: T): [T, (next: T) => void];
function Counter() {
	const [count, setCount] = useState(0);
	return <button onClick={() => setCount(count + 1)}>{count}</button>;
}
`;
		const report = classify(text, "button");
		expect(report.propCandidates).toEqual([
			{ name: "setCount", type: "(next: number) => void" },
			{ name: "count", type: "number" },
		]);
		expect(report.unliftableHooks).toEqual([]);
		expect(report.blocked).toBe(false);
	});
});

describe("classifyFreeVariables — shadowing", () => {
	test("resolves to the inner binding, surfacing no false prop", () => {
		const text = `function List({ rows }: { rows: string[] }) {
	const label = "outer";
	return (
		<ul>
			{rows.map((label) => (
				<li>{label}</li>
			))}
		</ul>
	);
}
`;
		const report = classify(text, "ul");
		const propNames = report.propCandidates.map((p) => p.name);
		// `rows` is the genuine free variable; the inner `label` map param shadows
		// the outer `const label`, and is declared inside the subtree → bound.
		expect(propNames).toContain("rows");
		expect(propNames).not.toContain("label");
		expect(report.unliftableHooks).toEqual([]);
		expect(report.blocked).toBe(false);
	});
});

function generate(text: string, selector: string, newFile: string) {
	const { sourceFile, checker } = buildProgram(text);
	const jsxNode = resolveJsxTsNode(sourceFile, selector);
	const classification = classifyFreeVariables(jsxNode, sourceFile, checker);
	return generateComponentModule({
		jsxNode,
		sourceFile,
		checker,
		classification,
		newFile,
	});
}

describe("componentNamesFromNewFile", () => {
	test("derives PascalCase component + Props names from the basename", () => {
		expect(componentNamesFromNewFile("src/user-card.tsx")).toEqual({
			componentName: "UserCard",
			interfaceName: "UserCardProps",
		});
	});

	test("normalizes camelCase and dotted basenames", () => {
		expect(componentNamesFromNewFile("panel.view.tsx").componentName).toBe(
			"PanelView"
		);
		expect(componentNamesFromNewFile("fooBar.tsx").componentName).toBe(
			"FooBar"
		);
	});
});

describe("toPascalCase", () => {
	test("falls back to Component for a nameless basename", () => {
		expect(toPascalCase("---")).toBe("Component");
	});
});

describe("generateComponentModule — codegen", () => {
	test("emits a typed Props interface + component for a pure-prop subtree", () => {
		const text = `function Greeting({ name }: { name: string }) {
	return <h1>Hello {name}</h1>;
}
`;
		const result = generate(text, "h1", "src/Greeting.tsx");
		expect(result.componentName).toBe("Greeting");
		expect(result.interfaceName).toBe("GreetingProps");
		expect(result.moduleText).toContain("interface GreetingProps {");
		expect(result.moduleText).toContain("name: string;");
		expect(result.moduleText).toContain(
			"export function Greeting({ name }: GreetingProps) {"
		);
		expect(result.moduleText).toContain("<h1>Hello {name}</h1>");
		expect(result.moduleText.endsWith("\n")).toBe(true);
	});

	test("omits the interface and destructure for a zero-prop subtree", () => {
		const text = `function Logo() {
	return <span className="logo">resect</span>;
}
`;
		const result = generate(text, "span", "src/Logo.tsx");
		expect(result.props).toEqual([]);
		expect(result.moduleText).not.toContain("interface");
		expect(result.moduleText).toContain("export function Logo() {");
		expect(result.moduleText).toContain('<span className="logo">resect</span>');
	});

	test("preserves a fragment root and its nested children verbatim", () => {
		const text = `function Nav({ label }: { label: string }) {
	return (
		<>
			<a href="/">home</a>
			<span>{label}</span>
		</>
	);
}
`;
		const result = generate(text, "2-6", "src/Nav.tsx");
		expect(result.moduleText).toContain(
			"export function Nav({ label }: NavProps)"
		);
		expect(result.moduleText).toContain('<a href="/">home</a>');
		expect(result.moduleText).toContain("<span>{label}</span>");
		// Fragment delimiters preserved verbatim.
		expect(result.moduleText).toContain("<>");
		expect(result.moduleText).toContain("</>");
	});

	test("renders multi-prop interfaces with union and object types", () => {
		const text = `function Badge({ status, meta }: { status: "on" | "off"; meta: { id: number } }) {
	return <div data-status={status}>{meta.id}</div>;
}
`;
		const result = generate(text, "div", "src/Badge.tsx");
		const propNames = result.props.map((p) => p.name).sort();
		expect(propNames).toEqual(["meta", "status"]);
		expect(result.moduleText).toContain('status: "on" | "off";');
		expect(result.moduleText).toContain("meta:");
		expect(result.moduleText).toContain("id: number");
	});
});

// End-to-end mutation (#110): write + call-site rewrite + tsc verify/rollback.
// Fixtures live under the OS tmpdir (outside the repo) so the closing tsc gate
// resolves the repo's own `tsc` binary via process.cwd(); a minimal ambient JSX
// namespace keeps them type-checkable without a real React dependency.
const EC_TSCONFIG = JSON.stringify({
	compilerOptions: {
		jsx: "preserve",
		strict: false,
		noEmit: true,
		skipLibCheck: true,
		module: "esnext",
		moduleResolution: "bundler",
		target: "esnext",
	},
	include: ["**/*.ts", "**/*.tsx"],
});

const EC_JSX_SHIM = `declare namespace JSX {
	interface IntrinsicElements {
		[elemName: string]: unknown;
	}
	interface Element {}
}
`;

async function makeEcFixture(
	name: string,
	files: Record<string, string>
): Promise<string> {
	return makeFixture(
		`extract-exec-${name}`,
		{
			"tsconfig.json": EC_TSCONFIG,
			"globals.d.ts": EC_JSX_SHIM,
			...files,
		},
		{ outsideRepo: true }
	);
}

const IMPORTED_PROP_CASES = [
	{
		name: "named alias",
		imports: 'import type { ReactNode as Content } from "./LocalReactTypes";',
		props: "footer: Content",
		jsx: "{footer}",
		expected: [
			'import type { ReactNode as Content } from "../../LocalReactTypes";',
			"footer: Content;",
		],
	},
	{
		name: "composed annotations",
		imports:
			'import { type ReactNode as Content, type Box } from "./LocalReactTypes";',
		props:
			'footer: Box<Content[]> & { render: (node: Content) => Content; label: "Content" }',
		jsx: "{footer.render(footer.value[0])}",
		expected: [
			'import type { Box, ReactNode as Content } from "../../LocalReactTypes";',
			"footer: Box<Content[]>",
			"(node: Content) => Content",
		],
	},
	{
		name: "namespace import",
		imports: 'import type * as ViewTypes from "./LocalReactTypes";',
		props: "footer: ViewTypes.Box<ViewTypes.ReactNode>",
		jsx: "{footer.value}",
		expected: [
			'import type * as ViewTypes from "../../LocalReactTypes";',
			"footer: ViewTypes.Box<ViewTypes.ReactNode>;",
		],
	},
	{
		name: "default and named type imports",
		imports: `import type Data from "./LocalReactTypes";
import type { ReactNode as Content } from "./LocalReactTypes";`,
		props: "footer: Data & { child: Content }",
		jsx: "{footer.label}{footer.child}",
		expected: [
			'import type Data from "../../LocalReactTypes";',
			'import type { ReactNode as Content } from "../../LocalReactTypes";',
			"footer: Data &",
			"child: Content",
		],
	},
	{
		name: "mixed value and type dependencies",
		imports: `import { Model, render, type ReactNode as Content } from "./LocalReactTypes";
export { render };`,
		props: "footer: Content; model: Model",
		jsx: "{render(footer)}{model.label}{new Model().label}",
		expected: [
			'import { Model, render } from "../../LocalReactTypes";',
			'import type { ReactNode as Content } from "../../LocalReactTypes";',
			"footer: Content;",
			"model: Model;",
		],
	},
	{
		name: "annotation-local generics",
		imports: `import type { ReactNode as T, Box } from "./LocalReactTypes";
export type Other = T;`,
		props: 'footer: { render: <T>(value: T) => T; value: Box<string>; T: "T" }',
		jsx: "{footer.render(footer.value.value)}",
		expected: [
			'import type { Box } from "../../LocalReactTypes";',
			"<T>(value: T) => T",
		],
	},
	{
		name: "type query",
		imports: 'import { Model } from "./LocalReactTypes";',
		props: "footer: typeof Model",
		jsx: "{new footer().label}",
		expected: [
			'import type { Model } from "../../LocalReactTypes";',
			"footer: typeof Model;",
		],
	},
];

describe("extract-component — imported prop types", () => {
	for (const fixture of IMPORTED_PROP_CASES) {
		test(`preserves ${fixture.name} in a new destination directory`, async () => {
			const original = `${fixture.imports}
export function Card({ ${fixture.props.includes("model:") ? "footer, model" : "footer"} }: { ${fixture.props} }) {
	return <aside>${fixture.jsx}</aside>;
}
`;
			const dir = await makeEcFixture("prop-imports", {
				"tsconfig.json": JSON.stringify({
					compilerOptions: {
						jsx: "preserve",
						strict: true,
						noUnusedLocals: true,
						noEmit: true,
						verbatimModuleSyntax: true,
						module: "esnext",
						moduleResolution: "bundler",
						target: "esnext",
					},
					include: ["**/*.ts", "**/*.tsx"],
				}),
				"LocalReactTypes.ts": `export type ReactNode = string | number | null;
export interface Box<T> { value: T; }
export default interface Data { label: string; }
export class Model { label = "content"; }
export function render(value: ReactNode): string { return String(value); }
`,
				"Card.tsx": original,
			});
			try {
				const options = {
					file: path.join(dir, "Card.tsx"),
					selector: "aside",
					newFile: path.join(dir, "components/parts/Footer.tsx"),
				};
				const { stdout } = await captureOutput(async () =>
					extractComponentCommand({ ...options, dryRun: true, json: true })
				);
				const preview = JSON.parse(stdout);
				expect(preview.classification.blocked).toBe(false);
				expect(await Bun.file(options.file).text()).toBe(original);
				expect(await Bun.file(options.newFile).exists()).toBe(false);
				const result = await executeExtractComponent(options);
				expect(result.errors).toEqual([]);
				expect(result.success).toBe(true);
				expect(result.rolledBack).toBe(false);
				expect(result.typecheck).toEqual({
					errorsBefore: [],
					errorsAfter: [],
					newErrors: [],
					verificationIncomplete: false,
				});
				const generated = await Bun.file(options.newFile).text();
				expect(generated).toBe(preview.generatedModule);
				for (const expected of fixture.expected) {
					expect(generated).toContain(expected);
				}
				const imports = createSourceFileFromText(
					options.newFile,
					generated
				).statements.filter(ts.isImportDeclaration);
				expect(imports).toHaveLength(
					fixture.expected.filter((value) => value.startsWith("import ")).length
				);
			} finally {
				await cleanup(dir);
			}
		});
	}
});

describe("extract-component — project preparation", () => {
	test("shares one project and Program per preview or prepared apply", async () => {
		const dir = await makeEcFixture("prepared", { "App.tsx": SAMPLE });
		const options = {
			file: path.join(dir, "App.tsx"),
			selector: "Card",
			newFile: path.join(dir, "AppCard.tsx"),
			dryRun: true,
			json: true,
		};
		const projectContext = await import("../core/project-context.ts");
		const project = await import("../core/project.ts");
		const resolve = spyOn(projectContext, "resolveProjectContext");
		const create = spyOn(project, "createProgram");
		try {
			const { stdout } = await captureOutput(async () =>
				extractComponentCommand(options)
			);
			expect(resolve).toHaveBeenCalledTimes(1);
			expect(create).toHaveBeenCalledTimes(1);

			const prepared = prepareExtractComponent(options);
			const planned = await executePreparedExtractComponent(prepared, options);
			expect(planned).toMatchObject({ success: true, dryRun: true });
			expect(resolve).toHaveBeenCalledTimes(2);
			expect(create).toHaveBeenCalledTimes(2);

			const classification = analyzeExtractComponentFreeVariables(options);
			const codegen = buildExtractComponentModule(options);
			expect(JSON.parse(stdout)).toEqual({
				...locateExtractComponentTarget(
					options.file,
					options.selector,
					options.newFile
				),
				classification,
				generatedModule: codegen.moduleText,
				writes: planned.writes,
			});
			expect(planned.writes).toContainEqual({
				file: options.newFile,
				kind: "create",
				content: codegen.moduleText,
			});
			expect(resolve).toHaveBeenCalledTimes(4);
			expect(create).toHaveBeenCalledTimes(4);
			expect(await Bun.file(options.newFile).exists()).toBe(false);

			const missingFile = path.join(dir, "missing.tsx");
			expect(() =>
				buildExtractComponentModule({ ...options, file: missingFile })
			).toThrow(`Could not parse file: ${missingFile}`);
			expect(() =>
				analyzeExtractComponentFreeVariables({
					...options,
					selector: "MissingTag",
				})
			).toThrow('No JSX element named "MissingTag" found');
		} finally {
			resolve.mockRestore();
			create.mockRestore();
			await cleanup(dir);
		}
	});

	test("keeps the locate-only CLI report without a project and fails for an invalid target", async () => {
		const dir = await makeFixture(
			"extract-without-project",
			{ "App.tsx": SAMPLE },
			{ outsideRepo: true }
		);
		const file = path.join(dir, "App.tsx");
		const newFile = path.join(dir, "AppCard.tsx");
		try {
			const runPreview = async (source: string, selector: string) =>
				runCli([
					"extract-component",
					source,
					selector,
					newFile,
					"--dry-run",
					"--json",
				]);
			const preview = await runPreview(file, "Card");
			expect(preview.exitCode).toBe(0);
			expect(JSON.parse(preview.stdout)).toEqual({
				...locateExtractComponentTarget(file, "Card", newFile),
				classification: null,
				generatedModule: null,
				writes: [],
			});
			const missingSelector = await runPreview(file, "MissingTag");
			expect(missingSelector.exitCode).toBe(1);
			expect(missingSelector.stderr).toContain(
				'No JSX element named "MissingTag" found'
			);
			const missingFile = path.join(dir, "missing.tsx");
			const unreadable = await runPreview(missingFile, "Card");
			expect(unreadable.exitCode).toBe(1);
			expect(unreadable.stderr).toContain(
				`Could not parse file: ${missingFile}`
			);
			expect(() =>
				analyzeExtractComponentFreeVariables({
					file,
					selector: "Card",
					newFile,
				})
			).toThrow("Could not find tsconfig.json");
		} finally {
			await cleanup(dir);
		}
	});
});

describe("executeExtractComponent — apply", () => {
	test("imports a source-imported prop type in the generated component", async () => {
		const dir = await makeEcFixture("imported-prop-type", {
			"LocalReactTypes.ts": "export type ReactNode = string | number | null;\n",
			"Card.tsx": `import type { ReactNode } from "./LocalReactTypes";
export function Card({ footer }: { footer: ReactNode }) {
	return <aside>{footer}</aside>;
}
`,
		});
		try {
			const options = {
				file: path.join(dir, "Card.tsx"),
				selector: "aside",
				newFile: path.join(dir, "Footer.tsx"),
			};
			const preview = await executeExtractComponent({
				...options,
				dryRun: true,
			});
			expect(preview.success).toBe(true);
			expect(await Bun.file(options.newFile).exists()).toBe(false);
			const result = await executeExtractComponent(options);
			expect(result.errors).toEqual([]);
			expect(result.success).toBe(true);
			expect(result.rolledBack).toBe(false);
			expect(result.typecheck).toMatchObject({
				errorsBefore: [],
				errorsAfter: [],
				newErrors: [],
				verificationIncomplete: false,
			});
			expect(result.writes).toEqual(preview.writes);
			const generated = await Bun.file(options.newFile).text();
			expect(preview.writes[0]?.content).toBe(generated);
			expect(generated).toContain(
				'import type { ReactNode } from "./LocalReactTypes";'
			);
			expect(generated).toContain("footer: ReactNode;");
		} finally {
			await cleanup(dir);
		}
	});

	test("restores non-Git contents after a partial write failure and a delayed source writer", async () => {
		const original =
			"export function App() { return <section>Hello</section>; }\n";
		const dir = await makeEcFixture("write-failure", {
			"App.tsx": original,
			"untouched.txt": "keep me",
		});
		const source = path.join(dir, "App.tsx");
		const target = path.join(dir, "Part.tsx");
		const sourceStarted = Promise.withResolvers<void>();
		const failedWrite = Promise.withResolvers<void>();
		const releaseSource = Promise.withResolvers<void>();
		const failure = new Error("EACCES: Part.tsx write denied");
		setRuntime({
			...bunRuntime,
			fs: {
				...bunRuntime.fs,
				writeFile: async (file, contents) => {
					if (file === source && contents !== original) {
						sourceStarted.resolve();
						await releaseSource.promise;
					}
					if (file === target) {
						await sourceStarted.promise;
						await bunRuntime.fs.writeFile(file, contents);
						failedWrite.resolve();
						throw failure;
					}
					await bunRuntime.fs.writeFile(file, contents);
				},
			},
		});
		try {
			let settled = false;
			const operation = executeExtractComponent({
				file: source,
				selector: "section",
				newFile: target,
			}).catch((error: unknown) => {
				settled = true;
				return error;
			});
			await failedWrite.promise;
			await setImmediate();
			expect(settled).toBe(false);
			releaseSource.resolve();
			const error = await operation;
			expect(error).toBeInstanceOf(MutationExecutionError);
			expect(error).toMatchObject({ cause: failure, rolledBack: true });
			await setImmediate();
			expect(await Bun.file(source).text()).toBe(original);
			expect(await Bun.file(target).exists()).toBe(false);
			expect(await Bun.file(path.join(dir, "untouched.txt")).text()).toBe(
				"keep me"
			);
		} finally {
			releaseSource.resolve();
			setRuntime(bunRuntime);
			await cleanup(dir);
		}
	});
	test("happy-path: writes the new module and rewrites the call site", async () => {
		const dir = await makeEcFixture("happy", {
			"Panel.tsx": `export function Panel() {
	const title = "hello";
	return (
		<section>
			<div className="body">
				<span>{title}</span>
			</div>
		</section>
	);
}
`,
		});
		try {
			const result = await executeExtractComponent({
				file: path.join(dir, "Panel.tsx"),
				selector: "div",
				newFile: path.join(dir, "PanelBody.tsx"),
			});

			expect(result.blocked).toBe(false);
			expect(result.conflict).toBeNull();
			expect(result.rolledBack).toBe(false);
			expect(result.success).toBe(true);
			expect(result.componentName).toBe("PanelBody");
			expect(result.callSite).toBe("<PanelBody title={title} />");
			expect(result.typecheck?.newErrors).toEqual([]);

			const created = await Bun.file(path.join(dir, "PanelBody.tsx")).text();
			expect(created).toContain(
				"export function PanelBody({ title }: PanelBodyProps)"
			);
			expect(created).toContain("interface PanelBodyProps");

			const rewritten = await Bun.file(path.join(dir, "Panel.tsx")).text();
			expect(rewritten).toContain('import { PanelBody } from "./PanelBody";');
			expect(rewritten).toContain("<PanelBody title={title} />");
			expect(rewritten).not.toContain('<div className="body">');
		} finally {
			await cleanup(dir);
		}
	});

	test("hook values: extracts parent state without moving its declaration", async () => {
		const dir = await makeEcFixture("hook", {
			"Counter.tsx": `function useState<T>(value: T): [T, (next: T) => void] {
	return [value, () => undefined];
}

export function Counter() {
	const [count, setCount] = useState(0);
	return (
		<div>
			<span>{count}</span>
		</div>
	);
}
`,
		});
		try {
			const options = {
				file: path.join(dir, "Counter.tsx"),
				selector: "div",
				newFile: path.join(dir, "CounterBody.tsx"),
			};
			const { stdout } = await captureOutput(async () =>
				extractComponentCommand({ ...options, dryRun: true, json: true })
			);
			expect(JSON.parse(stdout)).toMatchObject({
				classification: { blocked: false },
				generatedModule: expect.stringContaining("count: number;"),
			});
			expect(buildExtractComponentModule(options).moduleText).toContain(
				"export function CounterBody({ count }: CounterBodyProps)"
			);
			const operation: Promise<ExtractComponentApplyResult> =
				executeExtractComponent(options);
			const result = await operation;

			expect(result.blocked).toBe(false);
			expect(result.success).toBe(true);
			expect(result.modifiedFiles).toEqual([options.file, options.newFile]);
			expect(result.unliftableHooks).toEqual([]);
			expect(result.typecheck?.newErrors).toEqual([]);

			expect(await Bun.file(path.join(dir, "CounterBody.tsx")).exists()).toBe(
				true
			);
			const original = await Bun.file(path.join(dir, "Counter.tsx")).text();
			expect(original).toContain("const [count, setCount] = useState(0);");
			expect(original).toContain("<CounterBody count={count} />");
		} finally {
			await cleanup(dir);
		}
	});

	test("rollback: restores originals when a local type shadows an imported type", async () => {
		const dir = await makeEcFixture("rollback", {
			"Types.ts": "export interface Local { label: string; }\n",
			"Panel.tsx": `import type { Local } from "./Types";
export type ModuleLocal = Local;
export function Panel() {
	interface Local {
		label: string;
	}
	const data: Local = { label: "x" };
	return (
		<div>
			<span>{data.label}</span>
		</div>
	);
}
`,
		});
		const panelPath = path.join(dir, "Panel.tsx");
		const before = await Bun.file(panelPath).text();
		try {
			const options = {
				file: panelPath,
				selector: "div",
				newFile: path.join(dir, "PanelBody.tsx"),
			};
			const preview = buildExtractComponentModule(options);
			expect(preview.moduleText).toContain("data: Local;");
			expect(preview.moduleText).not.toContain('from "./Types"');
			const result = await executeExtractComponent(options);

			// The lifted prop's type references a function-local interface that the
			// child module cannot see → a new tsc error → automatic rollback.
			expect(result.success).toBe(false);
			expect(result.rolledBack).toBe(true);
			expect(result.errors.length).toBeGreaterThan(0);

			expect(await Bun.file(path.join(dir, "PanelBody.tsx")).exists()).toBe(
				false
			);
			expect(await Bun.file(panelPath).text()).toBe(before);
		} finally {
			await cleanup(dir);
		}
	});

	test("keeps the extraction when a pre-existing error only shifts line", async () => {
		// Regression for #209: the inserted import shifts a pre-existing error
		// down one line; raw-string diffing misreported the shifted diagnostic as
		// new and rolled back a correct extraction (#128).
		const dir = await makeEcFixture("shifted-preexisting", {
			"Panel.tsx": `export const wrong: number = "shifted";
export function Panel() {
	const title = "hello";
	return (
		<section>
			<div className="body">
				<span>{title}</span>
			</div>
		</section>
	);
}
`,
		});
		try {
			const result = await executeExtractComponent({
				file: path.join(dir, "Panel.tsx"),
				selector: "div",
				newFile: path.join(dir, "PanelBody.tsx"),
			});

			expect(result.success).toBe(true);
			expect(result.rolledBack).toBe(false);
			expect(result.typecheck?.newErrors).toEqual([]);
			expect(await Bun.file(path.join(dir, "PanelBody.tsx")).exists()).toBe(
				true
			);
			const rewritten = await Bun.file(path.join(dir, "Panel.tsx")).text();
			expect(rewritten).toContain('const wrong: number = "shifted"');
			expect(rewritten).toContain("<PanelBody title={title} />");
		} finally {
			await cleanup(dir);
		}
	});
});
