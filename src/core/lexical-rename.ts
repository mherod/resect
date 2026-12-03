import ts from "typescript";
import { hasModifier } from "./ast-utils.ts";
import { createFileScopeLanguageService, parentOf } from "./source-file.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

export type RenameRefusalCode =
	| "InvalidPosition"
	| "InvalidName"
	| "NameMismatch"
	| "InvalidScope"
	| "InvalidSource"
	| "UnresolvedTarget"
	| "UnsupportedTarget"
	| "AmbiguousTarget"
	| "NameConflict"
	| "OverlappingEdits"
	| "IncompleteCoverage"
	| "StaleSource";

export interface RenameRefusal {
	code: RenameRefusalCode;
	message: string;
}

export interface LexicalRenamePlan {
	changes: TextChange[];
	error?: RenameRefusal;
}

interface RenameChange extends TextChange {
	identifierOffset: number;
}

interface IdentifierIdentity {
	start: number;
	text: string;
	declarations: string[];
	selected: boolean;
}

interface RenameTarget {
	identifier: ts.Identifier;
	symbol: ts.Symbol;
	declaration: ts.Declaration;
}

type DeclarationMeaning = "type" | "value" | "both";

function refusal(code: RenameRefusalCode, message: string): LexicalRenamePlan {
	return { changes: [], error: { code, message } };
}

function identifierAt(
	source: ts.SourceFile,
	position: number
): ts.Identifier | undefined {
	const visit = (node: ts.Node): ts.Identifier | undefined => {
		if (position < node.getStart(source) || position >= node.getEnd()) {
			return undefined;
		}
		return ts.isIdentifier(node) ? node : ts.forEachChild(node, visit);
	};
	return visit(source);
}

/** Property names and labels are not lexical references, even when the checker
 * associates a symbol with them. Computed keys still visit their expressions. */
function isLexicalIdentifier(node: ts.Identifier): boolean {
	const parent = parentOf(node);
	if (!parent) {
		return false;
	}
	if (
		((ts.isPropertyAccessExpression(parent) || ts.isQualifiedName(parent)) &&
			(ts.isPropertyAccessExpression(parent) ? parent.name : parent.right) ===
				node) ||
		(ts.isBindingElement(parent) && parent.propertyName === node) ||
		(ts.isImportSpecifier(parent) && parent.propertyName === node) ||
		(ts.isExportSpecifier(parent) &&
			(parent.parent.parent.moduleSpecifier !== undefined ||
				(parent.name === node && parent.propertyName !== undefined))) ||
		((ts.isLabeledStatement(parent) ||
			ts.isBreakStatement(parent) ||
			ts.isContinueStatement(parent)) &&
			parent.label === node) ||
		(ts.isJsxAttribute(parent) && parent.name === node) ||
		ts.isJsxNamespacedName(parent)
	) {
		return false;
	}
	return !(
		(ts.isPropertyAssignment(parent) ||
			ts.isPropertyDeclaration(parent) ||
			ts.isPropertySignature(parent) ||
			ts.isMethodDeclaration(parent) ||
			ts.isMethodSignature(parent) ||
			ts.isGetAccessorDeclaration(parent) ||
			ts.isSetAccessorDeclaration(parent) ||
			ts.isEnumMember(parent)) &&
		parent.name === node
	);
}

function identifierSymbol(
	node: ts.Identifier,
	checker: ts.TypeChecker
): ts.Symbol | undefined {
	const parent = parentOf(node);
	if (parent && ts.isShorthandPropertyAssignment(parent)) {
		return checker.getShorthandAssignmentValueSymbol(parent);
	}
	if (parent && ts.isExportSpecifier(parent)) {
		return checker.getExportSpecifierLocalTargetSymbol(parent);
	}
	return checker.getSymbolAtLocation(node);
}

