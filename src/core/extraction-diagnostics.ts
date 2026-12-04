import ts from "typescript";

/** Local extraction must also preserve declaration emit when it is enabled. */
export function extractionDeclarationErrors(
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
