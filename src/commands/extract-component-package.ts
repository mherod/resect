import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { declarationReach } from "../core/package-boundary-references.ts";
import { isWithinPath } from "../core/path-utils.ts";
import { createProgram, createProjectLoader } from "../core/project.ts";
import { resolveProjectContext } from "../core/project-context.ts";
import {
	createOverlayCompilerHost,
	createOverlayResolutionHost,
} from "../core/resolution-overlay.ts";
import { calculateRelativeSpecifier } from "../core/resolver.ts";
import { getDeclarationModuleSpecifier } from "../core/scanner.ts";
import type { ProjectConfig } from "../types.ts";
import type {
	ComponentCodegenResult,
	ExtractComponentWrite,
} from "./extract-component-apply.ts";

function packageManifest(file: string): string | undefined {
	return ts.findConfigFile(
		path.dirname(file),
		(candidate) => ts.sys.fileExists(candidate),
		"package.json"
	);
}

export interface PackageExtraction {
	importSpecifier: string;
	project: ProjectConfig;
	sourceManifest?: string;
	barrel: string;
	overlay?: ReadonlyMap<string, string | null>;
}

function realComponentPath(
	file: string,
	overlay?: ReadonlyMap<string, string | null>
): string {
	return overlay?.has(file) ? file : realpathSync(file);
}

function createEmitSettingsLookup() {
	const loader = createProjectLoader();
	const known = new Map<string, boolean>();
	return (file: string): boolean => {
		const cached = known.get(file);
		if (cached !== undefined) {
			return cached;
		}
		let verbatim = true;
		try {
			const owner = resolveProjectContext(
				{ searchPath: path.dirname(file), targetFile: file },
				loader
			)?.project;
			if (owner?.files.includes(file)) {
				verbatim = owner.compilerOptions.verbatimModuleSyntax ?? false;
			}
		} catch {
			// An unknown emit configuration cannot prove the edge is erased.
		}
		known.set(file, verbatim);
		return verbatim;
	};
}

function isErasedDependency(
	statement: ts.Statement,
	verbatim: () => boolean
): boolean {
	return (
		declarationReach(statement, false) === "type-only" &&
		(declarationReach(statement, true) === "type-only" || !verbatim())
	);
}

function reachesRuntimeDependency(
	entrypoints: ts.SourceFile[],
	targets: ReadonlySet<string>,
	program: ts.Program,
	verbatimForFile: (file: string) => boolean,
	overlay?: ReadonlyMap<string, string | null>
): boolean {
	const checker = program.getTypeChecker();
	const pending = [...entrypoints];
	const visited = new Set<ts.SourceFile>();
	for (const file of pending) {
		if (visited.has(file)) {
			continue;
		}
		visited.add(file);
		if (targets.has(realComponentPath(file.fileName, overlay))) {
			return true;
		}
		for (const statement of file.statements) {
			if (isErasedDependency(statement, () => verbatimForFile(file.fileName))) {
				continue;
			}
			const specifier = getDeclarationModuleSpecifier(statement);
			if (!specifier) {
				continue;
			}
			const dependency = checker
				.getSymbolAtLocation(specifier)
				?.declarations?.find(ts.isSourceFile);
			if (dependency && !dependency.isDeclarationFile) {
				pending.push(dependency);
			}
		}
	}
	return false;
}

