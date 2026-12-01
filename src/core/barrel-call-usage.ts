import ts from "typescript";
import type { ModuleReference } from "../types/graph.ts";
import type { DependencyGraph } from "./graph.ts";
import { normalizePath } from "./resolver.ts";
import { unwrapParentheses } from "./scanner.ts";
import { parentOf } from "./source-file.ts";

type BarrelCallUsage = "moved" | "remaining" | "mixed" | "unknown";

/** Map names exposed by each barrel back to the moved module's export names. */
export function movedBarrelExports(
	graph: DependencyGraph,
	sourcePath: string,
	movedNames: ReadonlySet<string>
): ReadonlyMap<string, ReadonlyMap<string, string | null>> {
	const source = normalizePath(sourcePath);
	const exports = new Map<string, Map<string, string | null>>([
		[
			source,
			new Map(
				[...movedNames].map((name) => [name, name === "default" ? null : name])
			),
		],
	]);
	const pending = new Set([source]);
	for (const file of pending) {
		pending.delete(file);
		const names = exports.get(file);
		if (!names) {
			continue;
		}
		for (const ref of graph.importedBy.get(file) ?? []) {
			const additions = new Map<string, string | null>();
			if (ref.type === "export-from") {
				for (const binding of ref.bindings ?? []) {
					const original = names.get(binding.name);
					if (original !== undefined) {
						additions.set(binding.alias ?? binding.name, original);
					}
				}
			} else if (ref.type === "export-all") {
				for (const [name, original] of names) {
					if (name !== "default") {
						const explicit = graph.sourceMetadata
							?.get(normalizePath(ref.sourceFile))
							?.exports.some((exp) => exp.name === name);
						// A local or named export can shadow a wildcard's same-named export.
						additions.set(name, explicit ? null : original);
					}
				}
			} else if (ref.type === "export-all-as") {
				for (const binding of ref.bindings ?? []) {
					additions.set(binding.name, null);
				}
			}
			const barrel = normalizePath(ref.sourceFile);
			const existing = exports.get(barrel) ?? new Map<string, string | null>();
			for (const [name, original] of additions) {
				const previous = existing.get(name);
				const next =
					previous !== undefined && previous !== original ? null : original;
				if (previous !== next) {
					existing.set(name, next);
					exports.set(barrel, existing);
					pending.add(barrel);
				}
			}
		}
	}
	return exports;
}

function literalName(node: ts.Node): string | undefined {
	return ts.isIdentifier(node) ||
		ts.isStringLiteral(node) ||
		ts.isNumericLiteral(node)
		? node.text
		: undefined;
}

function findCall(
	sourceFile: ts.SourceFile,
	ref: ModuleReference
): ts.CallExpression | undefined {
	const position = sourceFile.getPositionOfLineAndCharacter(
		ref.line - 1,
		ref.column - 1
	);
	function visit(node: ts.Node): ts.CallExpression | undefined {
		if (ts.isCallExpression(node) && node.getStart(sourceFile) === position) {
			return node;
		}
		return ts.forEachChild(node, visit);
	}
	return visit(sourceFile);
}

function mockExportNames(call: ts.CallExpression): string[] | undefined {
	const factory = call.arguments[1];
	if (
		!(
			factory &&
			(ts.isArrowFunction(factory) || ts.isFunctionExpression(factory))
		)
	) {
		return;
	}
	if (
		factory.asteriskToken ||
		factory.modifiers?.some(
			(modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword
		)
	) {
		return;
	}
	let body: ts.Expression | undefined;
	if (ts.isBlock(factory.body)) {
		// More complex control flow can return a different module surface.
		const statement = factory.body.statements[0];
		if (
			factory.body.statements.length !== 1 ||
			!statement ||
			!ts.isReturnStatement(statement)
		) {
			return;
		}
		body = statement.expression;
	} else {
		body = factory.body;
	}
	if (!body) {
		return;
	}
	const returned = unwrapParentheses(body);
	if (!ts.isObjectLiteralExpression(returned)) {
		return;
	}
	const names: string[] = [];
	for (const property of returned.properties) {
		if (ts.isSpreadAssignment(property)) {
			return;
		}
		const name = literalName(property.name);
		if (name === undefined || name === "__proto__") {
			return;
		}
		names.push(name);
	}
	return names;
}

function importedExportNames(
	call: ts.CallExpression,
	dynamic: boolean
): string[] | undefined {
	let expression: ts.Node = call;
	let parent = parentOf(expression);
	while (parent && ts.isParenthesizedExpression(parent)) {
		expression = parent;
		parent = parentOf(expression);
	}
	if (dynamic) {
		if (!(parent && ts.isAwaitExpression(parent))) {
			return;
		}
		expression = parent;
		parent = parentOf(expression);
		while (parent && ts.isParenthesizedExpression(parent)) {
			expression = parent;
			parent = parentOf(expression);
		}
	}
	if (!parent) {
		return;
	}
	if (
		ts.isPropertyAccessExpression(parent) &&
		parent.expression === expression
	) {
		return [parent.name.text];
	}
	if (
		ts.isElementAccessExpression(parent) &&
		parent.expression === expression
	) {
		return ts.isStringLiteral(parent.argumentExpression)
			? [parent.argumentExpression.text]
			: undefined;
	}
	if (
		!(
			ts.isVariableDeclaration(parent) &&
			parent.initializer === expression &&
			ts.isObjectBindingPattern(parent.name)
		)
	) {
		return;
	}
	const names: string[] = [];
	for (const binding of parent.name.elements) {
		if (binding.dotDotDotToken) {
			return;
		}
		const name = literalName(binding.propertyName ?? binding.name);
		if (name === undefined) {
			return;
		}
		names.push(name);
	}
	return names;
}

/** Only route barrel calls when their complete module surface is explicit. */
export function classifyBarrelCallUsage(
	sourceFile: ts.SourceFile,
	ref: ModuleReference,
	movedExports: ReadonlyMap<string, string | null> | undefined
): BarrelCallUsage | undefined {
	if (ref.type === "require-resolve") {
		return "remaining";
	}
	if (
		ref.type !== "import-dynamic" &&
		ref.type !== "require" &&
		ref.type !== "jest-mock"
	) {
		return;
	}
	const call = findCall(sourceFile, ref);
	if (!call) {
		return "unknown";
	}
	const names =
		ref.type === "jest-mock"
			? mockExportNames(call)
			: importedExportNames(call, ref.type === "import-dynamic");
	if (!(names?.length && movedExports)) {
		return "unknown";
	}
	if (
		names.some(
			(name) => movedExports.has(name) && movedExports.get(name) !== name
		)
	) {
		// Moving a module does not recreate a barrel's renamed/namespace exports.
		return "unknown";
	}
	const moved = names.filter((name) => movedExports.has(name)).length;
	if (moved === 0) {
		return "remaining";
	}
	return moved === names.length ? "moved" : "mixed";
}
