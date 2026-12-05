import path from "node:path";
import ts from "typescript";
import { isWithinPath } from "../core/path-utils.ts";
import { createProgram, createProjectLoader } from "../core/project.ts";
import { resolveProjectContext } from "../core/project-context.ts";
import { includesProposedSource } from "../core/project-source-membership.ts";
import {
	createOverlayCompilerHost,
	createOverlayResolutionHost,
} from "../core/resolution-overlay.ts";
import { normalizePath } from "../core/resolver.ts";
import { scanModuleSpecifiers } from "../core/scanner.ts";
import { createSourceFileFromText } from "../core/source-file.ts";
import { isTestFile } from "../core/test-files.ts";
import { applyTextChanges, type TextChange } from "../core/text-changes.ts";
import {
	discoverProject,
	findOwningConfig,
} from "../core/tsconfig-discovery.ts";
import type { PlannedFileWrite } from "../types/commands.ts";
import type { ProjectConfig } from "../types.ts";

export interface RefactorSubstitutionOptions {
	file: string;
	fromModule: string;
	fromName: string;
	toModule: string;
	toName: string;
	/** Select an existing local binding when the imported name has several aliases. */
	localName?: string;
	/** Bind the replacement call's return value to the given destructured property. */
	returnProperty?: string;
}

export interface RefactorSubstitutionEvidence {
	before: number;
	after: number;
	references: { file: string; line: number; column: number }[];
	affectedTestsAndStories: string[];
	coverageLimits?: { file: string; reason: string }[];
}

export interface RefactorSubstitutionPlan {
	original: string;
	writes: PlannedFileWrite[];
	evidence: RefactorSubstitutionEvidence;
}

interface NamedBinding {
	statement: ts.ImportDeclaration;
	clause: ts.ImportClause;
	bindings: ts.NamedImports;
	specifier: ts.ImportSpecifier;
}

const IDENTIFIER = /^[$_\p{ID_Start}](?:[$_\p{ID_Continue}]|\u200C|\u200D)*$/u;
const NEWLINE = /\r?\n/u;
const COMMENT = /\/\/|\/\*/u;
const TYPECHECK_SUPPRESSION = /@ts-(?:expect-error|ignore|nocheck)\b/u;
const STORY = /\.stories\.[cm]?[jt]sx?$/u;
const CHECK_INPUT = /\.[cm]?[jt]sx?$/u;
const AMBIGUOUS_EXPORT = 2308;
const REVIEW_EXTENSIONS = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
];
const REVIEW_EXCLUSIONS = [
	"node_modules",
	".git",
	".resect",
	".next",
	".turbo",
	"dist",
	"build",
	"coverage",
];
const REVIEW_GLOBS = [
	"**/*.test.*",
	"**/*.spec.*",
	"**/*.stories.*",
	"**/__tests__/**/*",
];

function validateSubstitution(options: RefactorSubstitutionOptions): void {
	const {
		file,
		fromModule,
		fromName,
		toModule,
		toName,
		localName,
		returnProperty,
	} = options;
	if (!(CHECK_INPUT.test(file) && fromModule.trim() && toModule.trim())) {
		throw new Error(
			"A substitution needs a TS/JS file and two nonempty module specifiers."
		);
	}
	if (
		![
			fromName,
			toName,
			localName ?? fromName,
			returnProperty ?? fromName,
		].every((name) => IDENTIFIER.test(name))
	) {
		throw new Error(
			"A substitution needs named source and destination exports and valid identifiers for an optional local binding or return property."
		);
	}
	if (fromModule === toModule && fromName === toName) {
		throw new Error(
			"The substitution would leave the selected import unchanged."
		);
	}
}

function findBinding(
	source: ts.SourceFile,
	options: RefactorSubstitutionOptions
): NamedBinding {
	const matches: NamedBinding[] = [];
	for (const statement of source.statements) {
		if (
			!(
				ts.isImportDeclaration(statement) &&
				ts.isStringLiteral(statement.moduleSpecifier) &&
				statement.moduleSpecifier.text === options.fromModule
			)
		) {
			continue;
		}
		const clause = statement.importClause;
		const bindings = clause?.namedBindings;
		if (!(clause && bindings && ts.isNamedImports(bindings))) {
			continue;
		}
		for (const specifier of bindings.elements) {
			const imported = specifier.propertyName ?? specifier.name;
			const localMatches =
				options.localName === undefined ||
				options.localName === specifier.name.text;
			if (imported.text === options.fromName && localMatches) {
				matches.push({ statement, clause, bindings, specifier });
			}
		}
	}
	const selected = matches[0];
	if (matches.length !== 1 || !selected) {
		throw new Error(
			"Select exactly one static named import. Namespace, side-effect, and dynamic imports cannot establish a binding substitution."
		);
	}
	if (selected.statement.attributes) {
		throw new Error(
			"A substitution cannot preserve the meaning of this import's attributes."
		);
	}
	return selected;
}

