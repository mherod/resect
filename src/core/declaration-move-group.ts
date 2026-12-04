import ts from "typescript";
import { blockScopedDeclarationKind, hasModifier } from "./ast-utils.ts";
import {
	analyzeDeclarationMove,
	type DeclarationMoveSelection,
} from "./declaration-move-analysis.ts";
import {
	identifierAt,
	identifierSymbol,
	isLexicalIdentifier,
} from "./lexical-identifiers.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import { moduleStatementBindings } from "./module-statement-partition.ts";
import { createFileScopeLanguageService } from "./source-file.ts";
import { detachText } from "./text-changes.ts";

export interface DeclarationGroupMember {
	name: string;
	position: number;
	kind: DeclarationMoveSelection["kind"] | "unsupported";
	selected: boolean;
	requiredBy: number[];
	sourceReferences: number[];
}

export interface DeclarationDependencyGroup {
	declarations: DeclarationGroupMember[];
	imports: { specifier: string; locals: string[]; retained: string[] }[];
	importBacks: { name: string; typeOnly: boolean }[];
	exports: {
		name: string;
		added: boolean;
		reason: "original" | "primary" | "source-reference";
	}[];
}

interface GroupNode {
	name: ts.Identifier;
	statement: ts.Statement;
	kind: DeclarationGroupMember["kind"];
	exported: boolean;
}

function groupImports(
	file: string,
	source: ts.SourceFile,
	service: ts.LanguageService,
	insideSelection: (position: number) => boolean
): DeclarationDependencyGroup["imports"] {
	const imports: DeclarationDependencyGroup["imports"] = [];
	for (const statement of source.statements) {
		if (
			!(
				ts.isImportDeclaration(statement) &&
				ts.isStringLiteralLike(statement.moduleSpecifier)
			)
		) {
			continue;
		}
		const locals: string[] = [];
		const retained: string[] = [];
		for (const binding of moduleStatementBindings(source, statement)) {
			const references =
				service
					.findReferences(file, binding.position)
					?.flatMap((entry) => entry.references)
					.filter((entry) => entry.fileName === file && !entry.isDefinition) ??
				[];
			const transferred = references.some((entry) =>
				insideSelection(entry.textSpan.start)
			);
			if (transferred) {
				locals.push(binding.local);
			}
			if (
				!transferred ||
				references.some((entry) => !insideSelection(entry.textSpan.start))
			) {
				retained.push(binding.local);
			}
		}
		if (locals.length) {
			imports.push({
				specifier: detachText(statement.moduleSpecifier.text),
				locals,
				retained,
			});
		}
	}
	return imports;
}

function groupNodes(
	source: ts.SourceFile,
	checker: ts.TypeChecker
): Map<ts.Symbol, GroupNode> {
	const nodes = new Map<ts.Symbol, GroupNode>();
	const add = (
		name: ts.DeclarationName | undefined,
		statement: ts.Statement,
		kind: GroupNode["kind"]
	) => {
		if (!(name && ts.isIdentifier(name))) {
			return;
		}
		const symbol = checker.getSymbolAtLocation(name);
		if (symbol) {
			nodes.set(symbol, {
				name,
				statement,
				kind,
				exported: hasModifier(statement, ts.SyntaxKind.ExportKeyword),
			});
		}
	};
	for (const statement of source.statements) {
		if (ts.isVariableStatement(statement)) {
			for (const declaration of statement.declarationList.declarations) {
				add(
					declaration.name,
					statement,
					blockScopedDeclarationKind(statement.declarationList) === "const"
						? "constant"
						: "unsupported"
				);
			}
		} else if (ts.isFunctionDeclaration(statement)) {
			add(statement.name, statement, "function");
		} else if (ts.isTypeAliasDeclaration(statement)) {
			add(statement.name, statement, "type");
		} else if (ts.isInterfaceDeclaration(statement)) {
			add(statement.name, statement, "interface");
		} else if (
			ts.isClassDeclaration(statement) ||
			ts.isEnumDeclaration(statement) ||
			ts.isModuleDeclaration(statement)
		) {
			add(statement.name, statement, "unsupported");
		}
	}
	return nodes;
}

