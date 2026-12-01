import path from "node:path";
import ts from "typescript";
import { logger } from "../cli-logger.ts";
import type {
	ExtensionPolicy,
	PreferStrategy,
} from "../commands/option-domains.ts";
import type { ExportInfo } from "../types/analysis.ts";
import type { ImportBinding, ModuleReference } from "../types/graph.ts";
import type { MoveError, UpdatedReference } from "../types/move.ts";
import type { ProjectConfig } from "../types.ts";
import { classifyBarrelCallUsage } from "./barrel-call-usage.ts";
import { removeExtension, TS_JS_VUE_EXTENSIONS } from "./constants.ts";
import {
	calculateNewSpecifier,
	findCrossPackageMoveImport,
	findPackageForPath,
	findSubpathBarrelForFile,
	isCrossPackageMove,
	normalizePath,
	type ResolutionContext,
	resolveModuleSpecifier,
} from "./resolver.ts";
import { getDeclarationModuleSpecifier } from "./scanner.ts";
import { createSourceFileFromText } from "./source-file.ts";
import { applyTextChanges, type TextChange } from "./text-changes.ts";

// Note: We use TextChange type from shared module but implement specialized
// application logic here due to complex import split and removal handling
import type { WorkspaceInfo } from "./workspace.ts";

/**
 * Options for cross-package move handling
 */
export interface CrossPackageMoveContext {
	/** Exports from the file being moved */
	movedFileExports: ExportInfo[];
	/** Whether this is a barrel-based reference */
	isBarrelReference: boolean;
}

/**
 * Update import specifiers in a file after a module has moved
 *
 * For cross-package moves with workspace info, this will prefer using
 * package imports (e.g., `import { foo } from '@pkg/dest'`) when the
 * destination package can be identified.
 *
 * When imports go through a barrel and only some bindings come from the moved file,
 * this will split the import into two: one for moved exports, one for remaining exports.
 *
 * `prefer` overrides the default specifier style for same-package rewrites
 * (issue #173). Left undefined, a relative import stays relative and an aliased
 * import stays aliased.
 */
