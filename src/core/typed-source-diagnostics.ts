import ts from "typescript";

/** Typed source transformations must preserve declaration emit when enabled. */
export function typedSourceDeclarationErrors(
	program: ts.Program,
	source: ts.SourceFile,
	options: ts.CompilerOptions
): boolean {
	const declarationEnabled = [
		options.declaration,
		options.composite,
		options.isolatedDeclarations,
	].some((enabled) => enabled === true);
	return Boolean(
		declarationEnabled &&
			program
				.getDeclarationDiagnostics(source)
				.some(
					(diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error
				)
	);
}
