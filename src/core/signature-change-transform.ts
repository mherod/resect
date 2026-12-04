import ts from "typescript";
import { identifierAt } from "./lexical-identifiers.ts";
import { planLexicalRename } from "./lexical-rename.ts";
import { commaListParts } from "./module-statement-partition.ts";
import {
	type ParameterIntroductionSelection,
	parameterExpressionReplacement,
} from "./parameter-introduction.ts";
import type {
	SignatureCallPlan,
	SignatureTarget,
} from "./signature-change-analysis.ts";
import type { SignatureParameter } from "./signature-change-input.ts";
import { createSourceFileFromText, parentOf } from "./source-file.ts";
import {
	applyTextChanges,
	hasOverlappingChanges,
	type TextChange,
} from "./text-changes.ts";

export function signatureCallChanges(
	calls: SignatureCallPlan[],
	parameters: SignatureParameter[],
	count: number,
	argumentsByParameter: ReadonlyMap<number, ReadonlyMap<string, string>>
): TextChange[] {
	const retained = parameters
		.filter((entry) => "from" in entry)
		.map((entry) => entry.from);
	const originalOrder = retained.every(
		(from, index) => index === 0 || from > (retained[index - 1] ?? -1)
	);
	const changes: TextChange[] = [];
	for (const call of calls) {
		if (call.chunks.length !== count) {
			throw new Error(
				`Line ${call.line}: each direct call must supply exactly ${count} original arguments.`
			);
		}
		if (!originalOrder && call.safe.some((safe) => !safe)) {
			throw new Error(
				`Line ${call.line}: reordering may change argument evaluation.`
			);
		}
		if (call.safe.some((safe, index) => !(retained.includes(index) || safe))) {
			throw new Error(
				`Line ${call.line}: removing an argument may discard an effect or initialization failure.`
			);
		}
		const identity =
			parameters.length === count &&
			parameters.every(
				(entry, index) => "from" in entry && entry.from === index
			);
		if (identity) {
			continue;
		}
		const chunks = parameters.map((entry, index) => {
			if ("from" in entry) {
				return call.chunks[entry.from] ?? "";
			}
			const value = argumentsByParameter
				.get(index)
				?.get(`${call.file}\0${call.position}`);
			if (value === undefined) {
				throw new Error("An appended call argument is missing.");
			}
			return ` ${value}`;
		});
		changes.push({
			start: call.start,
			end: call.end,
			newText: chunks.join(",") + (chunks.length > 0 ? call.trailing : ""),
		});
	}
	if (hasOverlappingChanges(changes)) {
		throw new Error(
			"Nested affected calls require overlapping edits and are unsupported."
		);
	}
	return changes;
}

function selectedFunction(file: string, content: string, position: number) {
	const source = createSourceFileFromText(file, content);
	const identifier = identifierAt(source, position);
	const declaration = parentOf(identifier);
	if (
		!(
			identifier &&
			declaration &&
			ts.isFunctionDeclaration(declaration) &&
			declaration.name === identifier
		)
	) {
		throw new Error(
			"The selected function moved outside its planned identity."
		);
	}
	return { source, declaration };
}

/** Temporary bindings let swaps pass through the existing capture-proof rename owner. */
export function transformSignature(
	file: string,
	original: string,
	target: SignatureTarget,
	parameters: SignatureParameter[],
	callChanges: TextChange[],
	options: ts.CompilerOptions,
	introduction?: ParameterIntroductionSelection
): string {
	let content = applyTextChanges(original, callChanges);
	const position =
		target.position +
		callChanges
			.filter((change) => change.end <= target.position)
			.reduce(
				(delta, change) =>
					delta + change.newText.length - (change.end - change.start),
				0
			);
	const temporary = new Map<number, string>();
	let counter = 0;
	const newTemporary = (): string => {
		let name: string;
		do {
			name = `__resectParameter${counter++}`;
		} while (content.includes(name));
		return name;
	};
	const rename = (index: number, name: string): void => {
		const { source, declaration } = selectedFunction(file, content, position);
		const parameter = declaration.parameters[index];
		if (!(parameter && ts.isIdentifier(parameter.name))) {
			throw new Error("A selected parameter no longer exists.");
		}
		const plan = planLexicalRename(
			file,
			content,
			parameter.name.getStart(source),
			parameter.name.text,
			name,
			options
		);
		if (plan.error) {
			throw new Error(plan.error.message);
		}
		content = applyTextChanges(content, plan.changes);
	};
	for (const entry of parameters) {
		if (
			"from" in entry &&
			entry.name !== undefined &&
			entry.name !== target.parameters[entry.from]?.name
		) {
			const name = newTemporary();
			temporary.set(entry.from, name);
			rename(entry.from, name);
		}
	}
	const { source, declaration } = selectedFunction(file, content, position);
	const parts = commaListParts(source, declaration, declaration.parameters);
	const newNames = new Map<number, string>();
	const chunks = parameters.map((entry, index) => {
		if ("from" in entry) {
			return parts.chunks[entry.from] ?? "";
		}
		const name = newTemporary();
		newNames.set(index, name);
		return ` ${name}: ${entry.type}`;
	});
	const sameOrder =
		parameters.length === target.parameters.length &&
		parameters.every((entry, index) => "from" in entry && entry.from === index);
	if (!sameOrder) {
		content = applyTextChanges(content, [
			{
				start: parts.start,
				end: parts.end,
				newText: chunks.join(",") + (chunks.length > 0 ? parts.trailing : ""),
			},
		]);
	}
	if (introduction) {
		const temporaryName = newNames.get(parameters.length - 1);
		const current = selectedFunction(file, content, position);
		if (!(temporaryName && current.declaration.body)) {
			throw new Error(
				"The introduced parameter has no temporary binding or function body."
			);
		}
		content = applyTextChanges(content, [
			parameterExpressionReplacement(
				current.source,
				current.declaration.body,
				introduction,
				temporaryName
			),
		]);
	}
	for (const [index, entry] of parameters.entries()) {
		if (("from" in entry && temporary.has(entry.from)) || newNames.has(index)) {
			const name = entry.name;
			if (name !== undefined) {
				rename(index, name);
			}
		}
	}
	return content;
}