export function updateFileReferences(
	sourceFile: ts.SourceFile,
	references: ModuleReference[],
	oldPath: string,
	newPath: string,
	project: ProjectConfig,
	workspace?: WorkspaceInfo,
	movedFileExports?: ExportInfo[],
	prefer?: PreferStrategy,
	extensions?: ExtensionPolicy,
	resolutionContext?: ResolutionContext,
	barrelExports?: ReadonlyMap<string, ReadonlyMap<string, string | null>>
): { newContent: string; updates: UpdatedReference[]; errors: MoveError[] } {
	const changes: TextChange[] = [];
	const updates: UpdatedReference[] = [];
	const errors: MoveError[] = [];
	const importSplits: ImportSplitChange[] = [];

	// Check if this is a cross-package move
	const crossPackage = workspace
		? isCrossPackageMove(oldPath, newPath, workspace)
		: false;
	const crossPackageSpecifier =
		crossPackage && workspace
			? findCrossPackageMoveImport(oldPath, newPath, workspace)
			: null;

	// Get the set of export names from the moved file for binding matching
	const movedExportNames = new Set(movedFileExports?.map((e) => e.name) ?? []);

	for (const ref of references) {
		// Check if this is an indirect reference through a barrel.
		//
		// `findAllReferences()` may rewrite `ref.resolvedPath` to the moved module even
		// when the specifier points to a barrel. Therefore we must distinguish:
		// - direct import: ref.specifier resolves to oldPath
		// - barrel consumer: ref.specifier resolves elsewhere, but effective resolvedPath is oldPath
		const effectiveTargetsMovedFile =
			normalizePath(ref.resolvedPath) === normalizePath(oldPath);
		const specifierResolution = resolveModuleSpecifier(
			ref.specifier,
			ref.sourceFile,
			project,
			resolutionContext
		);
		const specifierDirectlyTargetsMovedFile =
			specifierResolution.kind === "resolved" &&
			normalizePath(specifierResolution.path) === normalizePath(oldPath);

		const isBarrelReference =
			crossPackage &&
			movedFileExports &&
			movedFileExports.length > 0 &&
			effectiveTargetsMovedFile &&
			!specifierDirectlyTargetsMovedFile;

		if (isBarrelReference) {
			const usage = classifyBarrelCallUsage(
				sourceFile,
				ref,
				specifierResolution.kind === "resolved"
					? barrelExports?.get(normalizePath(specifierResolution.path))
					: undefined
			);
			if (usage === "remaining") {
				continue;
			}
			if (usage === "mixed" || usage === "unknown") {
				errors.push({
					file: ref.sourceFile,
					message: `Cannot safely move across packages: ${ref.type} of "${ref.specifier}" at ${ref.line}:${ref.column} has ${usage === "mixed" ? "both moved and remaining exports" : "unknown export usage"}. Use explicit references to the moved module or split the reference before moving.`,
					recoverable: false,
				});
				continue;
			}
		}

		// For barrel references with mixed bindings, we need to split the import
		if (isBarrelReference && ref.bindings?.length) {
			const movedBindings: ImportBinding[] = [];
			const remainingBindings: ImportBinding[] = [];

			for (const binding of ref.bindings) {
				// Check if this binding comes from the moved file
				if (movedExportNames.has(binding.name)) {
					movedBindings.push(binding);
				} else {
					remainingBindings.push(binding);
				}
			}

			// If we have mixed bindings, split the import
			if (movedBindings.length > 0 && remainingBindings.length > 0) {
				const newSpecifier = crossPackageSpecifier ?? ref.specifier;

				const splitChange =
					createSplit(
						sourceFile,
						ref,
						movedBindings,
						remainingBindings,
						newSpecifier,
						"import"
					) ??
					createSplit(
						sourceFile,
						ref,
						movedBindings,
						remainingBindings,
						newSpecifier,
						"export"
					);

				if (splitChange) {
					importSplits.push(splitChange);
					updates.push({
						file: ref.sourceFile,
						line: ref.line,
						oldSpecifier: ref.specifier,
						newSpecifier: `${ref.specifier} + ${newSpecifier}`,
					});
				}
				continue;
			}

			// All bindings are moved, update the whole import
			if (movedBindings.length > 0 && remainingBindings.length === 0) {
				const newSpecifier = crossPackageSpecifier ?? ref.specifier;

				if (newSpecifier !== ref.specifier) {
					const change = findSpecifierLocation(sourceFile, ref);
					if (change) {
						changes.push({
							start: change.start,
							end: change.end,
							newText: newSpecifier,
						});

						updates.push({
							file: ref.sourceFile,
							line: ref.line,
							oldSpecifier: ref.specifier,
							newSpecifier,
						});
					}
				}
				continue;
			}

			// No bindings are moved (shouldn't happen, but skip)
			if (movedBindings.length === 0) {
				continue;
			}
		}

		// For cross-package moves, export-all and export-from should be REMOVED
		// (not changed to package import, which would pull in everything)
		const isExportReference =
			ref.type === "export-all" ||
			ref.type === "export-from" ||
			ref.type === "export-all-as";

		if (crossPackage && isExportReference) {
			// Remove the entire export declaration
			const removal = findExportDeclarationRange(sourceFile, ref);
			if (removal) {
				importSplits.push(removal); // Reuse importSplits for removals
				updates.push({
					file: ref.sourceFile,
					line: ref.line,
					oldSpecifier: ref.specifier,
					newSpecifier: "(removed - exported from destination package)",
				});
			}
			continue;
		}

		// Standard case: update specifier directly
		let newSpecifier: string;
		if (crossPackage && workspace) {
			newSpecifier =
				crossPackageSpecifier ??
				calculateNewSpecifier(
					ref.specifier,
					ref.sourceFile,
					oldPath,
					newPath,
					project,
					prefer,
					extensions,
					workspace
				);
		} else {
			newSpecifier = calculateNewSpecifier(
				ref.specifier,
				ref.sourceFile,
				oldPath,
				newPath,
				project,
				prefer,
				extensions,
				workspace
			);
		}

		if (newSpecifier !== ref.specifier) {
			const change = findSpecifierLocation(sourceFile, ref);
			if (change) {
				changes.push({
					start: change.start,
					end: change.end,
					newText: newSpecifier,
				});

				updates.push({
					file: ref.sourceFile,
					line: ref.line,
					oldSpecifier: ref.specifier,
					newSpecifier,
				});
			}
		}
	}

	// Apply import splits first (they replace entire import statements)
	// Sort by position descending to maintain positions
	importSplits.sort((a, b) => b.start - a.start);

	let newContent = sourceFile.text;
	for (const split of importSplits) {
		newContent =
			newContent.slice(0, split.start) +
			split.newText +
			newContent.slice(split.end);
	}

	// Exclude specifier edits covered by a split while every range still uses
	// the original source coordinates. Adjusting first can move a covered edit
	// beyond the split's original end and make it look independent.
	const independentChanges = changes.filter(
		(change) =>
			!importSplits.some(
				(split) => change.start >= split.start && change.end <= split.end
			)
	);

	// After applying each split, adjust positions of pending specifier changes
	// whose start is higher than the split's insertion point.
	//
	// splitDelta = split.newText.length - (split.end - split.start)
	//   > 0  : split inserted bytes (e.g. one import expanded into two)
	//   < 0  : split removed bytes (e.g. export declaration removed,
	//           findExportDeclarationRange returns newText:"")
	//   === 0: no-op — adjustment skipped
	//
	// Both addition and removal are handled by the same arithmetic: each
	// change whose start is above the split's insertion point is shifted by
	// exactly splitDelta bytes so it still addresses the correct content.
	for (const split of importSplits) {
		const splitDelta = split.newText.length - (split.end - split.start);
		if (splitDelta !== 0) {
			for (const change of independentChanges) {
				if (change.start > split.start) {
					change.start += splitDelta;
					change.end += splitDelta;
				}
			}
		}
	}

	// Apply specifier changes in reverse order to maintain positions
	independentChanges.sort((a, b) => b.start - a.start);

	for (const change of independentChanges) {
		newContent =
			newContent.slice(0, change.start) +
			change.newText +
			newContent.slice(change.end);
	}

	return { newContent, updates, errors };
}