function checkComponentBarrel(
	context: PackageExtraction,
	componentName: string,
	source: string,
	runtimeImports: string[]
): void {
	const { project, overlay } = context;
	const program = createProgram(
		project,
		[context.barrel, ...runtimeImports],
		overlay && createOverlayCompilerHost(project.compilerOptions, overlay)
	);
	const barrel = program.getSourceFile(context.barrel);
	if (!barrel) {
		throw new Error(`Cannot inspect destination barrel ${context.barrel}.`);
	}
	const checker = program.getTypeChecker();
	const module = checker.getSymbolAtLocation(barrel);
	const exports = module ? checker.getExportsOfModule(module) : [];
	if (exports.some((symbol) => symbol.name === componentName)) {
		throw new Error(
			`Destination barrel ${context.importSpecifier} already exports ${componentName}.`
		);
	}
	const caller = realComponentPath(source, overlay);
	const verbatimForFile = createEmitSettingsLookup();
	if (
		reachesRuntimeDependency(
			[barrel],
			new Set([caller]),
			program,
			verbatimForFile,
			overlay
		)
	) {
		throw new Error(
			`Importing ${context.importSpecifier} from ${source} would introduce a dependency cycle: the barrel already depends on the caller.`
		);
	}
	const importedModules = runtimeImports.flatMap(
		(file) => program.getSourceFile(file) ?? []
	);
	if (
		reachesRuntimeDependency(
			importedModules,
			new Set([caller, realComponentPath(context.barrel, overlay)]),
			program,
			verbatimForFile,
			overlay
		)
	) {
		throw new Error(
			`Publishing ${componentName} would introduce a dependency cycle: a generated import depends on the caller or ${context.importSpecifier}.`
		);
	}
}

export function resolveComponentPackage(
	source: string,
	target: string,
	sourceProject: ProjectConfig,
	overlay?: ReadonlyMap<string, string | null>
): PackageExtraction | undefined {
	const host = overlay ? createOverlayResolutionHost(overlay) : ts.sys;
	const sourceManifest = packageManifest(source);
	const targetManifest = packageManifest(target);
	if (sourceManifest === targetManifest || !targetManifest) {
		return;
	}
	const directory = path.dirname(targetManifest);
	const manifest: {
		name?: string;
		exports?: string | Record<string, unknown>;
	} = JSON.parse(readFileSync(targetManifest, "utf8"));
	const project = resolveProjectContext({
		searchPath: path.dirname(target),
		targetFile: target,
	})?.project;
	if (
		!(project && isWithinPath(directory, project.tsconfigPath)) ||
		project.tsconfigPath === sourceProject.tsconfigPath
	) {
		throw new Error(
			"Component extraction requires a separate destination package tsconfig."
		);
	}
	const exports =
		typeof manifest.exports === "string"
			? { ".": manifest.exports }
			: manifest.exports;
	const candidates = Object.entries(exports ?? {})
		.flatMap(([key, value]) => {
			if (
				(key !== "." && !key.startsWith("./")) ||
				key.includes("*") ||
				typeof value !== "string" ||
				!value.startsWith("./")
			) {
				return [];
			}
			const barrel = path.resolve(directory, value);
			if (
				!(
					isWithinPath(directory, barrel) &&
					isWithinPath(path.dirname(barrel), target) &&
					/^index\.[cm]?tsx?$/.test(path.basename(barrel)) &&
					host.fileExists(barrel)
				)
			) {
				return [];
			}
			return [{ key, barrel }];
		})
		.sort((a, b) => b.barrel.length - a.barrel.length);
	const selected = candidates[0];
	if (
		!(manifest.name && selected) ||
		candidates[1]?.barrel.length === selected.barrel.length
	) {
		throw new Error(
			"Component extraction requires an unambiguous existing destination package export barrel."
		);
	}
	if (
		!(
			(sourceProject.files.includes(source) || overlay?.has(source)) &&
			project.files.includes(selected.barrel)
		) ||
		selected.barrel === target
	) {
		throw new Error(
			"Cross-package extraction requires the source file and a separate destination barrel to be included by their respective tsconfigs."
		);
	}
	const importSpecifier =
		selected.key === "."
			? manifest.name
			: `${manifest.name}/${selected.key.slice(2)}`;
	const resolved = ts.resolveModuleName(
		importSpecifier,
		source,
		sourceProject.compilerOptions,
		host
	).resolvedModule;
	if (
		!resolved ||
		realComponentPath(resolved.resolvedFileName, overlay) !==
			realComponentPath(selected.barrel, overlay)
	) {
		throw new Error(
			`The source project cannot resolve ${importSpecifier} to ${selected.barrel}.`
		);
	}
	return {
		importSpecifier,
		project,
		barrel: selected.barrel,
		sourceManifest: sourceManifest && realpathSync(sourceManifest),
		overlay,
	};
}

