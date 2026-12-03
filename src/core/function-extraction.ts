import ts from "typescript";
import { blockScopedDeclarationKind, hasModifier } from "./ast-utils.ts";
import { diffDiagnostics } from "./diagnostics.ts";
import {
	analyzeFunctionExtractionRange,
	type FunctionExtractionRange,
} from "./function-extraction-selection.ts";
import { identifierAt } from "./lexical-identifiers.ts";
import {
	type LexicalRenamePlan,
	planLexicalRename,
	type RenameRefusal,
} from "./lexical-rename.ts";
import type { ModuleMutationInput } from "./module-mutation-inventory.ts";
import {
	type CompilerContextProof,
	changedCompilerContext,
	createSourceFileFromText,
	createTypeAwareLanguageService,
	parentOf,
} from "./source-file.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	hasOverlappingChanges,
	refuseTextChanges,
	type TextChange,
} from "./text-changes.ts";

export interface FunctionExtractionSelection {
	name: string;
	start: number;
	end: number;
	parameters: { name: string; type: string }[];
	output?: { name: string; kind: "const" | "let"; type: string };
}

export interface FunctionExtractionPlan {
	changes: TextChange[];
	selection?: FunctionExtractionSelection;
	inputs?: ModuleMutationInput[];
	compilerContext?: CompilerContextProof;
	error?: RenameRefusal;
}

const refusal = (message: string): FunctionExtractionPlan =>
	refuseTextChanges("UnsupportedTarget", message);

function diagnosticLines(service: ts.LanguageService, file: string): string[] {
	return [
		...service.getCompilerOptionsDiagnostics(),
		...service.getSyntacticDiagnostics(file),
		...service.getSemanticDiagnostics(file),
	]
		.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
		.map((diagnostic) => {
			const message = ts.flattenDiagnosticMessageText(
				diagnostic.messageText,
				" "
			);
			return diagnostic.file
				? `${diagnostic.file.fileName}(1,1): error TS${diagnostic.code}: ${message}`
				: `error TS${diagnostic.code}: ${message}`;
		});
}

function generatedHelper(
	source: ts.SourceFile,
	renameLocation: number
): ts.FunctionDeclaration | undefined {
	const identifier = identifierAt(source, renameLocation);
	return (
		identifier &&
		source.statements.find(
			(statement): statement is ts.FunctionDeclaration =>
				ts.isFunctionDeclaration(statement) &&
				statement.name?.text === identifier.text
		)
	);
}

function compilerExtraction(
	service: ts.LanguageService,
	source: ts.SourceFile,
	range: FunctionExtractionRange
):
	| { content: string; helper: ts.FunctionDeclaration; source: ts.SourceFile }
	| undefined {
	const selection = { pos: range.start, end: range.end };
	const refactors = service.getApplicableRefactors(
		source.fileName,
		selection,
		{ provideRefactorNotApplicableReason: true },
		"invoked",
		"refactor.extract.function"
	);
	const format = ts.getDefaultFormatCodeSettings(
		source.text.includes("\r\n") ? "\r\n" : "\n"
	);
	for (const refactor of refactors) {
		for (const action of [...refactor.actions].reverse()) {
			if (action.notApplicableReason) {
				continue;
			}
			const edits = service.getEditsForRefactor(
				source.fileName,
				format,
				selection,
				refactor.name,
				action.name,
				{}
			);
			if (
				edits?.renameFilename !== source.fileName ||
				edits.renameLocation === undefined ||
				edits.edits.length !== 1 ||
				edits.edits[0]?.fileName !== source.fileName ||
				edits.edits[0].isNewFile
			) {
				continue;
			}
			const changes = edits.edits[0].textChanges.map((change) => ({
				start: change.span.start,
				end: change.span.start + change.span.length,
				newText: change.newText,
			}));
			if (hasOverlappingChanges(changes)) {
				continue;
			}
			const content = applyTextChanges(source.text, changes);
			const transformed = createSourceFileFromText(source.fileName, content);
			const helper = generatedHelper(transformed, edits.renameLocation);
			if (helper) {
				return { content, helper, source: transformed };
			}
		}
	}
	return undefined;
}

