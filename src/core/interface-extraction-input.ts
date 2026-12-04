import ts from "typescript";
import { isIdentifierName } from "./ast-utils.ts";
import { createSourceFileFromText } from "./source-file.ts";

export interface InterfaceExtractionInput {
	name: string;
	position: number;
	members: readonly string[];
}

export function parseInterfaceMembers(value: unknown): string[] {
	if (
		!Array.isArray(value) ||
		value.length === 0 ||
		value.some((member) => typeof member !== "string" || member.length === 0)
	) {
		throw new Error(
			"Members must be a non-empty array of explicit member names."
		);
	}
	const members: string[] = [];
	for (const member of value) {
		if (typeof member !== "string" || members.includes(member)) {
			throw new Error("Every selected member name must appear exactly once.");
		}
		members.push(member);
	}
	return members;
}

export function validInterfaceName(name: string): boolean {
	if (!isIdentifierName(name)) {
		return false;
	}
	const source = createSourceFileFromText(
		"interface-name.ts",
		`interface ${name} {}`
	);
	const declaration = source.statements[0];
	return Boolean(
		source.statements.length === 1 &&
			declaration &&
			ts.isInterfaceDeclaration(declaration) &&
			declaration.name.text === name &&
			declaration.getEnd() === source.text.length
	);
}
