import path from "node:path";
import ts from "typescript";
import type { DeclarationMoveSelection } from "../core/declaration-move-analysis.ts";
import { populateDeclarationDestination } from "../core/declaration-move-destination.ts";
import {
	analyzeDeclarationGroup,
	type DeclarationDependencyGroup,
	mergeDeclarationImports,
} from "../core/declaration-move-group.ts";
import {
	type DeclarationMoveEnvironment,
	declarationConsumerChanges,
	declarationSpecifier,
	prepareDeclarationDependencies,
	prepareDeclarationModuleReferences,
} from "../core/declaration-move-imports.ts";
import {
	proveDeclarationConsumerPaths,
	proveDeclarationPaths,
} from "../core/declaration-move-paths.ts";
import {
	buildModuleMutationInventory,
	type ModuleMutationRefusal,
	type ModuleMutationResolution,
	type ModuleMutationUsage,
	outsideModuleInputs,
	scanModuleMutationEdges,
} from "../core/module-mutation-inventory.ts";
import {
	introducedModuleCycle,
	validateRuntimeClosure,
} from "../core/module-runtime-closure.ts";
import { createOverlayResolutionHost } from "../core/resolution-overlay.ts";
import { createResolutionContext, normalizePath } from "../core/resolver.ts";
import {
	createFileScopeLanguageService,
	createSourceFileFromText,
} from "../core/source-file.ts";
import { applyTextChanges, hashPlannedContent } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import {
	composeModuleMutationPlan,
	type ModuleMutationPlan,
	refuseModuleMutation,
} from "./module-mutation-plan.ts";
import type { MoveDeclarationResult } from "./move-declaration.ts";

export type MoveDeclarationPlan = ModuleMutationPlan<MoveDeclarationResult>;

export function refusedDeclarationMove(
	source: string,
	target: string,
	position: number,
	errors: ModuleMutationRefusal[],
	dependencyGroup?: DeclarationDependencyGroup
): MoveDeclarationPlan {
	return refuseModuleMutation(
		{
			success: false,
			movedDeclaration: { source, target, position },
			createdDestination: false,
			...(dependencyGroup ? { dependencyGroup } : {}),
		},
		errors
	);
}

function selectConsumers(environment: DeclarationMoveEnvironment): {
	files: Map<string, ModuleMutationUsage[]>;
	errors: ModuleMutationRefusal[];
} {
	const { source, selection, inventory } = environment;
	const files = new Map<string, ModuleMutationUsage[]>();
	const errors = outsideModuleInputs(inventory);
	if (!selection.exported) {
		return { files, errors };
	}
	const publicRoots =
		inventory.sources
			.get(source)
			?.exports.filter((entry) => entry.name === selection.name) ?? [];
	if (
		publicRoots.length !== 1 ||
		publicRoots[0]?.kind !== "declaration" ||
		publicRoots[0].start !== selection.namePosition
	) {
		errors.push({
			file: source,
			code: "AmbiguousTarget",
			message: `The selected public name "${selection.name}" does not identify exactly one declaration.`,
		});
		return { files, errors };
	}
	for (const usage of inventory.consumers.get(source) ?? []) {
		if (
			usage.type === "require-resolve" ||
			usage.type === "import-side-effect"
		) {
			continue;
		}
		if (
			usage.nested ||
			!["import", "import-named", "export-from"].includes(usage.type) ||
			usage.file === source
		) {
			errors.push({
				file: usage.file,
				code: "IncompleteCoverage",
				message: `Line ${usage.line}: affected ${usage.type} cannot prove the moved declaration's complete identity.`,
			});
			continue;
		}
		if (usage.bindings.some((binding) => binding.imported === selection.name)) {
			const entries = files.get(usage.file) ?? [];
			entries.push(usage);
			files.set(usage.file, entries);
		}
	}
	return { files, errors };
}