function createProbeProgram(
	project: ProjectConfig,
	file: string,
	contents: string,
	overlay: ReadonlyMap<string, string | null>
): ts.Program {
	const virtual = new Map(overlay);
	virtual.set(file, contents);
	const compilerOptions = {
		...project.compilerOptions,
		noCheck: false,
		checkJs: true,
		strictFunctionTypes: true,
		strictNullChecks: true,
	};
	return createProgram(
		{ ...project, compilerOptions },
		[file, ...project.files.filter((name) => /\.d\.[cm]?ts$/u.test(name))],
		createOverlayCompilerHost(compilerOptions, virtual)
	);
}

function resolvedBinding(
	program: ts.Program,
	binding: NamedBinding
): ts.Symbol {
	const checker = program.getTypeChecker();
	const symbol = checker.getSymbolAtLocation(binding.specifier.name);
	const module = checker.getSymbolAtLocation(binding.statement.moduleSpecifier);
	const importedName = (
		binding.specifier.propertyName ?? binding.specifier.name
	).text;
	if (
		!(
			symbol &&
			module &&
			checker
				.getExportsOfModule(module)
				.some((entry) => entry.name === importedName)
		)
	) {
		throw new Error(
			`Cannot prove the import ${importedName} exists in ${binding.statement.moduleSpecifier.getText()}.`
		);
	}
	for (const declaration of module.declarations ?? []) {
		const file = declaration.getSourceFile();
		if (
			program
				.getSemanticDiagnostics(file)
				.some(({ code }) => code === AMBIGUOUS_EXPORT)
		) {
			throw new Error(
				`Cannot prove ${importedName} through ambiguous wildcard exports in ${file.fileName}.`
			);
		}
	}
	const resolved = checker.getAliasedSymbol(symbol);
	if (!resolved.declarations?.length) {
		throw new Error(`Cannot prove the declaration bound by ${importedName}.`);
	}
	return resolved;
}

function hasFlag(flags: number, mask: number): boolean {
	// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript stores enum flags in bitmasks.
	return (flags & mask) !== 0;
}

function assignable(
	checker: ts.TypeChecker,
	before: ts.Type,
	after: ts.Type
): boolean {
	return (
		![before, after].some(
			({ flags }) =>
				flags === ts.TypeFlags.Any || flags === ts.TypeFlags.Unknown
		) && checker.isTypeAssignableTo(after, before)
	);
}

function verifyImportContract(
	program: ts.Program,
	before: NamedBinding,
	after: NamedBinding
): void {
	const checker = program.getTypeChecker();
	const original = resolvedBinding(program, before);
	const replacement = resolvedBinding(program, after);
	const typeOnly = before.clause.isTypeOnly || before.specifier.isTypeOnly;
	if (hasFlag(original.flags, ts.SymbolFlags.Value)) {
		if (
			!(
				hasFlag(replacement.flags, ts.SymbolFlags.Value) &&
				assignable(
					checker,
					checker.getTypeOfSymbolAtLocation(original, before.specifier),
					checker.getTypeOfSymbolAtLocation(replacement, after.specifier)
				)
			)
		) {
			throw new Error(
				"The replacement does not preserve the selected import's value or call contract."
			);
		}
	} else if (!typeOnly) {
		throw new Error(
			"Select a type-only import to substitute an export with no runtime value."
		);
	}
	if (
		hasFlag(original.flags, ts.SymbolFlags.Type) &&
		!(
			hasFlag(replacement.flags, ts.SymbolFlags.Type) &&
			assignable(
				checker,
				checker.getDeclaredTypeOfSymbol(original),
				checker.getDeclaredTypeOfSymbol(replacement)
			)
		)
	) {
		throw new Error(
			"The replacement does not preserve the selected import's type contract."
		);
	}
}

