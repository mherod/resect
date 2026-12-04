import ts from "typescript";
import { hasModifier } from "./ast-utils.ts";
import { movedPosition } from "./extraction-bindings.ts";
import {
	type InterfaceExtractionInput,
	parseInterfaceMembers,
	validInterfaceName,
} from "./interface-extraction-input.ts";
import { selectInterfaceClass } from "./interface-extraction-selection.ts";
import {
	classMemberTypeState,
	interfaceMemberContract,
	preservesInterfaceContract,
} from "./interface-extraction-types.ts";
import { hasUnsafeLexicalScope } from "./lexical-rename.ts";
import {
	changedCompilerContext,
	createTypeAwareLanguageService,
	languageServiceErrors,
} from "./source-file.ts";
import {
	applyTextChanges,
	hashPlannedContent,
	refuseTextChanges,
	type TextChange,
} from "./text-changes.ts";
import { typedSourceDeclarationErrors } from "./typed-source-diagnostics.ts";
import type { TypedSourcePlan } from "./typed-source-plan.ts";

export interface InterfaceExtractionSelection {
	name: string;
	className: string;
	position: number;
	members: string[];
	exported: boolean;
}

export type InterfaceExtractionPlan =
	TypedSourcePlan<InterfaceExtractionSelection>;

export function planInterfaceExtraction(
	file: string,
	content: string,
	input: InterfaceExtractionInput,
	options: ts.CompilerOptions,
	currentDirectory: string
): InterfaceExtractionPlan {
	if (
		!Number.isSafeInteger(input.position) ||
		input.position < 0 ||
		input.position >= content.length
	) {
		return refuseTextChanges(
			"InvalidPosition",
			"Position must select the class declaration name using a valid UTF-16 offset."
		);
	}
	if (!validInterfaceName(input.name)) {
		return refuseTextChanges(
			"InvalidName",
			"The interface name must be a valid type declaration identifier."
		);
	}
	let members: string[];
	try {
		members = parseInterfaceMembers(input.members);
	} catch (error) {
		return refuseTextChanges(
			"UnsupportedTarget",
			error instanceof Error ? error.message : String(error)
		);
	}
	const scope = createTypeAwareLanguageService(
		file,
		content,
		options,
		currentDirectory
	);
	try {
		const program = scope.service.getProgram();
		const source = program?.getSourceFile(file);
		if (
			!(
				program &&
				source &&
				ts.isExternalModule(source) &&
				!source.isDeclarationFile
			) ||
			hasUnsafeLexicalScope(source)
		) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"Select a class in an executable TypeScript module with statically known scope."
			);
		}
		if (
			languageServiceErrors(scope.service, file).length ||
			typedSourceDeclarationErrors(program, source, options)
		) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"The source must have complete unsuppressed type and declaration context."
			);
		}
		const checker = program.getTypeChecker();
		if (checker.resolveName(input.name, source, ts.SymbolFlags.All, false)) {
			return refuseTextChanges(
				"NameConflict",
				"The interface name already resolves to a local, imported or global declaration."
			);
		}
		const target = selectInterfaceClass(
			source,
			checker,
			input.position,
			members
		);
		const beforeTypes = classMemberTypeState(target, checker);
		const newline = content.includes("\r\n") ? "\r\n" : "\n";
		const exported = hasModifier(
			target.declaration,
			ts.SyntaxKind.ExportKeyword
		);
		const contracts = target.members.map((member) =>
			interfaceMemberContract(member, source, checker)
		);
		const insertion = target.declaration.getStart(source, true);
		const prefix =
			insertion > 0 && content[insertion - 1] !== "\n" ? newline : "";
		const heritage = target.declaration.heritageClauses?.find(
			(clause) => clause.token === ts.SyntaxKind.ImplementsKeyword
		);
		const lastType = heritage?.types.at(-1);
		const heritagePosition = lastType?.getEnd() ?? target.name.getEnd();
		const changes: TextChange[] = [
			{
				start: insertion,
				end: insertion,
				newText: `${prefix}${exported ? "export " : ""}interface ${input.name} {${newline}\t${contracts.join(`${newline}\t`)}${newline}}${newline}${newline}`,
			},
			{
				start: heritagePosition,
				end: heritagePosition,
				newText: lastType ? `, ${input.name}` : ` implements ${input.name}`,
			},
		];
		scope.update(applyTextChanges(content, changes));
		const updatedProgram = scope.service.getProgram();
		const updated = updatedProgram?.getSourceFile(file);
		if (!(updatedProgram && updated)) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"The extracted interface could not be rebound."
			);
		}
		const afterChecker = updatedProgram.getTypeChecker();
		const updatedTarget = selectInterfaceClass(
			updated,
			afterChecker,
			movedPosition(target.name.getStart(source), changes),
			members
		);
		const contract = updated.statements.find(
			(statement): statement is ts.InterfaceDeclaration =>
				ts.isInterfaceDeclaration(statement) &&
				statement.name.text === input.name
		);
		if (
			!contract ||
			languageServiceErrors(scope.service, file).length ||
			typedSourceDeclarationErrors(updatedProgram, updated, options) ||
			classMemberTypeState(updatedTarget, afterChecker) !== beforeTypes ||
			!preservesInterfaceContract(
				source,
				target,
				checker,
				updated,
				updatedTarget,
				contract,
				afterChecker,
				changes
			)
		) {
			return refuseTextChanges(
				"UnsupportedTarget",
				"The generated interface would change member bindings, inferred types, assignability or declaration context."
			);
		}
		const compilerContext = scope.contextProof();
		const stale = changedCompilerContext(compilerContext);
		if (stale) {
			return refuseTextChanges(
				"StaleSource",
				`A compiler input changed during interface extraction: ${stale}`
			);
		}
		return {
			changes,
			selection: {
				name: input.name,
				className: target.name.text,
				position: input.position,
				members: target.members.map((member) => member.name),
				exported,
			},
			inputs: [...scope.reads].map(([inputFile, text]) => ({
				file: inputFile,
				expectedHash: hashPlannedContent(text),
			})),
			compilerContext,
		};
	} catch (error) {
		return refuseTextChanges(
			"UnsupportedTarget",
			error instanceof Error ? error.message : String(error)
		);
	} finally {
		scope.service.dispose();
	}
}