function discoverGroup(
	file: string,
	content: string,
	positions: number[],
	options: ts.CompilerOptions
): { group?: DeclarationDependencyGroup; error?: RenameRefusal } {
	const scope = createFileScopeLanguageService(file, content, options);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (
			!(program && source) ||
			program.getSyntacticDiagnostics(source).length > 0
		) {
			return {
				error: {
					code: "InvalidSource",
					message: "Group selection requires valid TypeScript syntax.",
				},
			};
		}
		const checker = program.getTypeChecker();
		const nodes = groupNodes(source, checker);
		const selected = new Set<GroupNode>();
		let primary: GroupNode | undefined;
		for (const position of positions) {
			const name = identifierAt(source, position);
			const symbol = name && identifierSymbol(name, checker);
			if (symbol && symbol.declarations?.length !== 1) {
				return {
					error: {
						code: "AmbiguousTarget",
						message:
							"Merged or overloaded declaration identity cannot be moved.",
					},
				};
			}
			const node = symbol && nodes.get(symbol);
			if (name !== node?.name || !node || selected.has(node)) {
				return {
					error: {
						code: "InvalidPosition",
						message: `Position ${position} must select a distinct top-level declaration name.`,
					},
				};
			}
			selected.add(node);
			primary ??= node;
		}
		const spans = [...selected].map((member) => ({
			start: member.statement.getStart(source),
			end: member.statement.getEnd(),
		}));
		const insideSelection = (position: number) =>
			spans.some((span) => position >= span.start && position < span.end);
		const queue = [...selected];
		const discovered = new Set(queue);
		const requiredBy = new Map<GroupNode, Set<number>>();
		for (const current of queue) {
			const visit = (node: ts.Node): void => {
				if (
					node !== current.name &&
					ts.isIdentifier(node) &&
					isLexicalIdentifier(node)
				) {
					const symbol = identifierSymbol(node, checker);
					const dependency = symbol && nodes.get(symbol);
					if (dependency && node !== dependency.name) {
						const callers = requiredBy.get(dependency) ?? new Set<number>();
						callers.add(current.name.getStart(source));
						requiredBy.set(dependency, callers);
						if (!discovered.has(dependency)) {
							discovered.add(dependency);
							queue.push(dependency);
						}
					}
				}
				ts.forEachChild(node, visit);
			};
			visit(current.statement);
		}
		const declarations = queue
			.map((node) => {
				const position = node.name.getStart(source);
				const references =
					scope.service
						.findReferences(file, position)
						?.flatMap((entry) => entry.references) ?? [];
				return {
					name: detachText(node.name.text),
					position,
					kind: node.kind,
					selected: selected.has(node),
					requiredBy: [...(requiredBy.get(node) ?? [])].sort(
						(left, right) => left - right
					),
					sourceReferences: references
						.filter(
							(entry) =>
								entry.fileName === file &&
								!entry.isDefinition &&
								!insideSelection(entry.textSpan.start)
						)
						.map((entry) => entry.textSpan.start)
						.sort((left, right) => left - right),
				};
			})
			.sort((left, right) => left.position - right.position);
		const exports: DeclarationDependencyGroup["exports"] = [];
		for (const node of selected) {
			const fact = declarations.find(
				(entry) => entry.position === node.name.getStart(source)
			);
			if (node.exported) {
				exports.push({
					name: detachText(node.name.text),
					added: false,
					reason: "original",
				});
			} else if (node === primary) {
				exports.push({
					name: detachText(node.name.text),
					added: true,
					reason: "primary",
				});
			} else if (fact?.sourceReferences.length) {
				exports.push({
					name: detachText(node.name.text),
					added: true,
					reason: "source-reference",
				});
			}
		}
		return {
			group: {
				declarations,
				imports: groupImports(file, source, scope.service, insideSelection),
				exports,
				importBacks: declarations
					.filter(
						(entry) => entry.selected && entry.sourceReferences.length > 0
					)
					.map((entry) => ({
						name: entry.name,
						typeOnly: entry.kind === "type" || entry.kind === "interface",
					})),
			},
		};
	} finally {
		scope.service.dispose();
	}
}

