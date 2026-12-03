import { expect, test } from "bun:test";
import ts from "typescript";
import {
	partitionModuleStatement,
	typeOnlyModuleStatement,
} from "./module-statement-partition.ts";
import { createSourceFileFromText } from "./source-file.ts";

function partition(text: string, names: string[]) {
	const source = createSourceFileFromText("/project/consumer.ts", text);
	const statement = source.statements[0];
	if (
		!(
			statement &&
			(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
		)
	) {
		throw new Error("Expected static module statement");
	}
	return partitionModuleStatement(
		source,
		statement,
		(binding) => names.includes(binding.imported),
		"./new"
	);
}

for (const kind of ["import", "export"]) {
	test(`type-only ${kind} promotion preserves aliases, comments and attributes`, () => {
		const original = `${kind} { /* leading */ type /* binding */ A as Local, type B /* tail */ } from './old' with { "resolution-mode": "import" };`;
		expect(typeOnlyModuleStatement(original)).toBe(
			`${kind} type { /* leading */ /* binding */ A as Local, B /* tail */ } from './old' with { "resolution-mode": "import" };`
		);
		const explicit = `${kind} type { /* binding */ A as Local } from './old';`;
		expect(typeOnlyModuleStatement(explicit)).toBe(explicit);
	});

	test(`type-only ${kind} promotion retains line comments and exact split defaults`, () => {
		const original = `${kind} { type // keep this line\n A as Local, value } from "./old";`;
		const result = partition(original, ["A"]);
		expect(result.selected).toBe(
			`${kind} { type // keep this line\n A as Local } from "./new";`
		);
		expect(typeOnlyModuleStatement(result.selected ?? "")).toBe(
			`${kind} type { // keep this line\n A as Local } from "./new";`
		);
		expect(result.remaining).toBe(`${kind} { value } from "./old";`);
	});
}

test("[BDD:MDEC-003,MDEC-004] partitions exact named-binding text and preserves attributes", () => {
	const result = partition(
		"import { /* selected */ selected as local /* tail */, /* stay */ other } from './old' with { type: \"javascript\" };",
		["selected"]
	);
	expect(result.selected).toBe(
		"import { /* selected */ selected as local /* tail */ } from './new' with { type: \"javascript\" };"
	);
	expect(result.remaining).toBe(
		"import { /* stay */ other } from './old' with { type: \"javascript\" };"
	);
});

test("[BDD:MDEC-004] keeps default imports with their original module", () => {
	const result = partition(
		'import /* default */ original, { selected, other } from "./old";',
		["selected"]
	);
	expect(result.selected).toBe('import { selected } from "./new";');
	expect(result.remaining).toBe(
		'import /* default */ original, { other } from "./old";'
	);
});

test("[BDD:MDEC-003] copies default and namespace dependency forms without losing aliases", () => {
	const result = partition('import original, * as space from "./old";', [
		"default",
	]);
	expect(result.selected).toBe('import original from "./new";');
	expect(result.remaining).toBe('import * as space from "./old";');
});

test("[BDD:MDEC-004] preserves explicit type modifiers, string names and public aliases", () => {
	const result = partition(
		'export type { "selected" as Public, Other } from "./old";',
		["selected"]
	);
	expect(result.selected).toBe(
		'export type { "selected" as Public } from "./new";'
	);
	expect(result.remaining).toBe('export type { Other } from "./old";');
});

test("[BDD:MDEC-003,MDEC-004] keeps comments containing commas and line-comment boundaries", () => {
	const result = partition(
		'import {\n // first, second\n selected,\n /* unrelated, comment */ other, /* last */\n} from "./old";',
		["selected"]
	);
	expect(result.selected).toContain("// first, second\n selected");
	expect(result.selected).not.toContain("unrelated");
	expect(result.remaining).toContain(
		"/* unrelated, comment */ other, /* last */"
	);
	for (const text of [result.selected, result.remaining]) {
		expect(text).toBeDefined();
		const file = createSourceFileFromText("check.ts", text ?? "");
		expect(file.statements).toHaveLength(1);
	}
});

test("[BDD:MDEC-003] retains the exact statement when all bindings move", () => {
	const original = 'import type { /* A */ A, B, } from "./old";';
	expect(partition(original, ["A", "B"])).toEqual({
		selected: original.replace("./old", "./new"),
		remaining: undefined,
	});
	expect(partition(original, ["absent"])).toEqual({
		selected: undefined,
		remaining: original,
	});
});

for (const names of [["a"], ["b"], ["c"], ["a", "b"], ["a", "c"], ["b", "c"]]) {
	test(`[BDD:MDEC-003,MDEC-004] preserves valid syntax and each binding comment for ${names.join(",")}`, () => {
		const result = partition(
			'import original, { /* A */ a, /* B */ b, /* C */ c, } from "./old";',
			names
		);
		for (const text of [result.selected, result.remaining]) {
			expect(text).toBeDefined();
			expect(
				ts.transpileModule(text ?? "", {
					reportDiagnostics: true,
					compilerOptions: { module: ts.ModuleKind.ESNext },
				}).diagnostics
			).toEqual([]);
		}
		const combined = `${result.selected}\n${result.remaining}`;
		for (const marker of ["/* A */", "/* B */", "/* C */"]) {
			expect(combined.split(marker)).toHaveLength(2);
		}
	});
}