function declarationMeaning(declaration: ts.Declaration): DeclarationMeaning {
	if (
		ts.isTypeAliasDeclaration(declaration) ||
		ts.isInterfaceDeclaration(declaration) ||
		ts.isTypeParameterDeclaration(declaration)
	) {
		return "type";
	}
	if (
		ts.isVariableDeclaration(declaration) ||
		ts.isBindingElement(declaration) ||
		ts.isParameter(declaration) ||
		ts.isFunctionDeclaration(declaration) ||
		ts.isFunctionExpression(declaration)
	) {
		return "value";
	}
	return "both";
}

function meaningsOverlap(
	left: DeclarationMeaning,
	right: DeclarationMeaning
): boolean {
	return left === "both" || right === "both" || left === right;
}

function bindingOwner(declaration: ts.Declaration): ts.Node {
	let current: ts.Node = declaration;
	while (
		ts.isBindingElement(current) ||
		ts.isObjectBindingPattern(current) ||
		ts.isArrayBindingPattern(current)
	) {
		const parent = parentOf(current);
		if (!parent) {
			break;
		}
		current = parent;
	}
	return current;
}

function supportedDeclaration(declaration: ts.Declaration): boolean {
	const owner = bindingOwner(declaration);
	if (ts.isParameter(owner)) {
		return !ts.isParameterPropertyDeclaration(owner, owner.parent);
	}
	return (
		ts.isVariableDeclaration(owner) ||
		ts.isFunctionDeclaration(owner) ||
		ts.isFunctionExpression(owner) ||
		ts.isClassDeclaration(owner) ||
		ts.isClassExpression(owner) ||
		ts.isTypeAliasDeclaration(owner) ||
		ts.isInterfaceDeclaration(owner) ||
		ts.isTypeParameterDeclaration(owner)
	);
}

function hasForbiddenContainer(
	declaration: ts.Declaration,
	moduleBinding = false
): boolean {
	let node: ts.Node | undefined = declaration;
	while (node) {
		if (
			ts.isModuleDeclaration(node) ||
			(!moduleBinding && ts.isEnumDeclaration(node)) ||
			hasModifier(node, ts.SyntaxKind.DeclareKeyword)
		) {
			return true;
		}
		node = parentOf(node);
	}
	return false;
}

function isGlobalScriptBinding(
	declaration: ts.Declaration,
	source: ts.SourceFile
): boolean {
	if (ts.isExternalModule(source)) {
		return false;
	}
	const owner = bindingOwner(declaration);
	if (
		ts.isParameter(owner) ||
		ts.isTypeParameterDeclaration(owner) ||
		ts.isFunctionExpression(owner) ||
		ts.isClassExpression(owner) ||
		(ts.isVariableDeclaration(owner) && ts.isCatchClause(owner.parent))
	) {
		return false;
	}
	let node = parentOf(owner);
	while (node && !ts.isSourceFile(node)) {
		if (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node)) {
			return false;
		}
		if (
			(ts.isBlock(node) ||
				ts.isForStatement(node) ||
				ts.isForOfStatement(node) ||
				ts.isForInStatement(node)) &&
			!ts.isFunctionDeclaration(owner) &&
			(!ts.isVariableDeclaration(owner) ||
				(ts.isVariableDeclarationList(owner.parent) &&
					owner.parent.getFirstToken(source)?.kind !==
						ts.SyntaxKind.VarKeyword))
		) {
			return false;
		}
		node = parentOf(node);
	}
	return true;
}

function isExported(
	symbol: ts.Symbol,
	source: ts.SourceFile,
	checker: ts.TypeChecker
): boolean {
	const module = checker.getSymbolAtLocation(source);
	if (
		module &&
		checker.getExportsOfModule(module).some((exported) => exported === symbol)
	) {
		return true;
	}
	return source.statements.some((statement) => {
		if (
			ts.isExportAssignment(statement) &&
			ts.isIdentifier(statement.expression)
		) {
			return checker.getSymbolAtLocation(statement.expression) === symbol;
		}
		return (
			ts.isExportDeclaration(statement) &&
			!statement.moduleSpecifier &&
			statement.exportClause &&
			ts.isNamedExports(statement.exportClause) &&
			statement.exportClause.elements.some(
				(element) =>
					checker.getExportSpecifierLocalTargetSymbol(element) === symbol
			)
		);
	});
}