interface ImportSplitChange {
	start: number;
	end: number;
	newText: string;
}

/**
 * Create a split change that replaces a single import or re-export declaration with two.
 * `kind` controls whether to match and emit `import` or `export` statements.
 *
 * Examples:
 *   import { a, b } from './mod'  →  import { a } from '@pkg/new'; import { b } from './mod';
 *   export { a, b } from './mod'  →  export { a } from '@pkg/new'; export { b } from './mod';
 */
function createSplit(
	sourceFile: ts.SourceFile,
	ref: ModuleReference,
	movedBindings: ImportBinding[],
	remainingBindings: ImportBinding[],
	newSpecifier: string,
	kind: "import" | "export"
): ImportSplitChange | null {
	// Return-based search so the nullable result flows through a function return
	// type. (Mutating a captured `let` from the visitor confuses control-flow
	// analysis into treating the post-walk value as always-assigned.)
	const findPosition = (): { start: number; end: number } | null => {
		let found: { start: number; end: number } | null = null;

		function visit(node: ts.Node) {
			if (found) {
				return;
			}

			let specifierText: string | null = null;
			if (kind === "import") {
				if (
					ts.isImportDeclaration(node) &&
					ts.isStringLiteral(node.moduleSpecifier)
				) {
					specifierText = node.moduleSpecifier.text;
				}
			} else if (
				ts.isExportDeclaration(node) &&
				node.moduleSpecifier &&
				ts.isStringLiteral(node.moduleSpecifier)
			) {
				specifierText = node.moduleSpecifier.text;
			}

			if (specifierText === ref.specifier) {
				const start = node.getStart(sourceFile);
				const { line } = sourceFile.getLineAndCharacterOfPosition(start);
				if (line + 1 === ref.line) {
					found = { start, end: node.getEnd() };
				}
			}

			ts.forEachChild(node, visit);
		}

		visit(sourceFile);
		return found;
	};

	const nodePosition = findPosition();

	if (!nodePosition) {
		return null;
	}

	const bindingStr = (bindings: ImportBinding[], typeOnly: boolean) =>
		bindings
			.map((binding) => {
				const name = binding.alias
					? `${binding.name} as ${binding.alias}`
					: binding.name;
				return binding.isType && !typeOnly ? `type ${name}` : name;
			})
			.join(", ");

	const movedTypeOnly = movedBindings.every((b) => b.isType);
	const remainingTypeOnly = remainingBindings.every((b) => b.isType);
	const kw = kind;

	const movedStmt = movedTypeOnly
		? `${kw} type { ${bindingStr(movedBindings, movedTypeOnly)} } from "${newSpecifier}";`
		: `${kw} { ${bindingStr(movedBindings, movedTypeOnly)} } from "${newSpecifier}";`;

	const remainingStmt = remainingTypeOnly
		? `${kw} type { ${bindingStr(remainingBindings, remainingTypeOnly)} } from "${ref.specifier}";`
		: `${kw} { ${bindingStr(remainingBindings, remainingTypeOnly)} } from "${ref.specifier}";`;

	const { start, end } = nodePosition;
	const lineStart = sourceFile.getLineAndCharacterOfPosition(start);
	const indent = sourceFile.text.slice(start - lineStart.character, start);

	return { start, end, newText: `${movedStmt}\n${indent}${remainingStmt}` };
}

