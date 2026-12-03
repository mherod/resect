import ts from "typescript";
import { hasModifier, isIdentifierName } from "./ast-utils.ts";
import type { RenameRefusal } from "./lexical-rename.ts";
import {
	type ModuleMutationExport,
	type ModuleMutationInventory,
	type ModuleMutationRefusal,
	type ModuleMutationSource,
	type ModuleMutationUsage,
	outsideModuleInputs,
} from "./module-mutation-inventory.ts";
import { createFileScopeLanguageService } from "./source-file.ts";
import {
	applyTextChanges,
	hasOverlappingChanges,
	refuseTextChanges as refusal,
	type TextChange,
} from "./text-changes.ts";

export interface ExportConversionSelection {
	file: string;
	oldName: string;
	newName: string;
	root: ModuleMutationExport;
	source: ModuleMutationSource;
	files: Map<string, ModuleMutationUsage[]>;
}

export interface ExportConversionEdits {
	changes: TextChange[];
	error?: RenameRefusal;
}

/** The root changes its public name. Every explicit consumer retains its own
 * local/public name, so downstream barrel APIs remain identity boundaries. */
export function selectExportConversion(
	inventory: ModuleMutationInventory,
	file: string,
	oldName: string,
	newName: string
): { selection?: ExportConversionSelection; errors: ModuleMutationRefusal[] } {
	const fail = (code: RenameRefusal["code"], message: string) => ({
		errors: [{ file, code, message }],
	});
	if (
		(oldName === "default") === (newName === "default") ||
		!isIdentifierName(oldName) ||
		!isIdentifierName(newName)
	) {
		return fail(
			"InvalidName",
			"Exactly one export name must be default and the other must be an explicit identifier name."
		);
	}
	if (inventory.errors.length > 0) {
		return { errors: inventory.errors };
	}
	const source = inventory.sources.get(file);
	if (!source) {
		return fail(
			"InvalidScope",
			"The selected file is not included in this project."
		);
	}
	const matches = source.exports.filter((entry) => entry.name === oldName);
	const root = matches[0];
	if (matches.length !== 1 || !root) {
		return fail(
			matches.length ? "AmbiguousTarget" : "UnresolvedTarget",
			`Expected one local export named "${oldName}".`
		);
	}
	if (source.exports.some((entry) => entry.name === newName)) {
		return fail("NameConflict", `The module already exports "${newName}".`);
	}
	if (root.kind === "reexport" || root.kind === "namespace") {
		return fail(
			"UnsupportedTarget",
			"Select the local declaration rather than an imported or re-exported root."
		);
	}
	const errors = outsideModuleInputs(inventory);
	const files = new Map<string, ModuleMutationUsage[]>([[file, []]]);
	for (const usage of inventory.consumers.get(file) ?? []) {
		if (
			usage.type === "require-resolve" ||
			usage.type === "import-side-effect"
		) {
			continue;
		}
		if (
			usage.nested ||
			!["import", "import-named", "export-from"].includes(usage.type)
		) {
			errors.push({
				file: usage.file,
				code: "IncompleteCoverage",
				message: `Line ${usage.line}: affected ${usage.type} cannot preserve its export identity during conversion.`,
			});
			continue;
		}
		const usages = files.get(usage.file) ?? [];
		usages.push(usage);
		files.set(usage.file, usages);
	}
	return errors.length > 0
		? { errors }
		: {
				selection: { file, oldName, newName, root, source, files },
				errors,
			};
}

function replaceName(
	source: ts.SourceFile,
	node: ts.Node,
	newText: string
): TextChange {
	return { start: node.getStart(source), end: node.getEnd(), newText };
}

/** Remove only a syntax token and adjacent horizontal whitespace; retain comments. */
function removeToken(
	source: ts.SourceFile,
	node: ts.Node,
	before = false
): TextChange {
	let start = node.getStart(source);
	let end = node.getEnd();
	if (before) {
		while (
			start > 0 &&
			(source.text[start - 1] === " " || source.text[start - 1] === "\t")
		) {
			start--;
		}
	} else {
		while (source.text[end] === " " || source.text[end] === "\t") {
			end++;
		}
	}
	return { start, end, newText: "" };
}

function supportedDeclaration(
	statement: ts.Statement,
	source: ts.SourceFile
): boolean {
	if (
		hasModifier(statement, ts.SyntaxKind.DeclareKeyword) ||
		(ts.canHaveDecorators(statement) &&
			(ts.getDecorators(statement)?.length ?? 0) > 0)
	) {
		return false;
	}
	if (ts.isFunctionDeclaration(statement)) {
		return statement.name !== undefined && statement.body !== undefined;
	}
	if (ts.isClassDeclaration(statement)) {
		return statement.name !== undefined;
	}
	if (ts.isVariableStatement(statement)) {
		const declaration = statement.declarationList.declarations[0];
		return (
			statement.declarationList.getFirstToken(source)?.kind ===
				ts.SyntaxKind.ConstKeyword &&
			statement.declarationList.declarations.length === 1 &&
			declaration !== undefined &&
			ts.isIdentifier(declaration.name) &&
			declaration.initializer !== undefined
		);
	}
	return false;
}

