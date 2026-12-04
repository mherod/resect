import { expect, test } from "bun:test";
import type ts from "typescript";
import { makeProject } from "../commands/__test-helpers.ts";
import { loadProject } from "./project.ts";
import {
	createTypeAwareLanguageService,
	languageServiceErrors,
} from "./source-file.ts";
import { applyTextChanges } from "./text-changes.ts";
import { planTypeExtraction } from "./type-extraction.ts";

async function analyze(
	source: string,
	selected: string,
	settings: {
		name?: string;
		files?: Record<string, string>;
		options?: ts.CompilerOptions;
	} = {}
) {
	const fixture = await makeProject({
		name: "type-extraction-analysis",
		files: { "source.ts": source, ...settings.files },
		tsconfig: "bundler",
		outsideRepo: true,
	});
	const project = loadProject(fixture.path("tsconfig.json"));
	const start = source.lastIndexOf(selected);
	const options = { ...project.compilerOptions, ...settings.options };
	const result = planTypeExtraction(
		fixture.path("source.ts"),
		source,
		start,
		start + selected.length,
		settings.name ?? "Named",
		options,
		project.rootDir
	);
	return {
		fixture,
		project,
		options,
		source,
		start,
		result,
		updated: applyTextChanges(source, result.changes),
	};
}

for (const selected of [
	"{ readonly id: string; active?: boolean }",
	"string | number",
	"{ id: string } & { active: boolean }",
	"<T>(value: T) => T",
	"({ id: string })",
]) {
	test(`[BDD:ETYP-001,ETYP-002] extract exactly ${selected}`, async () => {
		const source = `export let first: ${selected}; export let second: ${selected};`;
		const { result, updated } = await analyze(source, selected);
		expect(result.error).toBeUndefined();
		expect(result.changes).toHaveLength(2);
		expect(updated).toContain(`type Named = ${selected};`);
		expect(updated).toContain(`export let first: ${selected};`);
		expect(updated).toContain("export let second: Named;");
	});
}

test("[BDD:ETYP-003] captured generic constraints and imported aliases retain their bindings", async () => {
	const selected = "{ value: T; entity: Entity }";
	const { result, updated } = await analyze(
		`import type { Entity } from './entity'; export function f<T extends string>(value: ${selected}) { return value; }`,
		selected,
		{
			files: { "entity.ts": "export interface Entity { readonly id: string }" },
		}
	);
	expect(result.error).toBeUndefined();
	expect(result.selection?.typeParameters).toEqual(["T"]);
	expect(updated).toContain("type Named<T extends string>");
	expect(updated).toContain("value: Named<T>");
	expect(updated).toContain("import type { Entity } from './entity';");
});

test("[BDD:ETYP-003] a nested alias retains the visible outer generic constraint", async () => {
	const selected = "{ left: T; right: U }";
	const { result, updated } = await analyze(
		`export function outer<T>() { function inner<U extends T>(value: ${selected}) { return value; } return inner; }`,
		selected
	);
	expect(result.error).toBeUndefined();
	expect(result.selection?.typeParameters).toEqual(["U"]);
	expect(updated).toContain("type Named<U extends T>");
	expect(updated.indexOf("type Named")).toBeGreaterThan(
		updated.indexOf("outer<T>() {")
	);
});

for (const [source, selected] of [
	[
		"export function f<T>(value: { values: { [K in keyof T]: T[K] }; first: T }) { return value; }",
		"{ values: { [K in keyof T]: T[K] }; first: T }",
	],
	[
		"export let transform: <T>(value: T) => T extends { value: infer U } ? U : never;",
		"<T>(value: T) => T extends { value: infer U } ? U : never",
	],
	[
		"export function f<T extends { compare: <U>(value: U) => U }>(value: { value: T }) { return value; }",
		"{ value: T }",
	],
	[
		"export function f<T extends string = 'fixed'>(value: { value: T }) { return value; }",
		"{ value: T }",
	],
	[
		"const key: unique symbol = Symbol(); const factory = () => 1; export let value: { [key]: typeof factory };",
		"{ [key]: typeof factory }",
	],
] as const) {
	test(`[BDD:ETYP-003,ETYP-006] moved type binders preserve exact identity: ${selected}`, async () => {
		const { result, updated } = await analyze(source, selected);
		expect(result.error).toBeUndefined();
		expect(result.changes).toHaveLength(2);
		expect(updated).toContain(`= ${selected};`);
	});
}