function bindingUses(
	program: ts.Program,
	source: ts.SourceFile,
	binding: NamedBinding
): ts.Identifier[] {
	const checker = program.getTypeChecker();
	const alias = checker.getSymbolAtLocation(binding.specifier.name);
	const uses: ts.Identifier[] = [];
	function visit(node: ts.Node): void {
		if (
			ts.isIdentifier(node) &&
			node.text === binding.specifier.name.text &&
			node !== binding.specifier.name
		) {
			let symbol = checker.getSymbolAtLocation(node);
			if (ts.isShorthandPropertyAssignment(node.parent)) {
				symbol = checker.getShorthandAssignmentValueSymbol(node.parent);
			} else if (ts.isExportSpecifier(node.parent)) {
				symbol = checker.getExportSpecifierLocalTargetSymbol(node.parent);
			}
			if (symbol === alias) {
				uses.push(node);
			}
		}
		ts.forEachChild(node, visit);
	}
	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement)) {
			visit(statement);
		}
	}
	return uses;
}

function bindingReferences(
	source: ts.SourceFile,
	uses: readonly ts.Identifier[]
): RefactorSubstitutionEvidence["references"] {
	return uses.map((node) => {
		const { line, character } = source.getLineAndCharacterOfPosition(
			node.getStart(source)
		);
		return { file: source.fileName, line: line + 1, column: character + 1 };
	});
}

function propertyBindingEdits(
	source: ts.SourceFile,
	use: ts.Identifier,
	property: string,
	probe: string
): { binding: TextChange; call: TextChange } {
	const call = use.parent;
	if (
		!(
			ts.isCallExpression(call) &&
			call.expression === use &&
			!call.questionDotToken &&
			ts.isVariableDeclaration(call.parent) &&
			call.parent.initializer === call
		)
	) {
		throw new Error(
			"Return property mapping requires direct calls in single-property variable destructuring."
		);
	}
	const { name, type, parent } = call.parent;
	const [element] = ts.isObjectBindingPattern(name) ? name.elements : [];
	const key = element?.propertyName ?? element?.name;
	if (
		!(
			ts.isVariableDeclarationList(parent) &&
			!hasFlag(parent.flags, ts.NodeFlags.Using) &&
			ts.isObjectBindingPattern(name) &&
			name.elements.length === 1 &&
			element &&
			!element.initializer &&
			!element.dotDotDotToken &&
			!type &&
			ts.isIdentifier(element.name) &&
			key &&
			ts.isIdentifier(key) &&
			key.text === property &&
			!COMMENT.test(name.getText(source))
		)
	) {
		throw new Error(
			`Return property mapping requires plain destructuring of only ${property}.`
		);
	}
	const callText = call.getText(source);
	const destinationCall = probe + callText.slice(use.getWidth(source));
	return {
		binding: {
			start: name.getStart(source),
			end: name.getEnd(),
			newText: element.name.getText(source),
		},
		call: {
			start: call.getStart(source),
			end: call.getEnd(),
			newText: `(${destinationCall}, ${callText})`,
		},
	};
}

function verifyProjectedCall(
	checker: ts.TypeChecker,
	diagnostics: readonly ts.Diagnostic[],
	call: ts.CallExpression,
	property: string,
	probe: string
): void {
	const projection = call.parent;
	if (
		!(
			ts.isBinaryExpression(projection) &&
			projection.operatorToken.kind === ts.SyntaxKind.CommaToken &&
			projection.right === call &&
			ts.isCallExpression(projection.left) &&
			ts.isIdentifier(projection.left.expression) &&
			projection.left.expression.text === probe
		)
	) {
		throw new Error("Cannot prove the projected call in its original scope.");
	}
	const start = projection.getStart(projection.getSourceFile());
	const end = projection.getEnd();
	if (
		diagnostics.some(
			(error) =>
				error.start !== undefined &&
				error.start < end &&
				error.start + (error.length ?? 1) > start
		)
	) {
		throw new Error(
			"The replacement does not accept the selected call's inputs."
		);
	}
	const selected = checker.getPropertyOfType(
		checker.getTypeAtLocation(call),
		property
	);
	if (
		!(
			selected &&
			assignable(
				checker,
				checker.getTypeOfSymbolAtLocation(selected, call),
				checker.getTypeAtLocation(projection.left)
			)
		)
	) {
		throw new Error(
			`The replacement return value is incompatible with the selected property ${property}.`
		);
	}
}

