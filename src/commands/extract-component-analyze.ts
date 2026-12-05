import path from "node:path";
import ts from "typescript";
import { createProgram } from "../core/project.ts";
import { resolveProjectContext } from "../core/project-context.ts";
import { createOverlayCompilerHost } from "../core/resolution-overlay.ts";
import {
	type ExtractComponentOptions,
	resolveJsxTsNode,
} from "./extract-component-locate.ts";

/** A free identifier that becomes a prop on the extracted component. */
export interface PropCandidate {
	/** Identifier name as it appears in the subtree. */
	name: string;
	/** Resolved type string, suitable for Props-interface codegen. */
	type: string;
}

/**
 * A hook invocation inside the selected JSX. Moving the invocation into a child
 * changes its execution context; passing an existing parent hook value does not.
 */
export interface UnliftableHook {
	/** Call target as it appears in the subtree. */
	name: string;
	/** Resolved hook name, e.g. `useState`, including imported aliases. */
	derivedFrom: string;
}

/**
 * Classification report for the free variables of a target JSX subtree.
 * Parent hook values are ordinary typed props. `blocked` reports hook calls
 * inside the selected subtree that cannot move to a different execution context.
 */
export interface FreeVariableReport {
	propCandidates: PropCandidate[];
	unliftableHooks: UnliftableHook[];
	blocked: boolean;
}

const HOOK_NAME_PATTERN = /^use(?:[A-Z0-9]|$)/;

/** Resolve imported/local aliases through the symbol and call signature. */
function invokedHookName(
	call: ts.CallExpression,
	checker: ts.TypeChecker
): string | undefined {
	const callee =
		ts.isPropertyAccessExpression(call.expression) &&
		(call.expression.name.text === "call" ||
			call.expression.name.text === "apply")
			? call.expression.expression
			: call.expression;
	const symbol = checker.getSymbolAtLocation(callee);
	const target =
		symbol?.flags === ts.SymbolFlags.Alias
			? checker.getAliasedSymbol(symbol)
			: symbol;
	const signature =
		callee === call.expression
			? checker.getResolvedSignature(call)
			: checker.getTypeAtLocation(callee).getCallSignatures()[0];
	const declaration = signature?.declaration;
	const names = [target?.getName()];
	if (
		declaration &&
		"name" in declaration &&
		declaration.name &&
		ts.isIdentifier(declaration.name)
	) {
		names.push(declaration.name.text);
	}
	if (
		declaration &&
		ts.isVariableDeclaration(declaration.parent) &&
		ts.isIdentifier(declaration.parent.name)
	) {
		names.push(declaration.parent.name.text);
	}
	if (ts.isIdentifier(callee)) {
		names.push(callee.text);
	} else if (ts.isPropertyAccessExpression(callee)) {
		names.push(callee.name.text);
	} else if (
		ts.isElementAccessExpression(callee) &&
		ts.isStringLiteral(callee.argumentExpression)
	) {
		names.push(callee.argumentExpression.text);
	}
	return names.find(
		(name) => name !== undefined && HOOK_NAME_PATTERN.test(name)
	);
}

type FunctionLike =
	| ts.FunctionDeclaration
	| ts.FunctionExpression
	| ts.ArrowFunction
	| ts.MethodDeclaration;

function isFunctionLike(node: ts.Node): node is FunctionLike {
	return (
		ts.isFunctionDeclaration(node) ||
		ts.isFunctionExpression(node) ||
		ts.isArrowFunction(node) ||
		ts.isMethodDeclaration(node)
	);
}

/** Include parent component bindings when JSX sits inside a nested callback. */
function outermostEnclosingFunction(node: ts.Node): ts.Node | undefined {
	let owner: ts.Node | undefined;
	ts.findAncestor(node.parent, (ancestor) => {
		if (isFunctionLike(ancestor)) {
			owner = ancestor;
		}
		return false;
	});
	return owner;
}

function isWithinSpan(
	node: ts.Node,
	sourceFile: ts.SourceFile,
	start: number,
	end: number
): boolean {
	const nodeStart = node.getStart(sourceFile);
	const nodeEnd = node.getEnd();
	return nodeStart >= start && nodeEnd <= end;
}

/**
 * Identifiers that are member/attribute/property *names* (not value
 * references) never resolve to a free scope variable — exclude them so a
 * property access like `user.name` doesn't surface `name` as a prop.
 */
function isReferencePosition(node: ts.Identifier, parent: ts.Node): boolean {
	if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
		return false;
	}
	if (ts.isQualifiedName(parent) && parent.right === node) {
		return false;
	}
	if (ts.isJsxAttribute(parent) && parent.name === node) {
		return false;
	}
	if (ts.isPropertyAssignment(parent) && parent.name === node) {
		return false;
	}
	return true;
}

