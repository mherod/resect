import ts from "typescript";
import { createSourceFileFromText } from "./source-file.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

export type StaticModuleStatement = ts.ImportDeclaration | ts.ExportDeclaration;

export interface ModuleStatementBinding {
	imported: string;
	local: string;
	position: number;
	typeOnly: boolean;
	kind: "default" | "namespace" | "named";
}

/** Promote a caller-proven type-only statement while retaining its binding trivia. */
export function typeOnlyModuleStatement(text: string): string {
	const source = createSourceFileFromText("statement.ts", text);
	const statement = source.statements[0];
	if (
		!(
			statement &&
			(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
		)
	) {
		throw new Error("Expected a static module statement.");
	}
	if (
		ts.isImportDeclaration(statement)
			? statement.importClause?.isTypeOnly
			: statement.isTypeOnly
	) {
		return text;
	}
	const keyword = statement.getFirstToken(source);
	if (!keyword) {
		throw new Error("A module statement requires its keyword.");
	}
	const changes: TextChange[] = [
		{ start: keyword.getEnd(), end: keyword.getEnd(), newText: " type" },
	];
	const named = ts.isImportDeclaration(statement)
		? statement.importClause?.namedBindings
		: statement.exportClause;
	if (named && (ts.isNamedImports(named) || ts.isNamedExports(named))) {
		for (const element of named.elements) {
			const token = element.isTypeOnly
				? element.getFirstToken(source)
				: undefined;
			if (token?.kind === ts.SyntaxKind.TypeKeyword) {
				const end = token.getEnd();
				const separator = text[end];
				changes.push({
					start: token.getStart(source),
					end: end + (separator === " " || separator === "\t" ? 1 : 0),
					newText: "",
				});
			}
		}
	}
	return applyTextChanges(text, changes);
}

/** Keep split statements on the original line-ending and whitespace indentation. */
export function joinModuleStatements(
	source: ts.SourceFile,
	statement: StaticModuleStatement,
	parts: (string | undefined)[]
): string {
	const start = statement.getStart(source);
	const line = source.getLineAndCharacterOfPosition(start);
	const prefix = source.text.slice(start - line.character, start);
	const indent = /^[\t ]*$/u.test(prefix) ? prefix : "";
	const newline = source.text.match(/\r?\n/u)?.[0] ?? "\n";
	return parts.filter(Boolean).join(newline + indent);
}

export function moduleStatementBindings(
	source: ts.SourceFile,
	statement: StaticModuleStatement
): ModuleStatementBinding[] {
	const result: ModuleStatementBinding[] = [];
	let named: ts.NamedImports | ts.NamedExports | undefined;
	let typeOnly = false;
	if (ts.isImportDeclaration(statement)) {
		const clause = statement.importClause;
		typeOnly = clause?.isTypeOnly === true;
		if (clause?.name) {
			result.push({
				imported: "default",
				local: clause.name.text,
				position: clause.name.getStart(source),
				typeOnly,
				kind: "default",
			});
		}
		const bindings = clause?.namedBindings;
		if (bindings && ts.isNamespaceImport(bindings)) {
			result.push({
				imported: "*",
				local: bindings.name.text,
				position: bindings.name.getStart(source),
				typeOnly,
				kind: "namespace",
			});
		} else {
			named = bindings;
		}
	} else {
		typeOnly = statement.isTypeOnly;
		if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
			named = statement.exportClause;
		}
	}
	for (const element of named?.elements ?? []) {
		result.push({
			imported: (element.propertyName ?? element.name).text,
			local: element.name.text,
			position: element.name.getStart(source),
			typeOnly: typeOnly || element.isTypeOnly,
			kind: "named",
		});
	}
	return result;
}

/** Exact AST-separated list chunks; commas in nested syntax/comments are not separators. */
export function commaListParts(
	source: ts.SourceFile,
	owner: ts.Node,
	elements: ts.NodeArray<ts.Node>
): { start: number; end: number; chunks: string[]; trailing: string } {
	const children = owner.getChildren(source);
	const listIndex = children.findIndex(
		(child) =>
			child.kind === ts.SyntaxKind.SyntaxList &&
			child.pos === elements.pos &&
			child.end === elements.end
	);
	const list = children[listIndex];
	const open = children[listIndex - 1];
	const close = children[listIndex + 1];
	if (!(list && open && close)) {
		throw new Error("Expected a delimited AST list.");
	}
	const commas = list
		.getChildren(source)
		.filter((child) => child.kind === ts.SyntaxKind.CommaToken);
	const trailing =
		elements.length > 0 && commas.length === elements.length
			? commas.at(-1)
			: undefined;
	let trailingText = "";
	if (trailing) {
		trailingText = `,${source.text.slice(trailing.getEnd(), close.getStart(source))}`;
	} else if (elements.length === 0) {
		trailingText = source.text.slice(open.getEnd(), close.getStart(source));
	}
	return {
		start: open.getEnd(),
		end: close.getStart(source),
		chunks: elements.map((element, index) =>
			source.text.slice(
				element.getFullStart(),
				commas[index]?.getStart(source) ?? close.getStart(source)
			)
		),
		trailing: trailingText,
	};
}

