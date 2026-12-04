import ts from "typescript";
import { identifierSymbol } from "./lexical-identifiers.ts";
import type { MemberIdentifier } from "./private-member-target.ts";
import { createPositionMapping, type TextChange } from "./text-changes.ts";

export function memberIdentifierIndex(
	source: ts.SourceFile
): Map<number, MemberIdentifier> {
	const identifiers = new Map<number, MemberIdentifier>();
	const visit = (node: ts.Node) => {
		if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
			identifiers.set(node.getStart(source), node);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return identifiers;
}

function symbolOf(
	node: MemberIdentifier,
	checker: ts.TypeChecker
): ts.Symbol | undefined {
	return ts.isIdentifier(node)
		? identifierSymbol(node, checker)
		: checker.getSymbolAtLocation(node);
}

interface MemberIdentity {
	position: number;
	text: string;
	selected: boolean;
	declarations: { file: string; kind: ts.SyntaxKind; position: number }[];
}

export function captureMemberIdentities(
	source: ts.SourceFile,
	checker: ts.TypeChecker,
	target: ts.Symbol
): MemberIdentity[] {
	return [...memberIdentifierIndex(source)].map(([position, node]) => {
		const symbol = symbolOf(node, checker);
		return {
			position,
			text: node.text,
			selected: symbol === target,
			declarations: (symbol?.declarations ?? []).map((declaration) => ({
				file: declaration.getSourceFile().fileName,
				kind: declaration.kind,
				position: declaration.getStart(declaration.getSourceFile()),
			})),
		};
	});
}

/** A successful typecheck alone cannot detect capture by another private name. */
export function preservesMemberIdentities(
	before: ReadonlyMap<string, MemberIdentity[]>,
	program: ts.Program,
	changes: ReadonlyMap<string, TextChange[]>,
	newName: string
): boolean {
	const checker = program.getTypeChecker();
	const mappings = new Map(
		[...changes].map(([file, edits]) => [file, createPositionMapping(edits)])
	);
	const moved = (file: string, position: number) =>
		mappings.get(file)?.forward(position) ?? position;
	for (const [file, identities] of before) {
		const source = program.getSourceFile(file);
		if (!source) {
			return false;
		}
		const identifiers = memberIdentifierIndex(source);
		for (const identity of identities) {
			const node = identifiers.get(moved(file, identity.position));
			if (node?.text !== (identity.selected ? newName : identity.text)) {
				return false;
			}
			const expected = identity.declarations
				.map((entry) =>
					JSON.stringify([
						entry.file,
						entry.kind,
						moved(entry.file, entry.position),
					])
				)
				.sort();
			const actual = (symbolOf(node, checker)?.declarations ?? [])
				.map((declaration) => {
					const owner = declaration.getSourceFile();
					return JSON.stringify([
						owner.fileName,
						declaration.kind,
						declaration.getStart(owner),
					]);
				})
				.sort();
			if (JSON.stringify(expected) !== JSON.stringify(actual)) {
				return false;
			}
		}
	}
	return true;
}
