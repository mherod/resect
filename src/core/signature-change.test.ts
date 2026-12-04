import { expect, test } from "bun:test";
import { makeProject } from "../commands/__test-helpers.ts";
import { planChangeSignature } from "../commands/change-signature-plan.ts";
import { loadProject } from "./project.ts";
import { applyTextChanges } from "./text-changes.ts";

async function plan(
	source: string,
	parameters: unknown,
	files: Record<string, string> = {}
) {
	const fixture = await makeProject({
		name: "signature-change",
		files: { "source.ts": source, ...files },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const result = await planChangeSignature(
		fixture.path("source.ts"),
		source.indexOf("target"),
		parameters,
		project
	);
	const texts = new Map<string, string>();
	for (const [name, content] of Object.entries({
		"source.ts": source,
		...files,
	})) {
		const edit = result.result.edits.find(
			(entry) => entry.file === fixture.path(name)
		);
		texts.set(name, edit ? applyTextChanges(content, [edit]) : content);
	}
	return { fixture, project, result, texts };
}

test("[BDD:SIG-001,SIG-002,SIG-005,SIG-009] reorder and rename through aliases without touching shadowed bindings", async () => {
	const source =
		"export function target(left: number, right: string) { return right + left; }\nconst local = target(2, 'x');\nfunction shadow(target: (n: number) => number) { return target(4); }\n";
	const { result, texts } = await plan(
		source,
		[{ from: 1, name: "label" }, { from: 0 }],
		{
			"barrel.ts": "export { target as format } from './source';\n",
			"consumer.ts":
				"import { format as render } from './barrel';\nexport const value = render(3, 'y');\n",
		}
	);
	expect(result.result.success).toBe(true);
	expect(result.result.calls).toHaveLength(2);
	expect(texts.get("source.ts")).toContain(
		"target( label: string,left: number)"
	);
	expect(texts.get("source.ts")).toContain("return label + left");
	expect(texts.get("source.ts")).toContain("return target(4)");
	expect(texts.get("consumer.ts")).toContain("render( 'y',3)");
});

test("[BDD:SIG-003] remove an unused parameter and harmless literal arguments", async () => {
	const { result, texts } = await plan(
		"export function target(unused: number, value: number) { return value; }\nexport const n = target(1, 2);\n",
		[{ from: 1 }]
	);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).not.toContain("unused");
	expect(texts.get("source.ts")).toContain("target( 2)");
});

test("[BDD:SIG-001,SIG-008] rename leaves effectful argument order intact and preserves shorthand property keys", async () => {
	const { result, texts } = await plan(
		"function next() { return 1; }\nexport function target(value: number) { return { value }; }\nexport const n = target(next());\n",
		[{ from: 0, name: "amount" }]
	);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain("{ value: amount }");
	expect(texts.get("source.ts")).toContain("target(next())");
});

test("[BDD:SIG-006] mapping rejects missing, malformed, duplicate and unknown entries", async () => {
	for (const parameters of [
		undefined,
		{},
		[{ from: -1 }],
		[{ from: 0 }, { from: 0 }],
		[{ from: 0, type: "number" }],
		[{ name: "x", type: "number", arguments: [] }, { from: 0 }],
	]) {
		const { result } = await plan(
			"export function target(value: number) { return value; }",
			parameters
		);
		expect(result.result.success).toBe(false);
		expect(result.writes).toEqual([]);
	}
});

for (const [label, source, parameters] of [
	[
		"used removal",
		"export function target(value: number) { return value; } target(1);",
		[],
	],
	[
		"effect removal",
		"function effect() { return 1; } export function target(value: number) { return 2; } target(effect());",
		[],
	],
	[
		"effect reorder",
		"function effect() { return 1; } export function target(a: number, b: number) { return a + b; } target(effect(), 2);",
		[{ from: 1 }, { from: 0 }],
	],
	[
		"escape",
		"export function target(value: number) { return value; } export const callback = target;",
		[{ from: 0, name: "next" }],
	],
	[
		"default parameter",
		"export function target(value = 1) { return value; } target();",
		[{ from: 0 }],
	],
	[
		"rest parameter",
		"export function target(...value: number[]) { return value; } target(1);",
		[{ from: 0 }],
	],
	[
		"arguments",
		"export function target(value: number) { return arguments[0]; } target(1);",
		[{ from: 0 }],
	],
	[
		"capture",
		"const next = 2; export function target(value: number) { return value + next; } target(1);",
		[{ from: 0, name: "next" }],
	],
] as const) {
	test(`[BDD:SIG-006,SIG-007,SIG-008] refuse ${label} without partial writes`, async () => {
		const { result, fixture } = await plan(source, parameters);
		expect(result.result.success).toBe(false);
		expect(result.result.errors.length).toBeGreaterThan(0);
		expect(result.writes).toEqual([]);
		expect(result.result.edits).toEqual([]);
		expect(await Bun.file(fixture.path("source.ts")).text()).toBe(source);
	});
}

test("[BDD:SIG-004,SIG-005] appended literals cover recursive and imported direct calls", async () => {
	const source =
		"export function target(value: number): number { return value ? target(0) : 3; }\n";
	const consumer =
		"import { target as run } from './source'; export const answer = run(1);\n";
	const { result, texts } = await plan(
		source,
		[
			{ from: 0 },
			{
				name: "flag",
				type: "boolean",
				arguments: [
					{
						file: "source.ts",
						position: source.lastIndexOf("target"),
						value: "false",
					},
					{
						file: "consumer.ts",
						position: consumer.lastIndexOf("run"),
						value: "true",
					},
				],
			},
		],
		{ "consumer.ts": consumer }
	);
	expect(result.result.success).toBe(true);
	expect(result.result.callCount).toBe(2);
	expect(texts.get("source.ts")).toContain("value: number, flag: boolean");
	expect(texts.get("source.ts")).toContain("target(0, false)");
	expect(texts.get("consumer.ts")).toContain("run(1, true)");
});

test("[BDD:SIG-001,SIG-009] swapped parameter names preserve binding identity", async () => {
	const { result, texts } = await plan(
		"export function target(left: number, right: number) { return left - right; } target(5, 2);",
		[
			{ from: 0, name: "right" },
			{ from: 1, name: "left" },
		]
	);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain("return right - left");
	expect(texts.get("source.ts")).toContain("target(5, 2)");
});

test("[BDD:SIG-003,SIG-009] empty mappings remove only harmless unused inputs and identity mappings have no edits", async () => {
	const source =
		"export function target(unused: number) { return 3; } target(1);";
	const removed = await plan(source, []);
	expect(removed.result.result.success).toBe(true);
	expect(removed.texts.get("source.ts")).toContain("target()");
	const unchanged = await plan(source, [{ from: 0 }]);
	expect(unchanged.result.result.success).toBe(true);
	expect(unchanged.result.writes).toEqual([]);
	expect(unchanged.result.result.edits).toEqual([]);
});

for (const [label, type, value] of [
	["incompatible supplied literal", "boolean", "4"],
	["unresolved type", "MissingType", "false"],
	["malformed type", "number; export const injected = 1", "1"],
	["executable argument", "number", "effect()"],
	["injected argument", "number", "1); effect(); const other = (2"],
	["trailing source syntax", "number", "1); //"],
] as const) {
	test(`[BDD:SIG-006] refuse ${label}`, async () => {
		const source = "export function target() { return 1; } target();";
		const { result } = await plan(source, [
			{
				name: "next",
				type,
				arguments: [
					{ file: "source.ts", position: source.lastIndexOf("target"), value },
				],
			},
		]);
		expect(result.result.success).toBe(false);
		expect(result.writes).toEqual([]);
	});
}

test("[BDD:SIG-005,SIG-007] refusal retains known direct calls and reports the escape", async () => {
	const { result } = await plan(
		"export function target(value: number) { return value; } target(1); const escaped = target;",
		[{ from: 0, name: "next" }]
	);
	expect(result.result.success).toBe(false);
	expect(result.result.callCount).toBe(1);
	expect(result.result.calls[0]?.callee).toBe("target");
	expect(result.result.errors[0]?.message).toContain("escapes");
});

test("[BDD:SIG-002] dominating initialized reads and enclosing function parameters can reorder", async () => {
	const { result, texts } = await plan(
		"export function target(a: number, b: number) { return a - b; } export function run(n: number) { const x = 2; return target(n, x); }",
		[{ from: 1 }, { from: 0 }]
	);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain("target( x,n)");
});

test("[BDD:SIG-004] a zero-argument function can append an explicit literal without changing its body", async () => {
	const source = "export function target() { return 3; } target();";
	const { result, texts } = await plan(source, [
		{
			name: "flag",
			type: "boolean",
			arguments: [
				{
					file: "source.ts",
					position: source.lastIndexOf("target"),
					value: "true",
				},
			],
		},
	]);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain(
		"target( flag: boolean) { return 3; }"
	);
	expect(texts.get("source.ts")).toContain("target( true)");
});

test("[BDD:SIG-004,SIG-009] appending to empty lists preserves existing comments", async () => {
	const source =
		"export function target(/* parameter note */) { return 3; }\ntarget(// argument note\n);";
	const { result, texts } = await plan(source, [
		{
			name: "flag",
			type: "boolean",
			arguments: [
				{
					file: "source.ts",
					position: source.lastIndexOf("target"),
					value: "true",
				},
			],
		},
	]);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain("/* parameter note */");
	expect(texts.get("source.ts")).toContain("// argument note\n");
});

test("[BDD:SIG-005] nested generic functions retain their own symbol and type parameters", async () => {
	const source =
		"export function outer<T>(value: T) { function target(item: T, count: number) { return { item, count }; } return target(value, 2); }";
	const { result, texts } = await plan(source, [{ from: 1 }, { from: 0 }]);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toContain("target( count: number,item: T)");
	expect(texts.get("source.ts")).toContain("target( 2,value)");
});

for (const [label, source] of [
	[
		"optional parameter",
		"export function target(value?: number) { return value; } target(1);",
	],
	[
		"destructured parameter",
		"export function target({ value }: { value: number }) { return value; } target({ value: 1 });",
	],
	[
		"overload",
		"export function target(value: number): number; export function target(value: number) { return value; } target(1);",
	],
	[
		"default export",
		"export default function target(value: number) { return value; } target(1);",
	],
	[
		"method",
		"export class Example { target(value: number) { return value; } }",
	],
	["script", "function target(value: number) { return value; } target(1);"],
	[
		"optional call",
		"export function target(value: number) { return value; } target?.(1);",
	],
	[
		"spread call",
		"export function target(value: number) { return value; } target(...([1] as const));",
	],
	[
		"indirect call",
		"export function target(value: number) { return value; } (target)(1);",
	],
	[
		"type query",
		"export function target(value: number) { return value; } export type Fn = typeof target;",
	],
	[
		"property reference",
		"export function target(value: number) { return value; } export const arity = target.length;",
	],
	[
		"reassignment",
		"export function target(value: number) { return value; } target = (x: number) => x;",
	],
] as const) {
	test(`[BDD:SIG-007] refuse unsupported ${label}`, async () => {
		const { result } = await plan(source, [{ from: 0, name: "next" }]);
		expect(result.result.success).toBe(false);
		expect(result.writes).toEqual([]);
	});
}

for (const consumer of [
	"import * as api from './source'; api.target(1);",
	"import target from './source'; target(1);",
	"export * from './source';",
	"const api = import('./source');",
	"import type { target } from './source'; type Fn = typeof target;",
]) {
	test(`[BDD:SIG-007] refuse unsupported module consumer ${consumer}`, async () => {
		const { result } = await plan(
			"export function target(value: number) { return value; } target(1);",
			[{ from: 0, name: "next" }],
			{ "consumer.ts": consumer }
		);
		expect(result.result.success).toBe(false);
		expect(result.result.callCount).toBe(1);
		expect(result.writes).toEqual([]);
	});
}

test("[BDD:SIG-008] removing a read from a later caller parameter cannot discard its TDZ failure", async () => {
	const { result } = await plan(
		"export function target(unused: number) { return 1; }\n// @ts-ignore retain the original runtime failure\nexport function caller(a = target(b), b = 2) { return a; }",
		[]
	);
	expect(result.result.success).toBe(false);
	expect(result.writes).toEqual([]);
});

test("[BDD:SIG-008] removing unary plus on a bigint cannot discard its runtime exception", async () => {
	const { result } = await plan(
		"export function target(unused: number) { return 1; }\n// @ts-ignore original runtime failure\ntarget(+1n);",
		[]
	);
	expect(result.result.success).toBe(false);
	expect(result.writes).toEqual([]);
});

test("[BDD:SIG-006] suppressed diagnostics cannot authorize an incompatible appended argument", async () => {
	const source =
		"export function target() { return 1; }\n// @ts-ignore\ntarget();";
	const { result } = await plan(source, [
		{
			name: "flag",
			type: "boolean",
			arguments: [
				{
					file: "source.ts",
					position: source.lastIndexOf("target"),
					value: "4",
				},
			],
		},
	]);
	expect(result.result.success).toBe(false);
	expect(result.writes).toEqual([]);
});

test("[BDD:SIG-004,SIG-006] appended argument mappings reject missing, duplicate, extra and stale calls", async () => {
	const source = "export function target() { return 1; } target();";
	const call = {
		file: "source.ts",
		position: source.lastIndexOf("target"),
		value: "true",
	};
	for (const args of [
		[],
		[call, call],
		[call, { ...call, file: "missing.ts" }],
		[{ ...call, position: call.position + 1 }],
	]) {
		const { result } = await plan(source, [
			{ name: "flag", type: "boolean", arguments: args },
		]);
		expect(result.result.success).toBe(false);
		expect(result.writes).toEqual([]);
	}
});

test("[BDD:SIG-009] comments, trailing commas, CRLF and UTF-16 offsets survive reordering", async () => {
	const source =
		"// 😀 preserved\r\nexport function target(/* first */ a: number, /* second */ b: string,) { return b + a; }\r\nconst value = target(/* number */ 1, /* text */ 'x',);\r\n";
	const { result, texts } = await plan(source, [{ from: 1 }, { from: 0 }]);
	expect(result.result.success).toBe(true);
	expect(texts.get("source.ts")).toBe(
		"// 😀 preserved\r\nexport function target( /* second */ b: string,/* first */ a: number,) { return b + a; }\r\nconst value = target( /* text */ 'x',/* number */ 1,);\r\n"
	);
});

test("[BDD:SIG-007] nested affected call edits are refused atomically", async () => {
	const { result } = await plan(
		"export function target(a: number, b: number): number { return a + b; } target(target(1, 2), 3);",
		[{ from: 1 }, { from: 0 }]
	);
	expect(result.result.success).toBe(false);
	expect(result.writes).toEqual([]);
});

test("[BDD:SIG-003] type-predicate parameter references prevent removal", async () => {
	const { result } = await plan(
		"export function target(value: unknown): value is number { return true; } target(1);",
		[]
	);
	expect(result.result.success).toBe(false);
	expect(result.writes).toEqual([]);
});

test("[BDD:SIG-001,SIG-004] a function with no calls supports rename and an explicit empty append mapping", async () => {
	const { result, texts } = await plan(
		"export function target(value: number) { return value; }",
		[
			{ from: 0, name: "count" },
			{ name: "flag", type: "boolean", arguments: [] },
		]
	);
	expect(result.result.success).toBe(true);
	expect(result.result.callCount).toBe(0);
	expect(texts.get("source.ts")).toContain("count: number, flag: boolean");
	expect(texts.get("source.ts")).toContain("return count");
});