function projectedReturnEdits(
	options: RefactorSubstitutionOptions & { returnProperty: string },
	project: ProjectConfig,
	overlay: ReadonlyMap<string, string | null>,
	context: {
		program: ts.Program;
		source: ts.SourceFile;
		before: NamedBinding;
		after: NamedBinding;
		uses: readonly ts.Identifier[];
	}
): TextChange[] {
	const { program, source, before, after, uses } = context;
	if (
		uses.length === 0 ||
		before.clause.isTypeOnly ||
		before.specifier.isTypeOnly ||
		TYPECHECK_SUPPRESSION.test(source.text) ||
		!hasFlag(resolvedBinding(program, before).flags, ts.SymbolFlags.Value) ||
		!hasFlag(resolvedBinding(program, after).flags, ts.SymbolFlags.Value)
	) {
		throw new Error(
			"Return property mapping requires checked runtime call bindings."
		);
	}
	const probe = after.specifier.name.text;
	const edits = uses.map((use) =>
		propertyBindingEdits(source, use, options.returnProperty, probe)
	);
	// Check both calls in their original scope. Apply only the binding edits.
	const proof = createProbeProgram(
		project,
		source.fileName,
		applyTextChanges(
			source.text,
			edits.map(({ call }) => call)
		),
		overlay
	);
	const checked = proof.getSourceFile(source.fileName);
	if (!checked) {
		throw new Error("Cannot typecheck the projected substitution.");
	}
	const checkedUses = bindingUses(
		proof,
		checked,
		findBinding(checked, options)
	);
	if (checkedUses.length !== uses.length) {
		throw new Error("Cannot identify every projected substitution call.");
	}
	const diagnostics = proof.getSemanticDiagnostics(checked);
	for (const use of checkedUses) {
		if (!ts.isCallExpression(use.parent) || use.parent.expression !== use) {
			throw new Error("Cannot prove the projected call in its original scope.");
		}
		verifyProjectedCall(
			proof.getTypeChecker(),
			diagnostics,
			use.parent,
			options.returnProperty,
			probe
		);
	}
	return edits.map(({ binding }) => binding);
}

function replacementEdits(
	source: ts.SourceFile,
	binding: NamedBinding,
	options: RefactorSubstitutionOptions
): TextChange[] {
	const { statement, clause, bindings, specifier } = binding;
	const local = specifier.name.text;
	const name =
		local === options.toName ? local : `${options.toName} as ${local}`;
	if (
		options.fromModule === options.toModule ||
		(!clause.name && bindings.elements.length === 1)
	) {
		const imported = specifier.propertyName ?? specifier.name;
		const change: TextChange = {
			start: imported.getStart(source),
			end: imported.getEnd(),
			newText: specifier.propertyName ? options.toName : name,
		};
		if (options.fromModule === options.toModule) {
			return [change];
		}
		return [
			change,
			{
				start: statement.moduleSpecifier.getStart(source),
				end: statement.moduleSpecifier.getEnd(),
				newText: JSON.stringify(options.toModule),
			},
		];
	}
	if (COMMENT.test(clause.getText(source))) {
		throw new Error(
			"Move the selected binding to its own import before splitting a commented import clause."
		);
	}
	const retained = bindings.elements
		.filter((element) => element !== specifier)
		.map((element) => element.getText(source));
	const retainedClause = [
		clause.name?.text,
		retained.length > 0 ? `{ ${retained.join(", ")} }` : undefined,
	]
		.filter((part) => part !== undefined)
		.join(", ");
	const originalPrefix = clause.isTypeOnly ? "import type" : "import";
	const replacementPrefix =
		clause.isTypeOnly || specifier.isTypeOnly ? "import type" : "import";
	const newline = source.text.match(NEWLINE)?.[0] ?? "\n";
	return [
		{
			start: statement.getStart(source),
			end: statement.getEnd(),
			newText: `${originalPrefix} ${retainedClause} from ${statement.moduleSpecifier.getText(source)};${newline}${replacementPrefix} { ${name} } from ${JSON.stringify(options.toModule)};`,
		},
	];
}

function testOrStory(file: string): boolean {
	return (
		CHECK_INPUT.test(file) &&
		(isTestFile(file) ||
			STORY.test(file) ||
			file.split("/").includes("__tests__"))
	);
}

function createReviewProjectLookup(
	root: string,
	overlay: ReadonlyMap<string, string | null>
) {
	const discovery = discoverProject(root);
	const loader = createProjectLoader();
	return (file: string): { project: ProjectConfig } | { reason: string } => {
		try {
			const owner = findOwningConfig(file, discovery);
			if (owner) {
				return { project: loader.load(owner.path) };
			}
			const context = resolveProjectContext(
				{ searchPath: path.dirname(file), targetFile: file },
				loader
			);
			if (
				context &&
				overlay.has(file) &&
				includesProposedSource(context.project.tsconfigPath, file)
			) {
				return { project: context.project };
			}
			return {
				reason: "No TypeScript config in the review scope owns this file.",
			};
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			return {
				reason: `Could not load the test or story's TypeScript project: ${detail}`,
			};
		}
	};
}

