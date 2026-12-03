import ts from "typescript";
import type { UpdatedReference } from "../types/move.ts";
import type { ProjectConfig } from "../types.ts";
import { removeExtension } from "./constants.ts";
import type { DeclarationMoveSelection } from "./declaration-move-analysis.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import {
	type ModuleMutationInventory,
	type ModuleMutationResolution,
	type ModuleMutationUsage,
	unresolvedStaticBinding,
} from "./module-mutation-inventory.ts";
import {
	joinModuleStatements,
	moduleStatementBindings,
	partitionModuleStatement,
	type StaticModuleStatement,
	typeOnlyModuleStatement,
} from "./module-statement-partition.ts";
import { declarationReach } from "./package-boundary-references.ts";
import {
	calculateNewSpecifier,
	calculateRelativeSpecifier,
	normalizePath,
	type ResolutionContext,
	resolvedModuleIdentity,
	resolveModuleSpecifier,
} from "./resolver.ts";
import { createSourceFileFromText } from "./source-file.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

export interface DeclarationDependency {
	text: string;
	resolution: ModuleMutationResolution;
}

export interface DeclarationMoveEnvironment {
	source: string;
	target: string;
	selection: DeclarationMoveSelection;
	project: ProjectConfig;
	inventory: ModuleMutationInventory;
	resolution: ResolutionContext;
}

function retainEvaluation(
	source: ts.SourceFile,
	statement: StaticModuleStatement
): string {
	const clause = ts.isImportDeclaration(statement)
		? statement.importClause
		: statement.exportClause;
	if (!clause) {
		return statement.getText(source);
	}
	const start = statement.getStart(source);
	return applyTextChanges(statement.getText(source), [
		{
			start: clause.getStart(source) - start,
			end: clause.getEnd() - start,
			newText: "{}",
		},
	]);
}

export function declarationSpecifier(
	environment: DeclarationMoveEnvironment,
	fromFile: string,
	oldSpecifier: string,
	oldTarget: string,
	newTarget: string
): string {
	const { project, resolution } = environment;
	// Declaration movement preserves emitted module spellings without changing
	// the established extension policy of whole-file move/alias callers.
	const outputStyle = (specifier: string): string => {
		if (
			!(
				/\.(?:js|jsx|mjs|cjs)$/u.test(oldSpecifier) &&
				/\.(?:ts|tsx|mts|cts)$/u.test(newTarget) &&
				/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u.test(specifier)
			)
		) {
			return specifier;
		}
		let extension = ".js";
		if (newTarget.endsWith(".mts")) {
			extension = ".mjs";
		} else if (newTarget.endsWith(".cts")) {
			extension = ".cjs";
		} else if (
			newTarget.endsWith(".tsx") &&
			project.compilerOptions.jsx === ts.JsxEmit.Preserve
		) {
			extension = ".jsx";
		}
		return removeExtension(specifier) + extension;
	};
	let candidate = outputStyle(
		calculateNewSpecifier(oldSpecifier, fromFile, oldTarget, newTarget, project)
	);
	let resolved = resolveModuleSpecifier(
		candidate,
		fromFile,
		project,
		resolution
	);
	if (
		resolved.kind !== "resolved" ||
		normalizePath(resolved.path) !== newTarget
	) {
		candidate = outputStyle(
			calculateRelativeSpecifier(fromFile, newTarget, oldSpecifier)
		);
		resolved = resolveModuleSpecifier(candidate, fromFile, project, resolution);
	}
	if (
		resolved.kind !== "resolved" ||
		normalizePath(resolved.path) !== newTarget
	) {
		throw new Error(
			`Cannot preserve the module identity of "${oldSpecifier}" from the proposed destination.`
		);
	}
	return candidate;
}

export function prepareDeclarationDependencies(
	content: string,
	environment: DeclarationMoveEnvironment
): {
	dependencies: DeclarationDependency[];
	changes: TextChange[];
	error?: RenameRefusal;
} {
	const {
		source: file,
		target,
		selection,
		project,
		inventory,
		resolution,
	} = environment;
	const source = createSourceFileFromText(file, content);
	const dependencies: DeclarationDependency[] = [];
	const changes: TextChange[] = [];
	const fail = (message: string) => ({
		dependencies: [],
		changes: [],
		error: { code: "IncompleteCoverage" as const, message },
	});
	for (const dependency of selection.imports) {
		const statement = source.statements.find(
			(entry) => entry.getStart(source) === dependency.start
		);
		if (
			!(
				statement &&
				ts.isImportDeclaration(statement) &&
				ts.isStringLiteralLike(statement.moduleSpecifier)
			)
		) {
			return fail(
				"An imported dependency no longer matches its selected source."
			);
		}
		const oldSpecifier = statement.moduleSpecifier.text;
		const original = inventory.sources
			.get(file)
			?.resolutions.find((entry) => entry.specifier === oldSpecifier);
		if (!original || original.kind === "asset") {
			return fail(
				`Dependency "${oldSpecifier}" has no supported module identity.`
			);
		}
		let nextSpecifier = oldSpecifier;
		try {
			if (original.kind === "resolved" && original.target) {
				const dependencySource = inventory.sources.get(original.target);
				const imported = moduleStatementBindings(source, statement)
					.filter((binding) => dependency.locals.includes(binding.local))
					.map((binding) => binding.imported);
				if (
					!dependencySource ||
					unresolvedStaticBinding(dependencySource, imported) !== undefined
				) {
					return fail(
						`Dependency "${oldSpecifier}" does not prove every required imported binding.`
					);
				}
				nextSpecifier = declarationSpecifier(
					environment,
					target,
					oldSpecifier,
					original.target,
					original.target
				);
			} else if (
				!original.identity ||
				resolvedModuleIdentity(oldSpecifier, target, project, resolution) !==
					original.identity
			) {
				return fail(
					`External dependency "${oldSpecifier}" does not prove the same identity at the destination.`
				);
			}
		} catch (error) {
			return fail(error instanceof Error ? error.message : String(error));
		}
		const copied = partitionModuleStatement(
			source,
			statement,
			(binding) => dependency.locals.includes(binding.local),
			nextSpecifier
		).selected;
		if (!copied) {
			return fail("A dependency import has no selected local bindings.");
		}
		dependencies.push({
			text:
				selection.kind === "function"
					? copied
					: typeOnlyModuleStatement(copied),
			resolution: { ...original, file: target, specifier: nextSpecifier },
		});
		const removed = partitionModuleStatement(
			source,
			statement,
			(binding) =>
				dependency.locals.includes(binding.local) &&
				!dependency.retained.includes(binding.local)
		);
		if (removed.selected) {
			const remaining =
				removed.remaining ??
				(selection.kind !== "function" &&
				declarationReach(
					statement,
					project.compilerOptions.verbatimModuleSyntax === true
				) !== "type-only"
					? retainEvaluation(source, statement)
					: "");
			changes.push({
				start: statement.getStart(source),
				end: statement.getEnd(),
				newText: remaining,
			});
		}
	}
	return { dependencies, changes };
}

