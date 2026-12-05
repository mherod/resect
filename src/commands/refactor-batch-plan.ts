import path from "node:path";
import { mapConcurrent } from "../core/concurrency.ts";
import {
	type ModuleMutationScope,
	validateModuleMutationInputs,
} from "../core/module-mutation-inventory.ts";
import { isWithinPath } from "../core/path-utils.ts";
import { resolveProjectContext } from "../core/project-context.ts";
import type { RefactorRecoveryWrite } from "../core/refactor-recovery.ts";
import { normalizePath } from "../core/resolver.ts";
import { applyTextChanges, hashPlannedContent } from "../core/text-changes.ts";
import { getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import { prepareExtractComponent } from "./extract-component-analyze.ts";
import { planPreparedComponent } from "./extract-component-apply.ts";
import type { MoveDeclarationResult } from "./move-declaration.ts";
import { planMoveDeclaration } from "./move-declaration-plan.ts";
import { measureBoundary } from "./refactor-batch-evidence.ts";
import type { RefactorBatchStep } from "./refactor-batch-input.ts";
import { planRefactorSubstitution } from "./refactor-substitution.ts";

export interface RefactorBatchStepReport {
	kind: RefactorBatchStep["kind"];
	files: string[];
	boundary?: {
		owner: string;
		rule: string;
		kind: "dependency" | "cycle";
		from: string;
		to: string;
		baseline: number;
		before: number;
		after: number;
		final: number;
	};
	substitution?: ReturnType<typeof planRefactorSubstitution>["evidence"];
	compatibilityExports?: MoveDeclarationResult["compatibilityExports"];
}

function batchPath(root: string, file: string): string {
	const absolute = normalizePath(path.resolve(root, file));
	if (!isWithinPath(root, absolute)) {
		throw new Error(`Refactor path is outside its root: ${file}.`);
	}
	return absolute;
}

async function readBatchFile(file: string): Promise<string | null> {
	const { fs } = getRuntime();
	return (await fs.exists(file)) ? fs.readFile(file) : null;
}

export async function planRefactorBatch(
	root: string,
	steps: readonly RefactorBatchStep[],
	onStep: (index: number) => void,
	inputRoot = root
) {
	const inputPath = (file: string) =>
		batchPath(
			root,
			path.isAbsolute(file) && isWithinPath(inputRoot, file)
				? path.relative(inputRoot, file)
				: file
		);
	const current = new Map<string, string | null>();
	const originals = new Map<string, string | null>();
	const disk = new Map<string, string | null>();
	const expectedInputs = new Map<string, string>();
	const declarationScopes: {
		scope: ModuleMutationScope;
		overlay: ReadonlyMap<string, string | null>;
	}[] = [];
	const projects = new Map<string, ProjectConfig>();
	const reports: RefactorBatchStepReport[] = [];
	const measurements: {
		boundary: NonNullable<RefactorBatchStepReport["boundary"]>;
		project: ProjectConfig;
	}[] = [];
	const read = async (file: string) =>
		current.has(file) ? (current.get(file) ?? null) : readBatchFile(file);
	const includeProject = (project: ProjectConfig) => {
		batchPath(root, project.tsconfigPath);
		projects.set(project.tsconfigPath, project);
	};
	const replace = async (
		file: string,
		before: string | null,
		content: string
	) => {
		batchPath(root, file);
		if ((await read(file)) !== before) {
			throw new Error(`Changed during refactor planning: ${file}.`);
		}
		if (!originals.has(file)) {
			originals.set(file, before);
		}
		current.set(file, content);
	};
	for (const [offset, step] of steps.entries()) {
		onStep(offset + 1);
		const file = inputPath(step.file);
		const selectedProject = step.project && inputPath(step.project);
		const project = resolveProjectContext({
			project: selectedProject,
			searchPath: path.dirname(file),
			targetFile: file,
		})?.project;
		if (!project) {
			throw new Error(`Step ${offset + 1}: no TypeScript project for ${file}.`);
		}
		includeProject(project);
		const report: RefactorBatchStepReport = { kind: step.kind, files: [] };
		const criterion = step.boundary?.measure;
		const from = criterion && inputPath(criterion.from);
		const to = criterion && inputPath(criterion.to);
		const before =
			criterion && from && to
				? measureBoundary(criterion.kind, from, to, project, current)
				: 0;
		const baseline =
			criterion && from && to
				? measureBoundary(criterion.kind, from, to, project, disk)
				: 0;
		try {
			switch (step.kind) {
				case "move-declaration": {
					const plan = await planMoveDeclaration(
						file,
						inputPath(step.target),
						step.position,
						project,
						step.additionalPositions,
						current,
						step.preserveSourceExport
					);
					if (!plan.result.success) {
						throw new Error(
							plan.result.errors
								.map((error) => `${error.file}: ${error.message}`)
								.join("\n")
						);
					}
					if (!(plan.inputs && plan.scope)) {
						throw new Error(
							"A declaration move requires its source and scope proof."
						);
					}
					declarationScopes.push({
						scope: plan.scope,
						overlay: new Map(current),
					});
					report.compatibilityExports = plan.result.compatibilityExports;
					for (const input of plan.inputs) {
						if (!current.has(input.file)) {
							const earlier = expectedInputs.get(input.file);
							if (earlier && earlier !== input.expectedHash) {
								throw new Error(
									`Changed during batch planning: ${input.file}.`
								);
							}
							expectedInputs.set(input.file, input.expectedHash);
						}
					}
					for (const edit of plan.result.edits) {
						const original = await read(edit.file);
						const previous = original ?? "";
						const expectedHash = expectedInputs.get(edit.file);
						const expectedAbsent = plan.writes.some(
							(write) => write.file === edit.file && write.expectedAbsent
						);
						if (
							previous.slice(edit.start, edit.end) !== edit.oldText ||
							(expectedAbsent && original !== null) ||
							(!current.has(edit.file) &&
								expectedHash &&
								hashPlannedContent(previous) !== expectedHash)
						) {
							throw new Error(`Stale declaration plan for ${edit.file}.`);
						}
						await replace(
							edit.file,
							original,
							applyTextChanges(previous, [edit])
						);
						report.files.push(edit.file);
					}
					break;
				}
				case "extract-component": {
					const newFile = inputPath(step.newFile);
					const prepared = prepareExtractComponent(
						{ file, project: selectedProject, selector: step.selector },
						current
					);
					if (prepared.classification.blocked) {
						throw new Error(
							`The selected JSX invokes hooks: ${prepared.classification.unliftableHooks.map(({ name }) => name).join(", ")}.`
						);
					}
					if ((await read(newFile)) !== null) {
						throw new Error(`Destination already exists: ${newFile}.`);
					}
					const { plan, destination, barrel } = planPreparedComponent(
						prepared,
						newFile,
						false,
						current
					);
					if (plan.conflict) {
						throw new Error(plan.conflict);
					}
					if (destination) {
						includeProject(destination.project);
					}
					for (const write of plan.writes) {
						const original =
							write.file === file
								? prepared.sourceFile.text
								: (barrel?.original ?? null);
						await replace(
							write.file,
							write.kind === "create" ? null : original,
							write.content
						);
						report.files.push(write.file);
					}
					break;
				}
				case "substitute-import": {
					const plan = planRefactorSubstitution(
						{ ...step, file },
						project,
						current,
						root
					);
					report.substitution = plan.evidence;
					for (const write of plan.writes) {
						await replace(write.file, plan.original, write.content);
						report.files.push(write.file);
					}
					break;
				}
				default:
					throw new Error("Unsupported refactor step.");
			}
		} catch (error) {
			throw new Error(
				`Step ${offset + 1} (${step.kind}): ${error instanceof Error ? error.message : String(error)}`,
				{ cause: error }
			);
		}
		if (step.boundary && criterion && from && to) {
			const after = measureBoundary(criterion.kind, from, to, project, current);
			const boundary = {
				owner: step.boundary.owner,
				rule: step.boundary.rule,
				kind: criterion.kind,
				from,
				to,
				baseline,
				before,
				after,
				final: after,
			};
			report.boundary = boundary;
			measurements.push({ boundary, project });
		}
		reports.push(report);
	}
	for (const { boundary, project } of measurements) {
		boundary.final = measureBoundary(
			boundary.kind,
			boundary.from,
			boundary.to,
			project,
			current
		);
	}
	const writes: RefactorRecoveryWrite[] = [];
	for (const [file, after] of current) {
		const before = originals.get(file) ?? null;
		if (before !== after) {
			writes.push({ file, before, after });
		}
	}
	return {
		projects: [...projects.values()],
		writes,
		reports,
		expectedInputs,
		declarationScopes,
		measurements,
	};
}

export async function verifyBatchOutput(
	plan: Awaited<ReturnType<typeof planRefactorBatch>>
): Promise<void> {
	await mapConcurrent(plan.writes, async ({ file, after }) => {
		if ((await readBatchFile(file)) !== after) {
			throw new Error(`The final contents changed during the batch: ${file}.`);
		}
	});
	const disk = new Map<string, string | null>();
	for (const { boundary, project } of plan.measurements) {
		boundary.final = measureBoundary(
			boundary.kind,
			boundary.from,
			boundary.to,
			project,
			disk
		);
	}
}

export async function assertBatchInputs(
	plan: Pick<
		Awaited<ReturnType<typeof planRefactorBatch>>,
		"expectedInputs" | "declarationScopes"
	>
): Promise<void> {
	await mapConcurrent([...plan.expectedInputs], async ([file, hash]) => {
		const current = await readBatchFile(file);
		if (current === null || hashPlannedContent(current) !== hash) {
			throw new Error(`Refactor plan is stale: ${file}.`);
		}
	});
	// Content hashes are checked against disk above. Replay each move's virtual
	// resolver view while revalidating its on-disk configuration and path proof.
	for (const { scope, overlay } of plan.declarationScopes) {
		const stale = await validateModuleMutationInputs([], scope, overlay);
		if (stale) {
			throw new Error(
				`Refactor plan is stale: ${stale.file}. ${stale.message}`
			);
		}
	}
}