function rootEdits(
	source: ts.SourceFile,
	selection: ExportConversionSelection
): ExportConversionEdits {
	const { root, newName } = selection;
	if (
		source.isDeclarationFile ||
		source.statements.some(
			(statement) =>
				(ts.isExportDeclaration(statement) &&
					statement.moduleSpecifier !== undefined &&
					!statement.exportClause) ||
				(ts.isExportAssignment(statement) && statement.isExportEquals)
		)
	) {
		return refusal(
			"UnsupportedTarget",
			"Ambient, export-equals and export-star root surfaces cannot be converted safely."
		);
	}
	const declarations = selection.source.declarations.filter(
		(entry) => entry.name === root.local
	);
	const declaration = declarations[0];
	if (declarations.length !== 1 || !declaration || declaration.imported) {
		return refusal(
			"UnsupportedTarget",
			"The export must select one named local function, class or initialized single const declaration; anonymous, imported, merged and overloaded roots are unsupported."
		);
	}
	const statement = source.statements.find(
		(candidate) =>
			candidate.getStart(source) <= declaration.position &&
			candidate.getEnd() > declaration.position
	);
	if (!(statement && supportedDeclaration(statement, source))) {
		return refusal(
			"UnsupportedTarget",
			"Only named functions, classes and initialized single identifier const declarations are supported; mutable, destructured, ambient, decorated and type-only roots are refused."
		);
	}
	if (root.kind === "local") {
		for (const entry of source.statements) {
			if (
				!ts.isExportDeclaration(entry) ||
				entry.moduleSpecifier ||
				!entry.exportClause ||
				!ts.isNamedExports(entry.exportClause)
			) {
				continue;
			}
			const element = entry.exportClause.elements.find(
				(item) => item.name.getStart(source) === root.start
			);
			if (!element) {
				continue;
			}
			if (entry.isTypeOnly || element.isTypeOnly) {
				return refusal(
					"UnsupportedTarget",
					"A type-only root export cannot be converted into a value export."
				);
			}
			return {
				changes: [
					replaceName(
						source,
						element.name,
						element.propertyName
							? newName
							: `${element.name.getText(source)} as ${newName}`
					),
				],
			};
		}
		return refusal(
			"StaleSource",
			"The selected local export no longer matches the planned source."
		);
	}
	if (root.kind !== "declaration" && root.kind !== "default") {
		return refusal(
			"UnsupportedTarget",
			"The selected export is not a supported local declaration."
		);
	}
	const modifiers = ts.canHaveModifiers(statement)
		? (ts.getModifiers(statement) ?? [])
		: [];
	const changes = modifiers
		.filter(
			(modifier) =>
				modifier.kind === ts.SyntaxKind.ExportKeyword ||
				modifier.kind === ts.SyntaxKind.DefaultKeyword
		)
		.map((modifier) => removeToken(source, modifier));
	if (changes.length === 0) {
		return refusal(
			"UnsupportedTarget",
			"Default assignment expressions are unsupported; select a named declaration or a live local export list."
		);
	}
	changes.push({
		start: statement.getEnd(),
		end: statement.getEnd(),
		newText: `${source.text.match(/\r?\n/)?.[0] ?? "\n"}export { ${root.local} as ${newName} };`,
	});
	return { changes };
}

function namedImportEdits(
	source: ts.SourceFile,
	statement: ts.ImportDeclaration,
	oldName: string,
	newName: string
): TextChange[] {
	const clause = statement.importClause;
	const bindings = clause?.namedBindings;
	if (!(clause && bindings && ts.isNamedImports(bindings))) {
		return [];
	}
	const selected = bindings.elements.filter(
		(element) => (element.propertyName ?? element.name).text === oldName
	);
	const only = selected[0];
	if (
		newName === "default" &&
		!clause.name &&
		bindings.elements.length === 1 &&
		only &&
		!only.isTypeOnly
	) {
		const changes: TextChange[] = [];
		for (const child of bindings.getChildren(source)) {
			if (
				child.kind === ts.SyntaxKind.OpenBraceToken ||
				child.kind === ts.SyntaxKind.CloseBraceToken
			) {
				changes.push(
					removeToken(
						source,
						child,
						child.kind === ts.SyntaxKind.CloseBraceToken
					)
				);
			} else if (child.kind === ts.SyntaxKind.SyntaxList) {
				for (const token of child.getChildren(source)) {
					if (token.kind === ts.SyntaxKind.CommaToken) {
						changes.push(replaceName(source, token, ""));
					}
				}
			}
		}
		if (only.propertyName) {
			changes.push(removeToken(source, only.propertyName));
			for (const token of only.getChildren(source)) {
				if (token.kind === ts.SyntaxKind.AsKeyword) {
					changes.push(removeToken(source, token));
				}
			}
		}
		return changes;
	}
	return selected.map((element) =>
		replaceName(
			source,
			element.propertyName ?? element.name,
			element.propertyName
				? newName
				: `${newName} as ${element.name.getText(source)}`
		)
	);
}