function inspectGeneratedExtraction(
	original: ts.SourceFile,
	transformed: ts.SourceFile,
	helper: ts.FunctionDeclaration,
	range: FunctionExtractionRange
): string | undefined {
	if (
		!(helper.name && helper.body) ||
		helper.asteriskToken ||
		hasModifier(helper, ts.SyntaxKind.ExportKeyword) ||
		hasModifier(helper, ts.SyntaxKind.AsyncKeyword)
	) {
		return "The compiler did not produce an ordinary private module helper.";
	}
	const originalImports = original.statements
		.filter(ts.isImportDeclaration)
		.map((entry) => entry.getText(original));
	const transformedImports = transformed.statements
		.filter(ts.isImportDeclaration)
		.map((entry) => entry.getText(transformed));
	if (
		transformed.statements.length !== original.statements.length + 1 ||
		JSON.stringify(originalImports) !== JSON.stringify(transformedImports)
	) {
		return "The helper requires additional imports or declarations outside the supported extraction scope.";
	}
	if (
		helper.parameters.length !== range.inputs.size ||
		helper.parameters.some(
			(parameter) =>
				!(ts.isIdentifier(parameter.name) && parameter.type) ||
				parameter.initializer !== undefined ||
				parameter.dotDotDotToken !== undefined ||
				!range.inputs.has(parameter.name.text)
		)
	) {
		return "The generated parameters do not exactly represent stable local read dependencies.";
	}
	const calls: ts.CallExpression[] = [];
	const helperName = helper.name.text;
	const visit = (node: ts.Node): void => {
		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === helperName
		) {
			calls.push(node);
		}
		ts.forEachChild(node, visit);
	};
	visit(transformed);
	const call = calls[0];
	if (
		calls.length !== 1 ||
		call?.arguments.length !== helper.parameters.length ||
		call.arguments.some(
			(argument, index) =>
				!ts.isIdentifier(argument) ||
				argument.text !== helper.parameters[index]?.name.getText(transformed)
		)
	) {
		return "The replacement call does not preserve the selected input bindings.";
	}
	const replacement = parentOf(call);
	if (!range.output) {
		return replacement && ts.isExpressionStatement(replacement)
			? undefined
			: "A no-output selection must become one plain call.";
	}
	const declarations = parentOf(replacement);
	if (
		!(
			replacement &&
			ts.isVariableDeclaration(replacement) &&
			ts.isIdentifier(replacement.name) &&
			replacement.name.text === range.output.name &&
			declarations &&
			ts.isVariableDeclarationList(declarations) &&
			declarations.declarations.length === 1 &&
			blockScopedDeclarationKind(declarations) === range.output.kind
		)
	) {
		return "The replacement does not preserve the sole escaping binding and its declaration kind.";
	}
	return undefined;
}

/** Preserve the selected call site's flow/literal input types. The compiler's
 * general extraction widens primitive literals, which can change overloads. */
function preserveExtractionTypes(
	checker: ts.TypeChecker,
	original: ts.SourceFile,
	generated: {
		content: string;
		helper: ts.FunctionDeclaration;
		source: ts.SourceFile;
	},
	range: FunctionExtractionRange
): typeof generated | undefined {
	const printer = ts.createPrinter({
		newLine: original.text.includes("\r\n")
			? ts.NewLineKind.CarriageReturnLineFeed
			: ts.NewLineKind.LineFeed,
	});
	const typeText = (type: ts.Type): string | undefined => {
		const node = checker.typeToTypeNode(
			type,
			original,
			ts.NodeBuilderFlags.NoTruncation
		);
		return node && printer.printNode(ts.EmitHint.Unspecified, node, original);
	};
	const changes: TextChange[] = [];
	for (const parameter of generated.helper.parameters) {
		const input = range.inputs.get(parameter.name.getText(generated.source));
		const text = input && typeText(input.type);
		if (!(text && parameter.type)) {
			return undefined;
		}
		changes.push({
			start: parameter.type.getStart(generated.source),
			end: parameter.type.getEnd(),
			newText: text,
		});
	}
	if (range.output?.kind === "const") {
		const text = typeText(range.output.type);
		const body = generated.helper.body;
		if (!(text && body)) {
			return undefined;
		}
		if (generated.helper.type) {
			changes.push({
				start: generated.helper.type.getStart(generated.source),
				end: generated.helper.type.getEnd(),
				newText: text,
			});
		} else {
			const closingParen = generated.helper
				.getChildren(generated.source)
				.find((node) => node.kind === ts.SyntaxKind.CloseParenToken);
			if (!closingParen) {
				return undefined;
			}
			changes.push({
				start: closingParen.getEnd(),
				end: closingParen.getEnd(),
				newText: `: ${text}`,
			});
		}
	}
	const content = applyTextChanges(generated.content, changes);
	const source = createSourceFileFromText(original.fileName, content);
	const name = generated.helper.name?.text;
	const helper = source.statements.find(
		(statement): statement is ts.FunctionDeclaration =>
			ts.isFunctionDeclaration(statement) && statement.name?.text === name
	);
	return helper ? { content, source, helper } : undefined;
}