/**
 * Collect and classify the free variables of `jsxNode` using the type-checker
 * (symbol identity, never name matching — so shadowing resolves correctly).
 *
 * A free identifier is declared outside the extracted subtree and belongs to
 * the owning component, or is a callable helper in the same source module:
 * - declared inside the subtree → bound (e.g. a `.map` callback param), skipped.
 * - imported → recreated by codegen, skipped here.
 * - local callable helper → passed by reference as a typed prop.
 * - declared in the owner but outside the subtree → typed prop, including hook
 *   results whose original invocation remains in the owner.
 */
export function classifyFreeVariables(
	jsxNode: ts.Node,
	sourceFile: ts.SourceFile,
	checker: ts.TypeChecker
): FreeVariableReport {
	const owner = outermostEnclosingFunction(jsxNode);
	const subtreeStart = jsxNode.getStart(sourceFile);
	const subtreeEnd = jsxNode.getEnd();
	const ownerStart = owner?.getStart(sourceFile) ?? 0;
	const ownerEnd = owner?.getEnd() ?? 0;

	const propCandidates: PropCandidate[] = [];
	const unliftableHooks: UnliftableHook[] = [];
	const seen = new Set<ts.Symbol>();

	const visit = (node: ts.Node, parent: ts.Node): void => {
		if (ts.isCallExpression(node)) {
			const hook = invokedHookName(node, checker);
			if (hook) {
				unliftableHooks.push({
					name: node.expression.getText(sourceFile),
					derivedFrom: hook,
				});
			}
		}
		if (ts.isIdentifier(node) && isReferencePosition(node, parent)) {
			const symbol = ts.isShorthandPropertyAssignment(parent)
				? checker.getShorthandAssignmentValueSymbol(parent)
				: checker.getSymbolAtLocation(node);
			const declaration = symbol?.getDeclarations()?.[0];
			if (
				symbol &&
				declaration?.getSourceFile() === sourceFile &&
				!seen.has(symbol)
			) {
				const declInSubtree = isWithinSpan(
					declaration,
					sourceFile,
					subtreeStart,
					subtreeEnd
				);
				const declInOwner =
					owner !== undefined &&
					isWithinSpan(declaration, sourceFile, ownerStart, ownerEnd);
				const localHelper =
					(ts.isFunctionDeclaration(declaration) ||
						ts.isVariableDeclaration(declaration) ||
						ts.isBindingElement(declaration)) &&
					checker.getTypeOfSymbolAtLocation(symbol, node).getCallSignatures()
						.length > 0;
				if (!declInSubtree && (declInOwner || localHelper)) {
					seen.add(symbol);
					const type = checker.typeToString(
						checker.getTypeOfSymbolAtLocation(symbol, node),
						node,
						ts.TypeFormatFlags.NoTruncation +
							ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope
					);
					propCandidates.push({ name: node.text, type });
				}
			}
		}
		ts.forEachChild(node, (child) => {
			visit(child, node);
		});
	};
	ts.forEachChild(jsxNode, (child) => {
		visit(child, jsxNode);
	});

	return {
		propCandidates,
		unliftableHooks,
		blocked: unliftableHooks.length > 0,
	};
}

/** Resolve and classify a JSX subtree once for a single extraction. */
export function prepareExtractComponent(
	options: Pick<ExtractComponentOptions, "file" | "project" | "selector">,
	overlay?: ReadonlyMap<string, string | null>
) {
	const absolutePath = path.resolve(options.file);
	const context = resolveProjectContext({
		project: options.project,
		searchPath: path.dirname(absolutePath),
		targetFile: absolutePath,
	});
	if (!context) {
		throw new Error("Could not find tsconfig.json");
	}
	const { project } = context;
	const program = createProgram(
		project,
		[absolutePath],
		overlay && createOverlayCompilerHost(project.compilerOptions, overlay)
	);
	const sourceFile = program.getSourceFile(absolutePath);
	if (!sourceFile) {
		throw new Error(`Could not parse file: ${absolutePath}`);
	}
	const jsxNode = resolveJsxTsNode(sourceFile, options.selector);
	const checker = program.getTypeChecker();
	const classification = classifyFreeVariables(jsxNode, sourceFile, checker);
	return {
		absolutePath,
		project,
		sourceFile,
		jsxNode,
		checker,
		classification,
	};
}

export type PreparedExtractComponent = ReturnType<
	typeof prepareExtractComponent
>;

/** Resolve the target JSX node in the project's Program and classify its free variables. */
export function analyzeExtractComponentFreeVariables(
	options: ExtractComponentOptions
): FreeVariableReport {
	return prepareExtractComponent(options).classification;
}