function affectedTestsAndStories(
	project: ProjectConfig,
	overlay: ReadonlyMap<string, string | null>,
	source: string,
	fromModule: string,
	rewritten: string,
	root: string | undefined
): Pick<
	RefactorSubstitutionEvidence,
	"affectedTestsAndStories" | "coverageLimits"
> {
	const virtual = new Map(overlay);
	virtual.set(source, rewritten);
	const host = createOverlayResolutionHost(virtual);
	const resolve = (specifier: string, file: string, config: ProjectConfig) =>
		ts.resolveModuleName(specifier, file, config.compilerOptions, host)
			.resolvedModule?.resolvedFileName;
	const target = resolve(fromModule, source, project);
	const reviewFiles = root
		? ts.sys.readDirectory(
				root,
				REVIEW_EXTENSIONS,
				REVIEW_EXCLUSIONS.map((name) => `**/${name}/**`),
				REVIEW_GLOBS
			)
		: project.files;
	const lookup = root ? createReviewProjectLookup(root, overlay) : undefined;
	const files = new Set([...reviewFiles, ...overlay.keys()].map(normalizePath));
	const affected: string[] = [];
	const coverageLimits: NonNullable<
		RefactorSubstitutionEvidence["coverageLimits"]
	> = [];
	for (const file of [...files].sort()) {
		if (!testOrStory(file) || (root && !isWithinPath(root, file))) {
			continue;
		}
		const text = host.readFile(file);
		if (text === undefined) {
			continue;
		}
		const specifiers = scanModuleSpecifiers(
			createSourceFileFromText(file, text)
		);
		if (!specifiers.length) {
			continue;
		}
		const owner = lookup?.(file) ?? { project };
		if ("reason" in owner) {
			coverageLimits.push({ file, reason: owner.reason });
			continue;
		}
		if (
			specifiers.some((specifier) => {
				const resolved = resolve(specifier, file, owner.project);
				return target
					? target === resolved
					: resolved === undefined &&
							!fromModule.startsWith(".") &&
							specifier === fromModule;
			})
		) {
			affected.push(file);
		}
	}
	return {
		affectedTestsAndStories: affected,
		...(coverageLimits.length > 0 ? { coverageLimits } : {}),
	};
}

/** Prove a caller-supplied substitution and preview its source edit without writing. */
export function planRefactorSubstitution(
	options: RefactorSubstitutionOptions,
	project: ProjectConfig,
	overlay: ReadonlyMap<string, string | null> = new Map(),
	root?: string
): RefactorSubstitutionPlan {
	validateSubstitution(options);
	const file = normalizePath(options.file);
	const contents = createOverlayResolutionHost(overlay).readFile(file);
	if (contents === undefined) {
		throw new Error(`Cannot read substitution source ${file}.`);
	}
	let probe = "__resectSubstitution";
	while (contents.includes(probe)) {
		probe += "_";
	}
	const synthetic = `${contents}\nimport { ${options.toName} as ${probe} } from ${JSON.stringify(options.toModule)};\n`;
	const program = createProbeProgram(project, file, synthetic, overlay);
	const source = program.getSourceFile(file);
	if (!source) {
		throw new Error(`Cannot typecheck substitution source ${file}.`);
	}
	const before = findBinding(source, options);
	const after = findBinding(source, {
		...options,
		fromModule: options.toModule,
		fromName: options.toName,
		localName: probe,
	});
	const uses = bindingUses(program, source, before);
	const edits = replacementEdits(source, before, options);
	if (options.returnProperty === undefined) {
		verifyImportContract(program, before, after);
	} else {
		edits.push(
			...projectedReturnEdits(
				{ ...options, returnProperty: options.returnProperty },
				project,
				overlay,
				{ program, source, before, after, uses }
			)
		);
	}
	const content = applyTextChanges(contents, edits);
	return {
		original: contents,
		writes: [{ file, kind: "modify", content }],
		evidence: {
			before: 1,
			after: 0,
			references: bindingReferences(source, uses),
			...affectedTestsAndStories(
				project,
				overlay,
				file,
				options.fromModule,
				content,
				root
			),
		},
	};
}