/** Produce only plain edits and type-context receipts; no compiler survives
 * planning and no file is written by this function. */
export function planFunctionExtraction(
	file: string,
	content: string,
	start: number,
	end: number,
	name: string,
	options: ts.CompilerOptions,
	currentDirectory: string
): FunctionExtractionPlan {
	const scope = createTypeAwareLanguageService(
		file,
		content,
		options,
		currentDirectory
	);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (!(program && source)) {
			return refuseTextChanges(
				"InvalidSource",
				"The selected source could not be loaded for typed extraction."
			);
		}
		const range = analyzeFunctionExtractionRange(
			source,
			scope.service,
			program.getTypeChecker(),
			start,
			end,
			name
		);
		if ("code" in range) {
			return { changes: [], error: range };
		}
		const before = diagnosticLines(scope.service, file);
		if (before.length > 0) {
			return refusal(
				`The selected file must have a complete valid type context before extraction: ${before[0]}`
			);
		}
		const extracted = compilerExtraction(scope.service, source, range);
		if (!extracted) {
			return refusal(
				"The compiler cannot represent this selection as a same-file module helper."
			);
		}
		const invalid = inspectGeneratedExtraction(
			source,
			extracted.source,
			extracted.helper,
			range
		);
		if (invalid) {
			return refusal(invalid);
		}
		const generated = preserveExtractionTypes(
			program.getTypeChecker(),
			source,
			extracted,
			range
		);
		if (!generated) {
			return refusal(
				"A selected input or output type cannot be represented in the helper."
			);
		}
		const helperName = generated.helper.name;
		if (!helperName) {
			return refusal("The generated helper has no binding name.");
		}
		const renamed: LexicalRenamePlan =
			helperName.text === name
				? { changes: [] }
				: planLexicalRename(
						file,
						generated.content,
						helperName.getStart(generated.source),
						helperName.text,
						name,
						options
					);
		if (renamed.error) {
			return { changes: [], error: renamed.error };
		}
		const transformed = applyTextChanges(generated.content, renamed.changes);
		scope.update(transformed);
		const delta = diffDiagnostics(before, diagnosticLines(scope.service, file));
		if (delta.newErrors.length > 0) {
			return refusal(
				`Extraction introduces a type error: ${delta.newErrors[0]}`
			);
		}
		const updatedProgram = scope.service.getProgram();
		const updatedSource = updatedProgram?.getSourceFile(file);
		const helper = updatedSource?.statements.find(
			(statement): statement is ts.FunctionDeclaration =>
				ts.isFunctionDeclaration(statement) && statement.name?.text === name
		);
		if (!(helper && updatedSource && updatedProgram)) {
			return refusal(
				"The generated helper could not be verified after renaming."
			);
		}
		const checker = updatedProgram.getTypeChecker();
		const signature = checker.getSignatureFromDeclaration(helper);
		if (!signature) {
			return refusal("The generated helper has no complete callable type.");
		}
		const parameters = helper.parameters.map((parameter) => ({
			name: parameter.name.getText(updatedSource),
			type: parameter.type?.getText(updatedSource) ?? "",
		}));
		const compilerContext = scope.contextProof();
		const changed = changedCompilerContext(compilerContext);
		if (changed) {
			return refuseTextChanges(
				"StaleSource",
				`A compiler input changed during extraction: ${changed}`
			);
		}
		return {
			changes: [{ start: 0, end: content.length, newText: transformed }],
			selection: {
				name,
				start,
				end,
				parameters,
				...(range.output
					? {
							output: {
								name: range.output.name,
								kind: range.output.kind,
								type: checker.typeToString(
									checker.getReturnTypeOfSignature(signature),
									helper,
									ts.TypeFormatFlags.NoTruncation
								),
							},
						}
					: {}),
			},
			inputs: [...scope.reads].map(([inputFile, text]) => ({
				file: inputFile,
				expectedHash: hashPlannedContent(text),
			})),
			compilerContext,
		};
	} catch (error) {
		return refuseTextChanges(
			"InvalidSource",
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		scope.service.dispose();
	}
}