/**
 * Find the range of an export declaration to remove it entirely
 */
function findExportDeclarationRange(
	sourceFile: ts.SourceFile,
	ref: ModuleReference
): ImportSplitChange | null {
	let result: ImportSplitChange | null = null;

	function visit(node: ts.Node) {
		if (result) {
			return;
		}

		if (
			ts.isExportDeclaration(node) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier) &&
			node.moduleSpecifier.text === ref.specifier
		) {
			const start = node.getStart(sourceFile);
			const { line } = sourceFile.getLineAndCharacterOfPosition(start);
			if (line + 1 === ref.line) {
				let end = node.getEnd();
				// Include trailing newline if present
				if (sourceFile.text[end] === "\n") {
					end++;
				}
				result = { start, end, newText: "" };
			}
		}

		ts.forEachChild(node, visit);
	}

	visit(sourceFile);
	return result;
}

/**
 * Find the exact location of a module specifier in the source
 */
/**
 * Convert semantic specifier edits ({ oldSpecifier, newSpecifier, line }) into
 * precise text changes by locating each import specifier in the parsed source
 * file. Returns { edit, change } pairs so callers keep the source edit aligned
 * with the produced TextChange. Shared by the `alias` command's applyChanges
 * and `tidy --fix`'s alias-normalisation planner so both derive positions the
 * same way (avoids duplicating the location loop).
 */
export function specifierEditsToTextChanges<
	T extends { oldSpecifier: string; newSpecifier: string; line: number },
>(
	sourceFile: ts.SourceFile,
	edits: readonly T[]
): { edit: T; change: TextChange }[] {
	const pairs: { edit: T; change: TextChange }[] = [];
	for (const edit of edits) {
		const ref: ModuleReference = {
			sourceFile: sourceFile.fileName,
			specifier: edit.oldSpecifier,
			resolvedPath: "",
			type: "import",
			line: edit.line,
			column: 0,
			isTypeOnly: false,
		};
		const location = findSpecifierLocation(sourceFile, ref);
		if (location) {
			pairs.push({
				edit,
				change: {
					start: location.start,
					end: location.end,
					newText: edit.newSpecifier,
				},
			});
		}
	}
	return pairs;
}

export function findSpecifierLocation(
	sourceFile: ts.SourceFile,
	ref: ModuleReference
): { start: number; end: number } | null {
	let result: { start: number; end: number } | null = null;

	function visit(node: ts.Node) {
		if (result) {
			return;
		}

		// Check import, import-equals, and export declarations.
		const declarationSpecifier = getDeclarationModuleSpecifier(node);
		if (declarationSpecifier?.text === ref.specifier) {
			const { line, character } = sourceFile.getLineAndCharacterOfPosition(
				node.getStart(sourceFile)
			);
			if (
				line + 1 === ref.line &&
				(ref.column === 0 || character + 1 === ref.column)
			) {
				// +1 to skip opening quote, -1 to skip closing quote
				result = {
					start: declarationSpecifier.getStart(sourceFile) + 1,
					end: declarationSpecifier.getEnd() - 1,
				};
			}
		}

		// Check dynamic imports and require calls
		if (ts.isCallExpression(node)) {
			const arg = node.arguments[0];
			if (arg && ts.isStringLiteral(arg) && arg.text === ref.specifier) {
				const { line, character } = sourceFile.getLineAndCharacterOfPosition(
					node.getStart(sourceFile)
				);
				if (
					line + 1 === ref.line &&
					(ref.column === 0 || character + 1 === ref.column)
				) {
					result = {
						start: arg.getStart(sourceFile) + 1,
						end: arg.getEnd() - 1,
					};
				}
			}
		}

		ts.forEachChild(node, visit);
	}

	visit(sourceFile);
	return result;
}

