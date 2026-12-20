import path from "node:path";
import type ts from "../core/ast-utils.ts";
import { removeExtension } from "../core/constants.ts";
import {
	matchPathAlias,
	normalizePath,
	type ResolutionContext,
} from "../core/resolver.ts";
import {
	scanBarrelExports,
	scanExports,
	type scanModuleReferences,
	scanModuleSpecifiers,
} from "../core/scanner.ts";
import {
	createSourceFileFromText,
	parseSourceFile,
} from "../core/source-file.ts";
import { chooseSpecifier } from "../core/specifier-policy.ts";
import { applyTextChanges } from "../core/text-changes.ts";
import { findSpecifierLocation } from "../core/updater.ts";
import type { WorkspaceInfo } from "../core/workspace.ts";
import type { MoveError, UpdatedReference } from "../types/move.ts";
import type { ProjectConfig } from "../types.ts";
import type { ExtensionPolicy, PreferStrategy } from "./option-domains.ts";

export function updateInternalImports(
	sourceFile: ts.SourceFile,
	refs: ReturnType<typeof scanModuleReferences>,
	_oldPath: string,
	newPath: string,
	project: ProjectConfig,
	program: Pick<ts.Program, "getSourceFile">,
	preferRelative = false,
	prefer?: PreferStrategy,
	extensions?: ExtensionPolicy,
	workspace?: WorkspaceInfo,
	resolutionContext?: ResolutionContext,
	destination?: { project: ProjectConfig; resolution?: ResolutionContext }
): { newContent: string; updates: UpdatedReference[]; errors: MoveError[] } {
	const changes: { start: number; end: number; newText: string }[] = [];
	const updates: UpdatedReference[] = [];
	const errors: MoveError[] = [];
	const unresolvedAlias = (specifier: string): void => {
		errors.push({
			file: sourceFile.fileName,
			message: `Cannot preserve path alias "${specifier}" from ${newPath}: no supported destination specifier resolves to the original dependency.`,
			recoverable: false,
		});
	};
	if (destination) {
		const resolvedSpecifiers = new Set(refs.map((ref) => ref.specifier));
		for (const specifier of scanModuleSpecifiers(sourceFile)) {
			if (
				matchPathAlias(specifier, project) &&
				!resolvedSpecifiers.has(specifier)
			) {
				unresolvedAlias(specifier);
			}
		}
	}

	for (const ref of refs) {
		const newSpecifier = chooseSpecifier({
			kind: "internal-import",
			fromFile: newPath,
			target: ref.resolvedPath,
			specifier: ref.specifier,
			project,
			preferRelative,
			prefer,
			extensions,
			workspace,
			destination,
			findSibling:
				ref.type === "import-named"
					? () =>
							resolveBarrelSelfImportSibling(
								ref,
								newPath,
								program,
								project,
								resolutionContext
							)
					: undefined,
		});
		if (newSpecifier === null) {
			unresolvedAlias(ref.specifier);
			continue;
		}

		if (newSpecifier !== ref.specifier) {
			const location = findSpecifierLocation(sourceFile, ref);
			if (location) {
				changes.push({
					start: location.start,
					end: location.end,
					newText: newSpecifier,
				});

				updates.push({
					file: newPath,
					line: ref.line,
					oldSpecifier: ref.specifier,
					newSpecifier,
				});
			}
		}
	}

	// Apply changes using shared utility
	const newContent = applyTextChanges(sourceFile.text, changes);

	return { newContent, updates, errors };
}

/**
 * For a moved-in file whose alias/bare import now self-references the
 * destination package barrel (issue #121), find the sibling module inside the
 * package that actually defines ALL the imported bindings — so the import can
 * be rewritten to e.g. `./types` instead of a self-referential barrel import.
 *
 * Returns the sibling module path only when every binding resolves to a single
 * module that is not the moved file itself; otherwise null, leaving the caller
 * with the safe relative-to-barrel fallback. Bindings spanning multiple modules
 * would require import splitting and are intentionally left to that fallback.
 */
function resolveBarrelSelfImportSibling(
	ref: ReturnType<typeof scanModuleReferences>[number],
	newPath: string,
	program: Pick<ts.Program, "getSourceFile">,
	project: ProjectConfig,
	resolutionContext?: ResolutionContext
): string | null {
	const barrelPath = ref.resolvedPath;
	if (removeExtension(path.basename(barrelPath)) !== "index") {
		return null;
	}
	const bindings = ref.bindings;
	if (!bindings || bindings.length === 0) {
		return null;
	}
	const barrelAst = program.getSourceFile(barrelPath);
	if (!barrelAst) {
		return null;
	}
	const barrels = scanBarrelExports(barrelAst, project, resolutionContext);
	const sources = new Set<string>();
	for (const binding of bindings) {
		const source = findBarrelBindingSource(
			binding.name,
			barrels,
			program,
			!project.compilerOptions.noResolve,
			resolutionContext
		);
		if (!source) {
			return null;
		}
		sources.add(normalizePath(source));
	}
	if (sources.size !== 1) {
		return null;
	}
	const [sibling] = [...sources];
	if (!sibling || sibling === normalizePath(newPath)) {
		return null;
	}
	return sibling;
}

/**
 * Resolve which module a barrel re-exports a given name from: directly for
 * `export { name } from './x'`, or by scanning the target's own exports when
 * the barrel uses a wildcard `export * from './x'`.
 */
function findBarrelBindingSource(
	name: string,
	barrels: ReturnType<typeof scanBarrelExports>,
	program: Pick<ts.Program, "getSourceFile">,
	allowDependencyParsing: boolean,
	resolutionContext?: ResolutionContext
): string | null {
	for (const barrel of barrels) {
		for (const entry of barrel.exports) {
			if (entry.type === "named" && (entry.alias ?? entry.name) === name) {
				return barrel.resolvedPath;
			}
		}
	}
	for (const barrel of barrels) {
		if (!barrel.exports.some((entry) => entry.type === "all")) {
			continue;
		}
		// A streamed graph covers direct imports; a wildcard barrel's sibling
		// can lie another dependency hop outside the config's include set.
		const ast =
			program.getSourceFile(barrel.resolvedPath) ??
			(allowDependencyParsing
				? readDependencySyntax(barrel.resolvedPath, resolutionContext)
				: undefined);
		if (ast && scanExports(ast).some((exp) => exp.name === name)) {
			return barrel.resolvedPath;
		}
	}
	return null;
}

function readDependencySyntax(
	file: string,
	resolutionContext?: ResolutionContext
): ts.SourceFile | undefined {
	if (!resolutionContext) {
		return parseSourceFile(file) ?? undefined;
	}
	const content = resolutionContext.host.readFile(file);
	return content === undefined
		? undefined
		: createSourceFileFromText(file, content);
}