function sourceImportBack(
	content: string,
	environment: DeclarationMoveEnvironment
): string {
	const { source, target, selection, project } = environment;
	const newline =
		content.match(/\r?\n/u)?.[0] ?? selection.text.match(/\r?\n/u)?.[0] ?? "\n";
	let updated = content;
	if (selection.sourceReferences) {
		const runtimeEsm =
			project.compilerOptions.module === ts.ModuleKind.Node16 ||
			project.compilerOptions.module === ts.ModuleKind.NodeNext;
		const style = runtimeEsm ? "./source.js" : "./source";
		const specifier = declarationSpecifier(
			environment,
			source,
			style,
			source,
			target
		);
		const statement = `import${selection.typeOnly ? " type" : ""} { ${selection.name} } from ${JSON.stringify(specifier)};`;
		updated += (updated.endsWith("\n") ? "" : newline) + statement + newline;
	}
	if (!ts.isExternalModule(createSourceFileFromText(source, updated))) {
		updated += `${updated.endsWith("\n") ? "" : newline}export {};${newline}`;
	}
	return updated;
}

async function prepareMove(
	source: string,
	target: string,
	position: number,
	project: ProjectConfig,
	additionalPositions?: readonly number[]
): Promise<MoveDeclarationPlan> {
	const refuseBeforeSelection = (errors: ModuleMutationRefusal[]) =>
		refusedDeclarationMove(source, target, position, errors);
	const paths = await proveDeclarationPaths(project, source, target);
	if (!paths.proof) {
		return refuseBeforeSelection(
			paths.error
				? [paths.error]
				: [
						{
							file: target,
							code: "InvalidScope",
							message: "The destination has no complete path proof.",
						},
					]
		);
	}
	const created = new Set(paths.proof.targetExists ? [] : [target]);
	const inventory = await buildModuleMutationInventory(
		project,
		"declaration movement",
		created
	);
	if (inventory.errors.length > 0) {
		return refuseBeforeSelection(inventory.errors);
	}
	const content = await getRuntime().fs.readFile(source);
	if (hashPlannedContent(content) !== inventory.sources.get(source)?.hash) {
		return refuseBeforeSelection([
			{
				file: source,
				code: "StaleSource",
				message: "Selected source changed during declaration planning.",
			},
		]);
	}
	const analysis = analyzeDeclarationGroup(
		source,
		content,
		position,
		project.compilerOptions,
		additionalPositions
	);
	const dependencyGroup = analysis.group;
	const refuse = (errors: ModuleMutationRefusal[]) =>
		refusedDeclarationMove(source, target, position, errors, dependencyGroup);
	if (!analysis.selections?.length) {
		return refuse([
			{
				file: source,
				...(analysis.error ?? {
					code: "UnsupportedTarget",
					message: "No supported declaration was selected.",
				}),
			},
		]);
	}
	const selections = analysis.selections;
	const selection = selections.find(
		(entry) => position >= entry.declarationStart && position < entry.end
	);
	if (!selection) {
		return refuse([
			{
				file: source,
				code: "InvalidPosition",
				message: "The primary declaration is absent from the explicit group.",
			},
		]);
	}
	const environment: DeclarationMoveEnvironment = {
		source,
		target,
		selection: {
			...selection,
			imports: mergeDeclarationImports(selections),
			typeOnly: selections.every((entry) => entry.typeOnly),
		},
		selections,
		project,
		inventory,
		resolution: createResolutionContext(
			project,
			createOverlayResolutionHost(
				new Map([...created].map((file) => [file, ""]))
			)
		),
	};
	const consumers: ReturnType<typeof selectConsumers> = {
		files: new Map(),
		errors: [],
	};
	for (const member of selections) {
		const selected = selectConsumers({ ...environment, selection: member });
		consumers.errors.push(...selected.errors);
		for (const [file, usages] of selected.files) {
			const entries = consumers.files.get(file) ?? [];
			for (const usage of usages) {
				if (!entries.some((entry) => entry.start === usage.start)) {
					entries.push(usage);
				}
			}
			consumers.files.set(file, entries);
		}
	}
	if (consumers.errors.length > 0) {
		return refuse(consumers.errors);
	}
	const unsafeConsumer = await proveDeclarationConsumerPaths(
		project,
		consumers.files.keys(),
		paths.proof.filesystem
	);
	if (unsafeConsumer) {
		return refuse([unsafeConsumer]);
	}
	if (selections.some((entry) => !entry.typeOnly)) {
		const runtime = validateRuntimeClosure(
			inventory,
			paths.proof.targetExists ? [source, target] : [source]
		);
		if (runtime) {
			return refuse([runtime]);
		}
	}
	const dependencies = prepareDeclarationDependencies(content, environment);
	if (dependencies.error) {
		return refuse([{ file: source, ...dependencies.error }]);
	}
	const rewritten: DeclarationMoveSelection[] = [];
	for (const member of selections) {
		const references = prepareDeclarationModuleReferences({
			...environment,
			selection: member,
		});
		if (references.error) {
			return refuse([{ file: source, ...references.error }]);
		}
		rewritten.push({ ...member, text: references.text });
	}
	environment.selections = rewritten;
	const proposed = new Map<string, ModuleMutationUsage[]>();
	const plannedResolutions: ModuleMutationResolution[] = [];
	const plan = await composeModuleMutationPlan<MoveDeclarationResult>(
		project,
		inventory,
		{
			success: true,
			movedDeclaration: {
				source,
				target,
				position,
				name: selection.name,
				kind: selection.kind,
			},
			createdDestination: !paths.proof.targetExists,
			...(dependencyGroup ? { dependencyGroup } : {}),
			edits: [],
			updatedReferences: [],
			errors: [],
		},
		new Set([source, target, ...consumers.files.keys()]),
		{ oldName: source, newName: target, operation: "declaration movement" },
		(file, original) => {
			const consumer = declarationConsumerChanges(
				original,
				file,
				consumers.files.get(file) ?? [],
				environment
			);
			if (consumer.error) {
				return consumer;
			}
			let updated = applyTextChanges(original, consumer.changes);
			if (file === source) {
				updated = applyTextChanges(original, [
					...dependencies.changes,
					...selections.map((member) => ({
						start: member.start,
						end: member.end,
						newText: "",
					})),
				]);
				for (const member of selections) {
					updated = sourceImportBack(updated, {
						...environment,
						selection: member,
					});
				}
			} else if (file === target) {
				const destination = populateDeclarationDestination(
					original,
					updated,
					dependencies.dependencies,
					environment
				);
				if (destination.error) {
					return { changes: [], error: destination.error };
				}
				updated = destination.content;
			}
			const scope = createFileScopeLanguageService(
				file,
				updated,
				project.compilerOptions
			);
			try {
				const program = scope.service.getProgram();
				const parsed = program?.getSourceFile(file);
				if (
					!(program && parsed) ||
					program.getSyntacticDiagnostics(parsed).length > 0
				) {
					return {
						changes: [],
						error: {
							code: "InvalidSource" as const,
							message:
								"The proposed declaration move does not preserve valid source syntax.",
						},
					};
				}
				const edges = scanModuleMutationEdges(
					parsed,
					project,
					environment.resolution
				);
				if (edges.error) {
					return { changes: [], error: edges.error };
				}
				proposed.set(file, edges.usages);
				plannedResolutions.push(...edges.resolutions);
			} finally {
				scope.service.dispose();
			}
			return {
				changes:
					updated === original
						? []
						: [{ start: 0, end: original.length, newText: updated }],
				references: consumer.references,
			};
		},
		{
			createdFiles: created,
			scope: {
				filesystem: paths.proof.filesystem,
				createdSources: [...created],
				plannedResolutions,
			},
		}
	);
	if (!plan.result.success) {
		return plan;
	}
	const cycle = introducedModuleCycle(inventory, proposed);
	return cycle ? refuseModuleMutation(plan.result, [cycle]) : plan;
}

export async function planMoveDeclaration(
	filePath: string,
	targetPath: string,
	position: number,
	project: ProjectConfig,
	additionalPositions?: readonly number[]
): Promise<MoveDeclarationPlan> {
	const source = normalizePath(path.resolve(filePath));
	const target = normalizePath(path.resolve(targetPath));
	try {
		return await prepareMove(
			source,
			target,
			position,
			project,
			additionalPositions
		);
	} catch (error) {
		return refusedDeclarationMove(source, target, position, [
			{
				file: source,
				code: "IncompleteCoverage",
				message: error instanceof Error ? error.message : String(error),
			},
		]);
	}
}