for (const [source, options] of [
	[
		"export let value: { id: string }; const wrong: number = 'bad';",
		{ noCheck: true },
	],
	["// @ts-ignore\nexport let value: { id: string };", {}],
	[
		"export let value: { id: string };",
		{ emitDecoratorMetadata: true, experimentalDecorators: true },
	],
	[
		"export function f(value: { id: string }) { return value; }",
		{ declaration: true, isolatedDeclarations: true },
	],
] as const) {
	test(`[BDD:ETYP-005,ETYP-006] incomplete type proof refuses with options ${JSON.stringify(options)}`, async () => {
		const { result, updated } = await analyze(source, "{ id: string }", {
			options,
		});
		expect(result.error?.code).toBe("UnsupportedTarget");
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

test("[BDD:ETYP-006] declaration emission retains a valid constrained alias", async () => {
	const { result } = await analyze(
		"export function f<T extends string>(value: { value: T }): T { return value.value; }",
		"{ value: T }",
		{ options: { declaration: true, isolatedDeclarations: true } }
	);
	expect(result.error).toBeUndefined();
	expect(result.changes).toHaveLength(2);
});

test("[BDD:ETYP-004] selected comments, CRLF and UTF-16 source survive exactly", async () => {
	const selected = "{ /* identity */ id: string; // label\r\n value?: number }";
	const { source, start, result, updated } = await analyze(
		`// 🧪\r\nexport let value: ${selected};\r\n`,
		selected
	);
	expect(result.error).toBeUndefined();
	expect(updated).toContain(`type Named = ${selected};`);
	expect(result.selection).toMatchObject({
		start,
		end: start + selected.length,
	});
	const insertion = result.changes.find(
		(change) => change.start === change.end
	);
	const replacement = result.changes.find(
		(change) => change.start !== change.end
	);
	expect(replacement).toEqual({
		start,
		end: start + selected.length,
		newText: "Named",
	});
	expect(insertion).toBeDefined();
	expect(applyTextChanges(source, result.changes)).toBe(updated);
});

for (const source of [
	"export function f<T, U extends T>(value: { value: U }) { return value; }",
	"type T = { id: string }; export function f<T extends { id: string; extra: number }, U extends T>(value: { value: U }) { return value; }",
]) {
	test(`[BDD:ETYP-005,ETYP-006] refuse moved generic constraint capture: ${source}`, async () => {
		const { result, updated } = await analyze(source, "{ value: U }");
		expect(result.error?.code).toBe("UnsupportedTarget");
		if (source.startsWith("type T")) {
			expect(result.error?.message).toContain("binding identity");
		}
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

for (const [source, selected] of [
	["export let value: { id: string };", "id: string"],
	["type Existing = { id: string }; export let value: Existing;", "Existing"],
	["export declare function f(value: { id: string }): void;", "{ id: string }"],
	["export class C { value: { owner: this } | undefined; }", "{ owner: this }"],
] as const) {
	test(`[BDD:ETYP-005] unsupported selection refuses without edits: ${source}`, async () => {
		const { result, updated } = await analyze(source, selected);
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
		expect(updated).toBe(source);
	});
}

for (const name of ["string", "", "not-valid", "Existing"]) {
	test(`[BDD:ETYP-005] reject invalid or capturing alias name ${name}`, async () => {
		const selected = "{ id: Existing }";
		const { result } = await analyze(
			`type Existing = string; export let value: ${selected};`,
			selected,
			{ name }
		);
		expect(result.error).toBeDefined();
		expect(result.changes).toEqual([]);
	});
}

test("[BDD:ETYP-006] valid and invalid assignments retain the same diagnostic outcomes", async () => {
	const selected = "{ readonly id: string; active?: boolean }";
	const planned = await analyze(`export let value: ${selected};`, selected);
	expect(planned.result.error).toBeUndefined();
	const diagnostics = (content: string) => {
		const scope = createTypeAwareLanguageService(
			planned.fixture.path("source.ts"),
			content,
			planned.options,
			planned.project.rootDir
		);
		try {
			return languageServiceErrors(
				scope.service,
				planned.fixture.path("source.ts")
			);
		} finally {
			scope.service.dispose();
		}
	};
	for (const assignment of [
		"{ id: 'kept' }",
		"{ id: 42 }",
		"{ id: 'kept', active: 'wrong' }",
	]) {
		const before = diagnostics(
			`${planned.source}\nconst check: ${selected} = ${assignment};`
		);
		const after = diagnostics(
			`${planned.updated}\nconst check: Named = ${assignment};`
		);
		expect(after).toEqual(before);
		expect(after.length).toBe(assignment === "{ id: 'kept' }" ? 0 : 1);
	}
});

test("[BDD:ETYP-005] extracting the resulting reference does not wrap it in another alias", async () => {
	const first = await analyze(
		"export let value: { id: string };",
		"{ id: string }"
	);
	expect(first.result.error).toBeUndefined();
	const repeated = planTypeExtraction(
		first.fixture.path("source.ts"),
		first.updated,
		first.updated.lastIndexOf("Named"),
		first.updated.lastIndexOf("Named") + 5,
		"Again",
		first.options,
		first.project.rootDir
	);
	expect(repeated.error).toBeDefined();
	expect(repeated.changes).toEqual([]);
});
