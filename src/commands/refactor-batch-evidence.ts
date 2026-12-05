import ts from "typescript";
import { createProgram } from "../core/project.ts";
import { createOverlayCompilerHost } from "../core/resolution-overlay.ts";
import { normalizePath } from "../core/resolver.ts";
import { getDeclarationModuleSpecifier } from "../core/scanner.ts";
import type { ProjectConfig } from "../types.ts";

/** Measure static module edges, including type-only imports and re-exports. */
export function measureBoundary(
	kind: "dependency" | "cycle",
	from: string,
	to: string,
	project: ProjectConfig,
	overlay: ReadonlyMap<string, string | null>
): number {
	if (from === to) {
		throw new Error("Boundary measurement requires two distinct modules.");
	}
	const program = createProgram(
		project,
		[from, to],
		createOverlayCompilerHost(project.compilerOptions, overlay)
	);
	const checker = program.getTypeChecker();
	const reaches = (
		start: string,
		target: string,
		transitive: boolean
	): boolean => {
		const initial = program.getSourceFile(start);
		if (!initial) {
			return false;
		}
		const pending = [initial];
		const seen = new Set<ts.SourceFile>();
		for (const file of pending) {
			if (seen.has(file)) {
				continue;
			}
			seen.add(file);
			for (const statement of file.statements) {
				const specifier = getDeclarationModuleSpecifier(statement);
				const dependency =
					specifier &&
					checker
						.getSymbolAtLocation(specifier)
						?.declarations?.find(ts.isSourceFile);
				if (dependency && normalizePath(dependency.fileName) === target) {
					return true;
				}
				if (dependency && transitive) {
					pending.push(dependency);
				}
			}
		}
		return false;
	};
	return Number(
		kind === "cycle"
			? reaches(from, to, true) && reaches(to, from, true)
			: reaches(from, to, false)
	);
}