function defaultImportEdits(
	source: ts.SourceFile,
	statement: ts.ImportDeclaration,
	newName: string
): TextChange[] {
	const clause = statement.importClause;
	const name = clause?.name;
	if (!(clause && name)) {
		return [];
	}
	const imported =
		name.text === newName ? newName : `${newName} as ${name.getText(source)}`;
	const bindings = clause.namedBindings;
	if (!bindings) {
		return [replaceName(source, name, `{ ${imported} }`)];
	}
	const changes = [removeToken(source, name)];
	for (const token of clause.getChildren(source)) {
		if (token.kind === ts.SyntaxKind.CommaToken) {
			changes.push(removeToken(source, token));
		}
	}
	const insertion = bindings.getStart(source) + 1;
	const separator =
		ts.isNamedImports(bindings) && bindings.elements.length > 0 ? "," : "";
	changes.push({
		start: insertion,
		end: insertion,
		newText: ` ${imported}${separator}`,
	});
	return changes;
}

function consumerEdits(
	source: ts.SourceFile,
	usages: ModuleMutationUsage[],
	selection: ExportConversionSelection
): ExportConversionEdits {
	const changes: TextChange[] = [];
	const { oldName, newName } = selection;
	for (const usage of usages) {
		const statement = source.statements.find(
			(candidate) => candidate.getStart(source) === usage.start
		);
		if (
			!(
				statement &&
				(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
			)
		) {
			return refusal(
				"StaleSource",
				"A static consumer no longer matches the planned module statement."
			);
		}
		const importedNames = usage.bindings.map((binding) => binding.imported);
		if (ts.isImportDeclaration(statement) && statement.importClause?.name) {
			importedNames.push("default");
		}
		for (const imported of importedNames) {
			if (
				selection.source.exports.filter((entry) => entry.name === imported)
					.length !== 1
			) {
				return refusal(
					"IncompleteCoverage",
					`Line ${usage.line}: static binding "${imported}" is unresolved or ambiguous before conversion; it must not acquire a different export.`
				);
			}
		}
		if (ts.isImportDeclaration(statement)) {
			changes.push(...namedImportEdits(source, statement, oldName, newName));
			if (oldName === "default") {
				changes.push(...defaultImportEdits(source, statement, newName));
			}
		} else if (
			statement.exportClause &&
			ts.isNamedExports(statement.exportClause)
		) {
			for (const element of statement.exportClause.elements) {
				if ((element.propertyName ?? element.name).text === oldName) {
					changes.push(
						replaceName(
							source,
							element.propertyName ?? element.name,
							element.propertyName
								? newName
								: `${newName} as ${element.name.getText(source)}`
						)
					);
				}
			}
		}
	}
	if (changes.length > 0 && source.isDeclarationFile) {
		return refusal(
			"UnsupportedTarget",
			"Ambient consumer declarations cannot be changed by export conversion."
		);
	}
	return { changes };
}

/** Parse and validate one affected file, releasing both original and virtual
 * compiler snapshots before returning plain, exact text changes. */
export function planExportConversionEdits(
	file: string,
	content: string,
	selection: ExportConversionSelection,
	compilerOptions: ts.CompilerOptions
): ExportConversionEdits {
	const scope = createFileScopeLanguageService(file, content, compilerOptions);
	try {
		const source = scope.service.getProgram()?.getSourceFile(file);
		if (!source) {
			return refusal(
				"InvalidSource",
				"The selected source could not be parsed."
			);
		}
		const root =
			file === selection.file ? rootEdits(source, selection) : { changes: [] };
		if (root.error) {
			return root;
		}
		const consumers = consumerEdits(
			source,
			selection.files.get(file) ?? [],
			selection
		);
		if (consumers.error) {
			return consumers;
		}
		const changes = [...root.changes, ...consumers.changes];
		if (hasOverlappingChanges(changes)) {
			return refusal("OverlappingEdits", "Export conversion edits overlap.");
		}
		scope.update(applyTextChanges(content, changes));
		const diagnostic = scope.service.getSyntacticDiagnostics(file)[0];
		if (diagnostic) {
			return refusal(
				"InvalidSource",
				ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
			);
		}
		return { changes };
	} finally {
		scope.service.dispose();
	}
}