function namedSubsetChange(
	source: ts.SourceFile,
	named: ts.NamedImports | ts.NamedExports,
	positions: ReadonlySet<number>
): TextChange | undefined {
	const kept = named.elements.filter((element) =>
		positions.has(element.name.getStart(source))
	);
	if (kept.length === named.elements.length) {
		return undefined;
	}
	const parts = commaListParts(source, named, named.elements);
	const chunks: string[] = [];
	for (const [index, element] of named.elements.entries()) {
		if (positions.has(element.name.getStart(source))) {
			chunks.push(parts.chunks[index] ?? "");
		}
	}
	let newText = chunks.join(",");
	const last = named.elements.at(-1);
	if (last && positions.has(last.name.getStart(source))) {
		newText += parts.trailing;
	}
	if (newText && !/\s$/u.test(newText)) {
		newText += " ";
	}
	return { start: parts.start, end: parts.end, newText };
}

export function quotedSpecifier(value: string, quote: string): string {
	const json = JSON.stringify(value);
	return quote === "'"
		? `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
		: json;
}

function renderSubset(
	source: ts.SourceFile,
	statement: StaticModuleStatement,
	bindings: ModuleStatementBinding[],
	positions: ReadonlySet<number>,
	specifier?: string
): string | undefined {
	if (!bindings.some((binding) => positions.has(binding.position))) {
		return undefined;
	}
	const changes: TextChange[] = [];
	if (ts.isImportDeclaration(statement)) {
		const clause = statement.importClause;
		const named = clause?.namedBindings;
		const keepDefault =
			!!clause?.name && positions.has(clause.name.getStart(source));
		const keepNamed = bindings.some(
			(binding) => binding.kind !== "default" && positions.has(binding.position)
		);
		const comma = clause
			?.getChildren(source)
			.find((child) => child.kind === ts.SyntaxKind.CommaToken);
		if (clause?.name && named && comma) {
			if (!keepDefault) {
				changes.push({
					start: clause.name.getFullStart(),
					end: comma.getEnd(),
					newText: "",
				});
			} else if (!keepNamed) {
				changes.push({
					start: comma.getStart(source),
					end: named.getEnd(),
					newText: "",
				});
			}
		}
		if (keepNamed && named && ts.isNamedImports(named)) {
			const change = namedSubsetChange(source, named, positions);
			if (change) {
				changes.push(change);
			}
		}
	} else if (
		statement.exportClause &&
		ts.isNamedExports(statement.exportClause)
	) {
		const change = namedSubsetChange(source, statement.exportClause, positions);
		if (change) {
			changes.push(change);
		}
	}
	const module = statement.moduleSpecifier;
	if (specifier !== undefined && module && ts.isStringLiteralLike(module)) {
		changes.push({
			start: module.getStart(source),
			end: module.getEnd(),
			newText: quotedSpecifier(
				specifier,
				source.text[module.getStart(source)] ?? '"'
			),
		});
	}
	const start = statement.getStart(source);
	return applyTextChanges(
		source.text.slice(start, statement.getEnd()),
		changes.map((change) => ({
			...change,
			start: change.start - start,
			end: change.end - start,
		}))
	);
}

/** Split by exact syntax spans: aliases, binding comments, type tokens and attributes survive. */
export function partitionModuleStatement(
	source: ts.SourceFile,
	statement: StaticModuleStatement,
	choose: (binding: ModuleStatementBinding) => boolean,
	newSpecifier?: string
): { selected?: string; remaining?: string } {
	const bindings = moduleStatementBindings(source, statement);
	const selected = new Set(
		bindings.filter(choose).map((binding) => binding.position)
	);
	const remaining = new Set(
		bindings
			.filter((binding) => !selected.has(binding.position))
			.map((binding) => binding.position)
	);
	return {
		selected: renderSubset(source, statement, bindings, selected, newSpecifier),
		remaining:
			bindings.length === 0
				? statement.getText(source)
				: renderSubset(source, statement, bindings, remaining),
	};
}