/** Report the exact local closure; only explicitly selected bindings may move. */
export function analyzeDeclarationGroup(
	file: string,
	content: string,
	position: number,
	options: ts.CompilerOptions,
	additionalPositions?: readonly number[]
): {
	selections?: DeclarationMoveSelection[];
	group?: DeclarationDependencyGroup;
	error?: RenameRefusal;
} {
	if (additionalPositions === undefined) {
		const single = analyzeDeclarationMove(file, content, position, options);
		if (single.selection) {
			return { selections: [single.selection] };
		}
		if (!single.error?.message.startsWith("Local dependency")) {
			return { error: single.error };
		}
	}
	if (
		additionalPositions !== undefined &&
		!Array.isArray(additionalPositions)
	) {
		return {
			error: {
				code: "InvalidPosition",
				message:
					"Additional positions must be an array of declaration-name offsets.",
			},
		};
	}
	const positions = [position, ...(additionalPositions ?? [])];
	if (
		positions.some(
			(offset) =>
				!Number.isInteger(offset) || offset < 0 || offset >= content.length
		)
	) {
		return {
			error: {
				code: "InvalidPosition",
				message:
					"Every selected position must be a valid zero-based UTF-16 name offset.",
			},
		};
	}
	const discovery = discoverGroup(file, content, positions, options);
	if (!discovery.group) {
		return discovery;
	}
	const group = discovery.group;
	const report =
		additionalPositions !== undefined ||
		group.declarations.some((entry) => !entry.selected)
			? group
			: undefined;
	const missing = group.declarations.filter((entry) => !entry.selected);
	if (missing.length > 0) {
		return {
			group: report,
			error: {
				code: "UnsupportedTarget",
				message: `Local dependency ${missing.map((entry) => entry.name).join(", ")} must be imported before its declaration can move, or explicitly selected with --with-position (${missing.map((entry) => entry.position).join(", ")}).`,
			},
		};
	}
	const selections: DeclarationMoveSelection[] = [];
	for (const member of group.declarations) {
		const analysis = analyzeDeclarationMove(
			file,
			content,
			member.position,
			options,
			positions.length > 1 ? positions : undefined
		);
		if (!analysis.selection) {
			return { group: report, error: analysis.error };
		}
		selections.push({
			...analysis.selection,
			exportAtDestination: group.exports.some(
				(entry) => entry.name === member.name
			),
		});
	}
	return { selections, group: report };
}

/** Merge import bindings once so noncontiguous group members never create overlapping edits. */
export function mergeDeclarationImports(
	selections: readonly DeclarationMoveSelection[]
): DeclarationMoveSelection["imports"] {
	const imports = new Map<
		number,
		{ locals: Set<string>; retained: Set<string> }
	>();
	for (const selection of selections) {
		for (const dependency of selection.imports) {
			const entry = imports.get(dependency.start) ?? {
				locals: new Set<string>(),
				retained: new Set<string>(),
			};
			for (const local of dependency.locals) {
				entry.locals.add(local);
			}
			for (const local of dependency.retained) {
				entry.retained.add(local);
			}
			imports.set(dependency.start, entry);
		}
	}
	return [...imports]
		.sort(([left], [right]) => left - right)
		.map(([start, entry]) => ({
			start,
			locals: [...entry.locals],
			retained: [...entry.retained],
		}));
}