function localReexport(text: string, name: string): string | undefined {
	const source = createSourceFileFromText("statement.ts", text);
	const statement = source.statements[0];
	if (
		!(
			statement &&
			ts.isExportDeclaration(statement) &&
			statement.moduleSpecifier
		) ||
		statement.attributes
	) {
		return undefined;
	}
	const aliases = partitionModuleStatement(
		source,
		statement,
		(binding) => binding.local !== name
	).selected;
	if (!aliases) {
		return "";
	}
	const parsed = createSourceFileFromText("statement.ts", aliases);
	const exported = parsed.statements[0];
	if (
		!(exported && ts.isExportDeclaration(exported) && exported.moduleSpecifier)
	) {
		return undefined;
	}
	const from = exported
		.getChildren(parsed)
		.find((child) => child.kind === ts.SyntaxKind.FromKeyword);
	return from
		? applyTextChanges(aliases, [
				{
					start: from.getStart(parsed),
					end: exported.moduleSpecifier.getEnd(),
					newText: "",
				},
			])
		: undefined;
}

export function declarationConsumerChanges(
	content: string,
	file: string,
	usages: ModuleMutationUsage[],
	environment: DeclarationMoveEnvironment
): {
	changes: TextChange[];
	references: UpdatedReference[];
	error?: RenameRefusal;
} {
	const { selection, target, project } = environment;
	const source = createSourceFileFromText(file, content);
	const changes: TextChange[] = [];
	const references: UpdatedReference[] = [];
	const fail = (message: string) => ({
		changes: [],
		references: [],
		error: { code: "UnsupportedTarget" as const, message },
	});
	for (const usage of usages) {
		const statement = source.statements.find(
			(entry) => entry.getStart(source) === usage.start
		);
		if (
			!(
				statement &&
				(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
			)
		) {
			return fail(
				"An affected consumer no longer matches its static module statement."
			);
		}
		const bindings = moduleStatementBindings(source, statement);
		const originalModule = environment.inventory.sources.get(
			environment.source
		);
		if (
			!originalModule ||
			unresolvedStaticBinding(
				originalModule,
				bindings.map((binding) => binding.imported)
			) !== undefined
		) {
			return {
				changes: [],
				references: [],
				error: {
					code: "IncompleteCoverage",
					message: `Line ${usage.line}: an affected static binding is unresolved or ambiguous before movement.`,
				},
			};
		}
		const selected = bindings.filter(
			(binding) => binding.imported === selection.name
		);
		if (
			selection.kind !== "function" &&
			selected.some((binding) => !binding.typeOnly)
		) {
			return fail(
				"Consumers of a moved type require explicit type-only bindings."
			);
		}
		let specifier: string;
		try {
			specifier =
				file === target
					? usage.specifier
					: declarationSpecifier(
							environment,
							file,
							usage.specifier,
							environment.source,
							target
						);
		} catch (error) {
			return fail(error instanceof Error ? error.message : String(error));
		}
		const split = partitionModuleStatement(
			source,
			statement,
			(binding) => binding.imported === selection.name,
			specifier
		);
		if (!split.selected) {
			return fail("An affected consumer lost its selected binding.");
		}
		let moved =
			selection.kind === "function"
				? split.selected
				: typeOnlyModuleStatement(split.selected);
		if (file === target) {
			if (ts.isImportDeclaration(statement)) {
				if (selected.some((binding) => binding.local !== selection.name)) {
					return fail(
						"An aliased destination import would conflict with the relocated declaration identity."
					);
				}
				moved = "";
			} else {
				const local = localReexport(moved, selection.name);
				if (local === undefined) {
					return fail(
						"Destination re-export attributes cannot be preserved on a local declaration."
					);
				}
				moved = local;
			}
		}
		const remaining =
			split.remaining ??
			(selection.kind !== "function" &&
			declarationReach(
				statement,
				project.compilerOptions.verbatimModuleSyntax === true
			) !== "type-only"
				? retainEvaluation(source, statement)
				: "");
		changes.push({
			start: statement.getStart(source),
			end: statement.getEnd(),
			newText: joinModuleStatements(source, statement, [moved, remaining]),
		});
		references.push({
			file,
			line: usage.line,
			oldSpecifier: usage.specifier,
			newSpecifier: file === target ? "(local declaration)" : specifier,
		});
	}
	return { changes, references };
}