/**
 * Update barrel file re-exports after a module has moved
 *
 * For cross-package moves, this removes the re-export from the source barrel
 * since the destination package's barrel will export the moved file.
 * Consumers should import directly from the new package.
 *
 * For same-package moves, this updates the path in the re-export.
 */
export function updateBarrelExports(
	sourceFile: ts.SourceFile,
	oldPath: string,
	newPath: string,
	project: ProjectConfig,
	workspace?: WorkspaceInfo,
	prefer?: PreferStrategy,
	extensions?: ExtensionPolicy,
	resolutionContext?: ResolutionContext
): { newContent: string; updates: UpdatedReference[] } {
	const changes: TextChange[] = [];
	const removals: { start: number; end: number }[] = [];
	const updates: UpdatedReference[] = [];

	// Check if this is a cross-package move
	const crossPackage = workspace
		? isCrossPackageMove(oldPath, newPath, workspace)
		: false;

	function visit(node: ts.Node) {
		if (
			ts.isExportDeclaration(node) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier)
		) {
			const specifier = node.moduleSpecifier.text;

			// Resolve the specifier to see if it points to the moved file
			const resolved = resolveModuleSpecifier(
				specifier,
				sourceFile.fileName,
				project,
				resolutionContext
			);

			// Only process if this export points to the file being moved
			if (resolved.kind !== "resolved") {
				if (resolved.kind === "unresolvable") {
					logger.warn(resolved.diagnostic);
				}
				ts.forEachChild(node, visit);
				return;
			}
			if (normalizePath(resolved.path) !== normalizePath(oldPath)) {
				ts.forEachChild(node, visit);
				return;
			}

			// For cross-package moves, remove the re-export entirely
			// The destination barrel will export it, consumers import from there
			if (crossPackage) {
				const { line } = sourceFile.getLineAndCharacterOfPosition(
					node.getStart(sourceFile)
				);

				// Find the full line including newline to remove cleanly
				const start = node.getStart(sourceFile);
				let end = node.getEnd();
				// Include trailing newline if present
				if (sourceFile.text[end] === "\n") {
					end++;
				}

				removals.push({ start, end });

				updates.push({
					file: sourceFile.fileName,
					line: line + 1,
					oldSpecifier: specifier,
					newSpecifier: "(removed - exported from destination package)",
				});
				return;
			}

			// For same-package moves, update the path
			const newSpecifier = calculateNewSpecifier(
				specifier,
				sourceFile.fileName,
				oldPath,
				newPath,
				project,
				prefer,
				extensions,
				workspace
			);

			if (newSpecifier !== specifier) {
				const { line } = sourceFile.getLineAndCharacterOfPosition(
					node.getStart(sourceFile)
				);
				changes.push({
					start: node.moduleSpecifier.getStart(sourceFile) + 1,
					end: node.moduleSpecifier.getEnd() - 1,
					newText: newSpecifier,
				});

				updates.push({
					file: sourceFile.fileName,
					line: line + 1,
					oldSpecifier: specifier,
					newSpecifier,
				});
			}
		}

		ts.forEachChild(node, visit);
	}

	visit(sourceFile);

	// Apply removals first (in reverse order)
	removals.sort((a, b) => b.start - a.start);
	let newContent = sourceFile.text;
	for (const removal of removals) {
		newContent =
			newContent.slice(0, removal.start) + newContent.slice(removal.end);
	}

	// After applying each removal, adjust positions of pending specifier changes
	// that appear before the removal site. Removals are applied highest-position
	// first, so earlier changes are the only ones whose offsets shift.
	for (const removal of removals) {
		const removedBytes = removal.end - removal.start;
		for (const change of changes) {
			if (change.start > removal.start) {
				change.start -= removedBytes;
				change.end -= removedBytes;
			}
		}
	}

	// Apply specifier changes (positions are now adjusted for any removals)
	changes.sort((a, b) => b.start - a.start);
	for (const change of changes) {
		newContent =
			newContent.slice(0, change.start) +
			change.newText +
			newContent.slice(change.end);
	}

	return { newContent, updates };
}

/**
 * Find the destination barrel file (index.ts) for a moved file
 */
