import ts from "typescript";
import type { ProjectConfig } from "../types.ts";
import type {
	ModuleMutationInput,
	ModuleMutationInventory,
	ModuleMutationRefusal,
} from "./module-mutation-inventory.ts";
import { reachableNodes } from "./reachability.ts";
import { createOverlayCompilerHost } from "./resolution-overlay.ts";
import { normalizePath } from "./resolver.ts";
import { hashPlannedContent } from "./text-changes.ts";

export interface DeclarationCompatibilityExport {
	name: string;
	source: string;
	target: string;
	wildcardBarrels: string[];
}

const INCOMPLETE_EXPORT_DIAGNOSTICS = new Set([
	2305, 2306, 2307, 2308, 2459, 2614, 2792,
]);

/** An ordinary wildcard barrel can retain its exact statement when the
 * original export becomes a live compatibility alias. */
export function declarationWildcardBarrels(
	inventory: ModuleMutationInventory,
	source: string
): string[] {
	const files = reachableNodes([source], (file) =>
		(inventory.consumers.get(file) ?? [])
			.filter((usage) => usage.type === "export-all" && !usage.nested)
			.map((usage) => usage.file)
	);
	files.delete(source);
	return [...files].sort();
}

function exportedDeclaration(
	program: ts.Program,
	file: string,
	name: string
): ts.Declaration | undefined {
	const source = program.getSourceFile(file);
	if (!source) {
		return;
	}
	const checker = program.getTypeChecker();
	const module = checker.getSymbolAtLocation(source);
	const symbol =
		module &&
		checker.getExportsOfModule(module).find((entry) => entry.name === name);
	if (!symbol) {
		return;
	}
	const resolved =
		symbol.flags === ts.SymbolFlags.Alias
			? checker.getAliasedSymbol(symbol)
			: symbol;
	return resolved.declarations?.length === 1
		? resolved.declarations[0]
		: undefined;
}

interface CompatibilityProof {
	inputs: ModuleMutationInput[];
	error?: ModuleMutationRefusal;
}

/** Check the selected symbol through each original and proposed export path.
 * These small programs exist only for opt-in aliases and retain plain reads. */
export function proveDeclarationCompatibility(
	project: ProjectConfig,
	exports: readonly DeclarationCompatibilityExport[],
	overlay: ReadonlyMap<string, string | null>,
	proposed: boolean
): CompatibilityProof {
	const roots = new Set<string>();
	for (const entry of exports) {
		roots.add(entry.source);
		if (proposed) {
			roots.add(entry.target);
		}
		for (const file of entry.wildcardBarrels) {
			roots.add(file);
		}
	}
	const options = {
		...project.compilerOptions,
		noEmit: true,
		noLib: true,
		noResolve: false,
		noCheck: false,
		types: [],
	};
	const program = ts.createProgram(
		[...roots],
		options,
		createOverlayCompilerHost(options, overlay)
	);
	for (const entry of exports) {
		const owner = proposed ? entry.target : entry.source;
		const expected = exportedDeclaration(program, owner, entry.name);
		for (const file of [entry.source, ...entry.wildcardBarrels, owner]) {
			const module = program.getSourceFile(file);
			const incomplete =
				module &&
				program
					.getSemanticDiagnostics(module)
					.some((diagnostic) =>
						INCOMPLETE_EXPORT_DIAGNOSTICS.has(diagnostic.code)
					);
			if (
				!expected ||
				normalizePath(expected.getSourceFile().fileName) !== owner ||
				incomplete ||
				exportedDeclaration(program, file, entry.name) !== expected
			) {
				return {
					inputs: [],
					error: {
						file,
						code: "IncompleteCoverage",
						message: `Cannot prove that export "${entry.name}" from "${file}" resolves uniquely to the selected declaration in "${owner}". Check wildcard exports and use an explicit re-export to disambiguate this name.`,
					},
				};
			}
		}
	}
	return {
		inputs: program.getSourceFiles().flatMap((source) => {
			const file = normalizePath(source.fileName);
			return overlay.has(file)
				? []
				: [{ file, expectedHash: hashPlannedContent(source.text) }];
		}),
	};
}