function ambientModuleNames(project: ProjectConfig): ReadonlySet<string> {
	return new Set(
		createProgram(project)
			.getTypeChecker()
			.getAmbientModules()
			.map((module) => module.name)
	);
}

function resolveGeneratedRuntimeImports(
	context: PackageExtraction,
	target: string,
	codegen: ComponentCodegenResult,
	source: string,
	sourceProject: ProjectConfig
): string[] {
	const generated = ts.createSourceFile(
		target,
		codegen.moduleText,
		ts.ScriptTarget.Latest,
		true
	);
	const runtimeImports: string[] = [];
	const { overlay } = context;
	const host = overlay ? createOverlayResolutionHost(overlay) : ts.sys;
	const verbatim =
		context.project.compilerOptions.verbatimModuleSyntax ?? false;
	let sourceAmbient: ReadonlySet<string> | undefined;
	let destinationAmbient: ReadonlySet<string> | undefined;
	for (const statement of generated.statements) {
		if (
			!(
				ts.isImportDeclaration(statement) &&
				ts.isStringLiteral(statement.moduleSpecifier)
			)
		) {
			continue;
		}
		const specifier = statement.moduleSpecifier.text;
		const resolved = ts.resolveModuleName(
			specifier,
			target,
			context.project.compilerOptions,
			host
		).resolvedModule;
		const original = specifier.startsWith(".")
			? undefined
			: ts.resolveModuleName(
					specifier,
					source,
					sourceProject.compilerOptions,
					host
				).resolvedModule;
		if (!resolved) {
			if (!(specifier.startsWith(".") || original)) {
				sourceAmbient ??= ambientModuleNames(sourceProject);
				destinationAmbient ??= ambientModuleNames(context.project);
				const name = `"${specifier}"`;
				if (sourceAmbient.has(name) && destinationAmbient.has(name)) {
					continue;
				}
			}
			throw new Error(
				`Destination project cannot resolve extracted dependency ${specifier}.`
			);
		}
		const file = realComponentPath(resolved.resolvedFileName, overlay);
		const owner = packageManifest(file);
		if (
			file === realComponentPath(context.barrel, overlay) ||
			(context.sourceManifest &&
				owner &&
				realpathSync(owner) === context.sourceManifest)
		) {
			throw new Error(
				`Extracted dependency ${specifier} would introduce a dependency back into the source package or destination barrel.`
			);
		}
		if (
			!specifier.startsWith(".") &&
			(!original ||
				realComponentPath(original.resolvedFileName, overlay) !== file)
		) {
			throw new Error(
				`Extracted dependency ${specifier} resolves differently in the destination project.`
			);
		}
		if (declarationReach(statement, verbatim) !== "type-only") {
			runtimeImports.push(resolved.resolvedFileName);
		}
	}
	return runtimeImports;
}

export function planComponentPackageExport(
	context: PackageExtraction,
	target: string,
	codegen: ComponentCodegenResult,
	source: string,
	sourceProject: ProjectConfig
): { write: ExtractComponentWrite; original: string } {
	const original =
		context.overlay?.get(context.barrel) ??
		readFileSync(context.barrel, "utf8");
	const runtimeImports = resolveGeneratedRuntimeImports(
		context,
		target,
		codegen,
		source,
		sourceProject
	);
	checkComponentBarrel(context, codegen.componentName, source, runtimeImports);
	const specifier = calculateRelativeSpecifier(context.barrel, target);
	const separator = original.length > 0 && !original.endsWith("\n") ? "\n" : "";
	return {
		original,
		write: {
			file: context.barrel,
			kind: "modify",
			content: `${original}${separator}export { ${codegen.componentName} } from ${JSON.stringify(specifier)};\n`,
		},
	};
}