export function findDestinationBarrel(
	targetPath: string,
	workspace: WorkspaceInfo
): string | null {
	const subpathBarrel = findSubpathBarrelForFile(targetPath, workspace);
	if (subpathBarrel) {
		return subpathBarrel.barrelPath;
	}
	const targetPackage = findPackageForPath(targetPath, workspace);
	if (!targetPackage) {
		return null;
	}

	const pkg = workspace.packages.find(
		(p) => p.name === targetPackage.packageName
	);
	if (!pkg) {
		return null;
	}

	// Check for index.ts in the src directory
	const srcDir = pkg.srcDir ?? "src";
	const barrelPath = path.join(pkg.path, srcDir, "index.ts");

	return barrelPath;
}

/**
 * Generate an export statement to add to a barrel file for a moved file.
 * Analyzes the existing barrel to match its export style.
 */
export function generateBarrelExport(
	barrelContent: string,
	targetPath: string,
	barrelPath: string
): { exportStatement: string; insertPosition: number } {
	// Calculate relative path from barrel to target
	const barrelDir = path.dirname(barrelPath);
	let relativePath = path.relative(barrelDir, targetPath);

	// Detect existing barrel style: quote character and extension usage
	const quoteMatch = barrelContent.match(/from\s+(['"])/);
	const quote = quoteMatch?.[1] ?? "'";
	const specifierMatches = [
		...barrelContent.matchAll(/from\s+['"]([^'"]+)['"]/g),
	];
	const usesExtensions = specifierMatches.some(
		(m) => m[1] && TS_JS_VUE_EXTENSIONS.test(m[1])
	);

	if (!usesExtensions) {
		relativePath = removeExtension(relativePath);
	}
	if (!relativePath.startsWith(".")) {
		relativePath = `./${relativePath}`;
	}

	// Use complete top-level statements: an export's opening line may be
	// inside a multiline declaration, and export-like text may be a comment.
	const sourceFile = createSourceFileFromText(barrelPath, barrelContent);
	let lastExport: ts.Statement | undefined;
	for (const statement of sourceFile.statements) {
		if (
			ts.isExportDeclaration(statement) ||
			ts.isExportAssignment(statement) ||
			(ts.canHaveModifiers(statement) &&
				ts
					.getModifiers(statement)
					?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
		) {
			lastExport = statement;
		}
	}

	let insertPosition = barrelContent.length;
	if (lastExport) {
		insertPosition = lastExport.getEnd();
		// Keep same-line comments attached, including multiline block comments.
		for (const comment of ts.getTrailingCommentRanges(
			barrelContent,
			insertPosition
		) ?? []) {
			insertPosition = comment.end;
		}
		const lineEnd = barrelContent
			.slice(insertPosition)
			.match(/^[\t ]*(?:\r?\n|$)/);
		insertPosition += lineEnd?.[0].length ?? 0;
	}
	const newline = barrelContent.match(/\r?\n/)?.[0] ?? "\n";
	const separator =
		insertPosition > 0 && barrelContent[insertPosition - 1] !== "\n"
			? newline
			: "";
	const exportStatement = `${separator}export * from ${quote}${relativePath}${quote};${newline}`;

	return { exportStatement, insertPosition };
}

/**
 * Add an export to the destination barrel file for a moved file
 */
export function addExportToDestinationBarrel(
	barrelContent: string,
	targetPath: string,
	barrelPath: string
): { newContent: string; update: UpdatedReference } {
	const { exportStatement, insertPosition } = generateBarrelExport(
		barrelContent,
		targetPath,
		barrelPath
	);

	// Check if this export already exists
	const relativePath = exportStatement.match(/['"]([^'"]+)['"]/)?.[1];
	if (
		(relativePath && barrelContent.includes(`from '${relativePath}'`)) ||
		(relativePath && barrelContent.includes(`from "${relativePath}"`))
	) {
		// Export already exists, no change needed
		return {
			newContent: barrelContent,
			update: {
				file: barrelPath,
				line: 0,
				oldSpecifier: "",
				newSpecifier: relativePath,
			},
		};
	}

	const newContent = applyTextChanges(barrelContent, [
		{
			start: insertPosition,
			end: insertPosition,
			newText: exportStatement,
		},
	]);

	// Include any separator added for a statement or comment without a newline.
	const exportLine = newContent
		.slice(0, insertPosition + exportStatement.indexOf("export"))
		.split("\n").length;

	return {
		newContent,
		update: {
			file: barrelPath,
			line: exportLine,
			oldSpecifier: "(new export)",
			newSpecifier: relativePath ?? "",
		},
	};
}