function bindingNames(name: ts.BindingName): string[] {
	return ts.isIdentifier(name)
		? [name.text]
		: name.elements.flatMap((element) =>
				ts.isOmittedExpression(element) ? [] : bindingNames(element.name)
			);
}

function hasCatchVarAlias(
	clause: ts.CatchClause,
	source: ts.SourceFile
): boolean {
	if (!clause.variableDeclaration) {
		return false;
	}
	const names = new Set(bindingNames(clause.variableDeclaration.name));
	// A var initializer can assign the catch binding even when the checker
	// associates its declaration with the enclosing function's variable.
	const visit = (node: ts.Node): boolean => {
		if (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node)) {
			return false;
		}
		if (
			ts.isVariableDeclarationList(node) &&
			node.getFirstToken(source)?.kind === ts.SyntaxKind.VarKeyword &&
			node.declarations.some((declaration) =>
				bindingNames(declaration.name).some((name) => names.has(name))
			)
		) {
			return true;
		}
		return ts.forEachChild(node, visit) ?? false;
	};
	return visit(clause.block);
}

/** Reject runtime scopes the compiler's ordinary lexical symbols cannot prove. */
function hasUnsafeScope(source: ts.SourceFile): boolean {
	const script = !ts.isExternalModule(source);
	const visit = (node: ts.Node): boolean => {
		if (
			ts.isWithStatement(node) ||
			(ts.isCatchClause(node) && hasCatchVarAlias(node, source))
		) {
			return true;
		}
		if (script && ts.isFunctionDeclaration(node)) {
			const parent = parentOf(node);
			// Annex B block functions can also change an outer runtime binding.
			if (
				parent &&
				!ts.isSourceFile(parent) &&
				!(
					ts.isBlock(parent) &&
					(ts.isFunctionLike(parent.parent) ||
						ts.isClassStaticBlockDeclaration(parent.parent))
				)
			) {
				return true;
			}
		}
		if (ts.isCallExpression(node) && !node.questionDotToken) {
			let expression: ts.Expression = node.expression;
			while (
				ts.isParenthesizedExpression(expression) ||
				ts.isNonNullExpression(expression) ||
				ts.isAsExpression(expression) ||
				ts.isTypeAssertionExpression(expression)
			) {
				expression = expression.expression;
			}
			if (ts.isIdentifier(expression) && expression.text === "eval") {
				// A local parameter or alias can still hold the native evaluator.
				return true;
			}
		}
		return ts.forEachChild(node, visit) ?? false;
	};
	return visit(source);
}

function validIdentifier(name: string): boolean {
	const scanner = ts.createScanner(
		ts.ScriptTarget.Latest,
		false,
		ts.LanguageVariant.Standard,
		name
	);
	const token = scanner.scan();
	return (
		(token === ts.SyntaxKind.Identifier ||
			(token >= ts.SyntaxKind.FirstKeyword &&
				token <= ts.SyntaxKind.LastKeyword)) &&
		scanner.getTokenText() === name &&
		!name.includes("\\") &&
		scanner.scan() === ts.SyntaxKind.EndOfFileToken
	);
}

function declarationKeys(
	symbol: ts.Symbol | undefined,
	source: ts.SourceFile,
	originalPosition: (position: number) => number
): string[] {
	return (symbol?.declarations ?? []).map(
		(declaration) =>
			`${declaration.kind}:${originalPosition(declaration.getStart(source))}`
	);
}

function snapshotIdentifiers(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	target: ts.Symbol | undefined
): IdentifierIdentity[] {
	const identities: IdentifierIdentity[] = [];
	const visit = (node: ts.Node) => {
		if (ts.isIdentifier(node) && isLexicalIdentifier(node)) {
			const symbol = identifierSymbol(node, checker);
			identities.push({
				start: node.getStart(source),
				text: node.text,
				declarations: declarationKeys(symbol, source, (position) => position),
				selected: target !== undefined && symbol === target,
			});
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return identities;
}

function lexicalIdentifierIndex(
	source: ts.SourceFile
): Map<number, ts.Identifier> {
	const identifiers = new Map<number, ts.Identifier>();
	const visit = (node: ts.Node) => {
		if (ts.isIdentifier(node) && isLexicalIdentifier(node)) {
			identifiers.set(node.getStart(source), node);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return identifiers;
}

function positionMapping(changes: RenameChange[]) {
	let delta = 0;
	const ranges = changes.map((change) => {
		const nextStart = change.start + delta;
		delta += change.newText.length - (change.end - change.start);
		return { ...change, nextStart, nextEnd: change.end + delta, delta };
	});
	const findRange = (position: number, next: boolean) => {
		let low = 0;
		let high = ranges.length;
		while (low < high) {
			const middle = Math.floor((low + high) / 2);
			const range = ranges[middle];
			if (range && (next ? range.nextStart : range.start) <= position) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		return ranges[low - 1];
	};
	return {
		forward: (position: number): number => {
			const range = findRange(position, false);
			if (!range) {
				return position;
			}
			return position < range.end
				? range.nextStart + range.identifierOffset
				: position + range.delta;
		},
		backward: (position: number): number => {
			const range = findRange(position, true);
			if (!range) {
				return position;
			}
			return position < range.nextEnd ? range.start : position - range.delta;
		},
	};
}

function diagnosticKeys(
	diagnostics: readonly ts.Diagnostic[],
	map: (position: number) => number
): Set<string> {
	return new Set(
		diagnostics
			.filter(
				(diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error
			)
			.map((diagnostic) => `${diagnostic.code}:${map(diagnostic.start ?? 0)}`)
	);
}

function isDocumentationSpan(
	source: ts.SourceFile,
	start: number,
	end: number
): boolean {
	// JSDoc supplies types in JavaScript. Those targets must refuse if keeping
	// comments unchanged would detach a declaration from its annotation.
	if (!/\.(?:ts|tsx|mts|cts)$/.test(source.fileName)) {
		return false;
	}
	const visit = (node: ts.Node): boolean => {
		if (start < node.pos || end > node.end) {
			return false;
		}
		if (
			ts
				.getJSDocCommentsAndTags(node)
				.some((comment) => comment.pos <= start && end <= comment.end)
		) {
			return true;
		}
		return ts.forEachChild(node, visit) ?? false;
	};
	return visit(source);
}

function renameChanges(
	locations: readonly ts.RenameLocation[],
	source: ts.SourceFile,
	target: ts.Symbol,
	checker: ts.TypeChecker,
	newName: string,
	moduleBinding: boolean
): RenameChange[] | undefined {
	const changes: RenameChange[] = [];
	const identifiers = lexicalIdentifierIndex(source);
	for (const location of locations) {
		const { start, length } = location.textSpan;
		if (location.fileName !== source.fileName) {
			return undefined;
		}
		const node = identifiers.get(start);
		if (!node && isDocumentationSpan(source, start, start + length)) {
			continue;
		}
		if (
			node?.getStart(source) !== start ||
			node.getEnd() !== start + length ||
			!isLexicalIdentifier(node) ||
			identifierSymbol(node, checker) !== target
		) {
			return undefined;
		}
		const parent = parentOf(node);
		const unaliasedModuleBinding =
			moduleBinding &&
			parent &&
			(ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) &&
			!parent.propertyName;
		const prefix = unaliasedModuleBinding ? "" : (location.prefixText ?? "");
		const suffix = unaliasedModuleBinding ? "" : (location.suffixText ?? "");
		changes.push({
			start,
			end: start + length,
			newText: `${prefix}${newName}${suffix}`,
			identifierOffset: prefix.length,
		});
	}
	return changes.sort((left, right) => left.start - right.start);
}

function preservesIdentities(
	identities: IdentifierIdentity[],
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	changes: RenameChange[],
	newName: string
): boolean {
	const mapping = positionMapping(changes);
	const identifiers = lexicalIdentifierIndex(source);
	return identities.every((identity) => {
		const node = identifiers.get(mapping.forward(identity.start));
		if (
			node?.text !== (identity.selected ? newName : identity.text) ||
			!isLexicalIdentifier(node)
		) {
			return false;
		}
		const after = declarationKeys(
			identifierSymbol(node, checker),
			source,
			mapping.backward
		);
		return identity.declarations.length === 0
			? after.length === 0
			: identity.declarations.every((key) => after.includes(key));
	});
}

/** Plan a lexical rename using only the selected source snapshot. No I/O or
 * compiler state escapes this call; the command layer owns mutation policy. */
export function planLexicalRename(
	filePath: string,
	content: string,
	position: number,
	oldName: string,
	newName: string,
	compilerOptions: ts.CompilerOptions
): LexicalRenamePlan {
	return planBindingRename(
		filePath,
		content,
		position,
		oldName,
		newName,
		compilerOptions
	);
}

/** Validate one module's binding and public-name edits without loading its
 * dependencies. The propagation inventory owns cross-file coverage. */
export function planModuleBindingRename(
	filePath: string,
	content: string,
	oldName: string,
	newName: string,
	compilerOptions: ts.CompilerOptions,
	request: { position?: number; changes: TextChange[] }
): LexicalRenamePlan {
	return planBindingRename(
		filePath,
		content,
		request.position,
		oldName,
		newName,
		compilerOptions,
		request.changes
	);
}

function planBindingRename(
	filePath: string,
	content: string,
	position: number | undefined,
	oldName: string,
	newName: string,
	compilerOptions: ts.CompilerOptions,
	moduleChanges?: TextChange[]
): LexicalRenamePlan {
	if (
		(position !== undefined || moduleChanges === undefined) &&
		(position === undefined ||
			!Number.isSafeInteger(position) ||
			position < 0 ||
			position >= content.length)
	) {
		return refusal(
			"InvalidPosition",
			"Position must be a zero-based UTF-16 offset inside an identifier."
		);
	}
	if (!validIdentifier(newName)) {
		return refusal("InvalidName", `"${newName}" is not an identifier.`);
	}
	const scope = createFileScopeLanguageService(
		filePath,
		content,
		compilerOptions
	);
	try {
		return planInScope(
			scope,
			filePath,
			content,
			position,
			oldName,
			newName,
			moduleChanges
		);
	} finally {
		scope.service.dispose();
	}
}

function selectRenameTarget(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	position: number,
	oldName: string,
	moduleBinding: boolean
): RenameTarget | RenameRefusal {
	const selected = identifierAt(source, position);
	if (!selected) {
		return {
			code: "InvalidPosition",
			message: "Position does not select an identifier token.",
		};
	}
	if (!isLexicalIdentifier(selected)) {
		return {
			code: "UnsupportedTarget",
			message:
				"The selected token is a property name or label, not a lexical binding.",
		};
	}
	if (selected.text !== oldName) {
		return {
			code: "NameMismatch",
			message: `Position selects "${selected.text}", not "${oldName}".`,
		};
	}
	const symbol = identifierSymbol(selected, checker);
	const declarations = symbol?.declarations ?? [];
	if (!symbol || declarations.length === 0) {
		return {
			code: "UnresolvedTarget",
			message: "The selected identifier has no resolvable local declaration.",
		};
	}
	if (declarations.length !== 1) {
		return {
			code: "AmbiguousTarget",
			message:
				"Merged and overloaded declarations are not supported by binding rename.",
		};
	}
	const declaration = declarations[0];
	if (
		!declaration ||
		source.isDeclarationFile ||
		!(
			supportedDeclaration(declaration) ||
			(moduleBinding &&
				(ts.isImportSpecifier(declaration) ||
					ts.isEnumDeclaration(declaration)))
		) ||
		hasForbiddenContainer(declaration, moduleBinding) ||
		isGlobalScriptBinding(declaration, source) ||
		(!moduleBinding && isExported(symbol, source, checker)) ||
		hasUnsafeScope(source)
	) {
		return {
			code: "UnsupportedTarget",
			message: moduleBinding
				? "Propagation requires an unambiguous module binding without ambient, namespace or dynamic-scope hazards."
				: "Position rename requires a local, non-exported lexical binding without ambient, global-script or dynamic-scope hazards.",
		};
	}
	return { identifier: selected, symbol, declaration };
}

function bindingChanges(
	scope: ReturnType<typeof createFileScopeLanguageService>,
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	target: RenameTarget,
	newName: string,
	moduleBinding: boolean
): RenameChange[] | RenameRefusal {
	const info = scope.service.getRenameInfo(
		source.fileName,
		target.identifier.getStart(source),
		{}
	);
	if (!info.canRename) {
		return { code: "UnsupportedTarget", message: info.localizedErrorMessage };
	}
	const locations = scope.service.findRenameLocations(
		source.fileName,
		target.identifier.getStart(source),
		false,
		false,
		{ providePrefixAndSuffixTextForRename: true }
	);
	const changes =
		locations &&
		renameChanges(
			locations,
			source,
			target.symbol,
			checker,
			newName,
			moduleBinding
		);
	if (!changes?.length) {
		return {
			code: "UnsupportedTarget",
			message:
				"Compiler rename locations do not describe one local lexical binding.",
		};
	}
	return changes;
}

function moduleNameChanges(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	changes: TextChange[],
	oldName: string,
	newName: string
): RenameChange[] | RenameRefusal {
	for (const change of changes) {
		const node = identifierAt(source, change.start);
		const parent = node && parentOf(node);
		if (
			node?.getStart(source) !== change.start ||
			node.getEnd() !== change.end ||
			node.text !== oldName ||
			change.newText !== newName ||
			!parent ||
			!(
				(ts.isImportSpecifier(parent) && parent.propertyName === node) ||
				(ts.isExportSpecifier(parent) &&
					(parent.parent.parent.moduleSpecifier !== undefined ||
						(parent.name === node && parent.propertyName !== undefined)))
			)
		) {
			return {
				code: "UnsupportedTarget",
				message:
					"A module edit does not select an exact imported or exported name.",
			};
		}
		if (ts.isExportSpecifier(parent) && !parent.parent.parent.moduleSpecifier) {
			const declarations =
				checker.getExportSpecifierLocalTargetSymbol(parent)?.declarations;
			if (
				declarations?.length !== 1 ||
				!declarations[0] ||
				!(
					supportedDeclaration(declarations[0]) ||
					ts.isEnumDeclaration(declarations[0])
				) ||
				hasForbiddenContainer(declarations[0], true)
			) {
				return {
					code: "AmbiguousTarget",
					message:
						"The public alias must refer to one supported local declaration.",
				};
			}
		}
	}
	return changes.map((change) => ({ ...change, identifierOffset: 0 }));
}

function planInScope(
	scope: ReturnType<typeof createFileScopeLanguageService>,
	filePath: string,
	content: string,
	position: number | undefined,
	oldName: string,
	newName: string,
	moduleChanges?: TextChange[]
): LexicalRenamePlan {
	const program = scope.service.getProgram();
	const source = program?.getSourceFile(filePath);
	if (
		!(program && source) ||
		program.getSyntacticDiagnostics(source).length > 0
	) {
		return refusal(
			"InvalidSource",
			"The selected file must parse successfully before binding renaming."
		);
	}
	if (source.isDeclarationFile || hasUnsafeScope(source)) {
		return refusal(
			"UnsupportedTarget",
			"Ambient files and dynamic-scope hazards are not supported by binding rename."
		);
	}
	const checker = program.getTypeChecker();
	const target =
		position === undefined
			? undefined
			: selectRenameTarget(
					source,
					checker,
					position,
					oldName,
					moduleChanges !== undefined
				);
	if (target && "code" in target) {
		return { changes: [], error: target };
	}
	const local = target
		? bindingChanges(
				scope,
				source,
				checker,
				target,
				newName,
				moduleChanges !== undefined
			)
		: [];
	if (!Array.isArray(local)) {
		return { changes: [], error: local };
	}
	const foreign = moduleNameChanges(
		source,
		checker,
		moduleChanges ?? [],
		oldName,
		newName
	);
	if (!Array.isArray(foreign)) {
		return { changes: [], error: foreign };
	}
	if (oldName === newName) {
		return { changes: [] };
	}
	const changes = [...local, ...foreign].sort(
		(left, right) => left.start - right.start
	);
	let previousEnd = -1;
	for (const change of changes) {
		if (change.start < previousEnd) {
			return refusal("OverlappingEdits", "Compiler rename locations overlap.");
		}
		previousEnd = change.end;
	}
	return validateChanges(
		scope,
		content,
		program,
		source,
		target,
		changes,
		newName
	);
}

function validateChanges(
	scope: ReturnType<typeof createFileScopeLanguageService>,
	content: string,
	program: ts.Program,
	source: ts.SourceFile,
	target: RenameTarget | undefined,
	changes: RenameChange[],
	newName: string
): LexicalRenamePlan {
	const identities = snapshotIdentifiers(
		source,
		program.getTypeChecker(),
		target?.symbol
	);
	const baseline = diagnosticKeys(
		program.getSemanticDiagnostics(source),
		(offset) => offset
	);
	const targetKey = declarationKeys(
		target?.symbol,
		source,
		(offset) => offset
	)[0];
	const mapping = positionMapping(changes);
	scope.update(applyTextChanges(content, changes));
	const updatedProgram = scope.service.getProgram();
	const updated = updatedProgram?.getSourceFile(source.fileName);
	if (
		!(updatedProgram && updated) ||
		updatedProgram.getSyntacticDiagnostics(updated).length > 0
	) {
		return refusal(
			"InvalidName",
			`"${newName}" is not valid in the selected declaration context.`
		);
	}
	const updatedChecker = updatedProgram.getTypeChecker();
	const updatedTarget =
		target &&
		identifierAt(updated, mapping.forward(target.identifier.getStart(source)));
	const updatedSymbol =
		updatedTarget && identifierSymbol(updatedTarget, updatedChecker);
	const merged = updatedSymbol?.declarations?.some(
		(item) =>
			`${item.kind}:${mapping.backward(item.getStart(updated))}` !==
				targetKey &&
			target !== undefined &&
			meaningsOverlap(
				declarationMeaning(item),
				declarationMeaning(target.declaration)
			)
	);
	if (
		hasUnsafeScope(updated) ||
		merged ||
		!preservesIdentities(identities, updated, updatedChecker, changes, newName)
	) {
		return refusal(
			"NameConflict",
			"The new name would capture a reference or merge an existing binding."
		);
	}
	const diagnostics = diagnosticKeys(
		updatedProgram.getSemanticDiagnostics(updated),
		mapping.backward
	);
	if ([...diagnostics].some((key) => !baseline.has(key))) {
		return refusal(
			"NameConflict",
			"The new name introduces a compiler error in the selected file."
		);
	}
	return {
		changes: changes.map(({ start, end, newText }) => ({
			start,
			end,
			newText,
		})),
	};
}
