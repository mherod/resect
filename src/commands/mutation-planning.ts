import { logger } from "../cli-logger.ts";
import { isAnalysisWorkerContext } from "../core/analysis-context.ts";
import { resolveAnalysisEntrypoint } from "../core/analysis-entrypoint.ts";
import { runAnalysisJobs } from "../core/analysis-workers.ts";
import { observeFileSystem } from "../core/filesystem-proof.ts";
import { buildDependencyGraph, type DependencyGraph } from "../core/graph.ts";
import { isLargeProject } from "../core/project-scale.ts";
import {
	applyStructuredEdits,
	createStructuredEdit,
	detachText,
	hashPlannedContent,
	type StructuredEdit,
} from "../core/text-changes.ts";
import { bunRuntime, getRuntime } from "../runtime/index.ts";
import type { ProjectConfig } from "../types.ts";
import type {
	ChangeSignaturePlan,
	planChangeSignature,
} from "./change-signature-plan.ts";
import type {
	ConvertExportPlan,
	planConvertExport,
} from "./convert-export-plan.ts";
import type {
	DeleteDeclarationPlan,
	planDeleteDeclaration,
} from "./delete-declaration-plan.ts";
import type {
	ExtractConstantPlan,
	planExtractConstant,
} from "./extract-constant-plan.ts";
import type {
	ExtractFunctionPlan,
	planExtractFunction,
} from "./extract-function-plan.ts";
import type {
	ExtractInterfacePlan,
	planExtractInterface,
} from "./extract-interface-plan.ts";
import type { ExtractTypePlan, planExtractType } from "./extract-type-plan.ts";
import type {
	InlineConstantPlan,
	planInlineConstant,
} from "./inline-constant-plan.ts";
import type {
	IntroduceParameterPlan,
	planIntroduceParameter,
} from "./introduce-parameter-plan.ts";
import type {
	MoveDeclarationPlan,
	planMoveDeclaration,
} from "./move-declaration-plan.ts";
import type {
	MoveDirectoryPlan,
	planMoveDirectory,
} from "./move-directory-plan.ts";
import type { MoveModulePlan, planMoveModule } from "./move-module-plan.ts";
import { buildMoveGraph } from "./move-workspace.ts";
import { createMutationPlanningGraph } from "./mutation-graph.ts";
import type { planRenameSymbol, RenamePlan } from "./rename.ts";
import type { planRenameBinding } from "./rename-binding.ts";
import type { planRenamePropagation } from "./rename-propagation.ts";

const mutationWorkerUrl = resolveAnalysisEntrypoint(
	"./mutation-worker.ts",
	"./commands/mutation-worker.js",
	import.meta.url
);

export type MutationPlanningJob =
	| {
			kind: "inline-constant";
			args: Parameters<typeof planInlineConstant>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "extract-interface";
			args: Parameters<typeof planExtractInterface>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "move-directory";
			args: Parameters<typeof planMoveDirectory>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "delete-declaration";
			args: Parameters<typeof planDeleteDeclaration>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "extract-constant";
			args: Parameters<typeof planExtractConstant>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "extract-type";
			args: Parameters<typeof planExtractType>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "introduce-parameter";
			args: Parameters<typeof planIntroduceParameter>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "change-signature";
			args: Parameters<typeof planChangeSignature>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "extract-function";
			args: Parameters<typeof planExtractFunction>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "move-declaration";
			args: Parameters<typeof planMoveDeclaration>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "convert-export";
			args: Parameters<typeof planConvertExport>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "rename-propagation";
			args: Parameters<typeof planRenamePropagation>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "move";
			args: Parameters<typeof planMoveModule>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "rename-binding";
			args: Parameters<typeof planRenameBinding>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  }
	| {
			kind: "rename";
			args: Parameters<typeof planRenameSymbol>;
			previewOnly?: boolean;
			compactWrites?: boolean;
	  };

export interface PlanningLog {
	level: "info" | "warn";
	message: string;
}

export interface MutationPlanningReply {
	plan:
		| InlineConstantPlan
		| MoveDirectoryPlan
		| MoveModulePlan
		| RenamePlan
		| ConvertExportPlan
		| MoveDeclarationPlan
		| ExtractFunctionPlan
		| ExtractTypePlan
		| ExtractInterfacePlan
		| ExtractConstantPlan
		| ChangeSignaturePlan
		| DeleteDeclarationPlan
		| IntroduceParameterPlan;
	logs: PlanningLog[];
}

export type MutationWorkerJob = MutationPlanningJob;

/** Keep edit spans independent of the original whole-file string buffers. */
export function createCompactStructuredEdit(
	file: string,
	before: string,
	after: string
): StructuredEdit | undefined {
	const edit = createStructuredEdit(file, before, after);
	if (edit) {
		// UTF-16 round trips preserve lone surrogates as well as Unicode pairs.
		edit.oldText = detachText(edit.oldText);
		edit.newText = detachText(edit.newText);
	}
	return edit;
}

export class StalePlannedWriteError extends Error {
	constructor(file: string) {
		super(
			`Source changed after planning: ${file}. Re-run the rename against its current contents.`
		);
		this.name = "StalePlannedWriteError";
	}
}

/** Expand compact worker writes one at a time, rejecting stale source spans.
 * Semantic plans also bind the complete source, including context outside edits. */
export function createPlannedWriteReader(edits: StructuredEdit[]) {
	const byFile = new Map<string, StructuredEdit[]>();
	for (const edit of edits) {
		const entries = byFile.get(edit.file) ?? [];
		entries.push(edit);
		byFile.set(edit.file, entries);
	}
	return async (write: {
		file: string;
		content?: string;
		expectedHash?: string;
		expectedAbsent?: boolean;
	}): Promise<string> => {
		if (
			write.expectedAbsent &&
			(await observeFileSystem(write.file)).kind !== "absent"
		) {
			throw new StalePlannedWriteError(write.file);
		}
		if (write.content !== undefined && write.expectedHash === undefined) {
			return write.content;
		}
		const original = write.expectedAbsent
			? ""
			: await getRuntime().fs.readFile(write.file);
		if (
			write.expectedHash !== undefined &&
			hashPlannedContent(original) !== write.expectedHash
		) {
			throw new StalePlannedWriteError(write.file);
		}
		if (write.content !== undefined) {
			return write.content;
		}
		return applyStructuredEdits(original, byFile.get(write.file) ?? []);
	};
}

export function shouldUsePlanningWorker(projects: ProjectConfig[]): boolean {
	return (
		!isAnalysisWorkerContext() &&
		typeof Bun !== "undefined" &&
		getRuntime() === bunRuntime &&
		projects.some((project) => isLargeProject(project.files.length))
	);
}

export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "inline-constant" }>
): Promise<InlineConstantPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "extract-interface" }>
): Promise<ExtractInterfacePlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "move-directory" }>
): Promise<MoveDirectoryPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "delete-declaration" }>
): Promise<DeleteDeclarationPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "extract-constant" }>
): Promise<ExtractConstantPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "extract-type" }>
): Promise<ExtractTypePlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "introduce-parameter" }>
): Promise<IntroduceParameterPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "change-signature" }>
): Promise<ChangeSignaturePlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "extract-function" }>
): Promise<ExtractFunctionPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "move-declaration" }>
): Promise<MoveDeclarationPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "convert-export" }>
): Promise<ConvertExportPlan>;
export function runMutationPlanning(
	job: Extract<MutationPlanningJob, { kind: "move" }>
): Promise<MoveModulePlan>;
export function runMutationPlanning(
	job: Extract<
		MutationPlanningJob,
		{ kind: "rename" | "rename-binding" | "rename-propagation" }
	>
): Promise<RenamePlan>;
export async function runMutationPlanning(
	job: MutationPlanningJob
): Promise<
	| InlineConstantPlan
	| MoveDirectoryPlan
	| MoveModulePlan
	| RenamePlan
	| ConvertExportPlan
	| MoveDeclarationPlan
	| ExtractFunctionPlan
	| ExtractTypePlan
	| ExtractInterfacePlan
	| ExtractConstantPlan
	| ChangeSignaturePlan
	| IntroduceParameterPlan
	| DeleteDeclarationPlan
> {
	const [reply] = await runAnalysisJobs<
		MutationWorkerJob,
		MutationPlanningReply
	>([job], { url: mutationWorkerUrl, exclusive: true, isolateProcess: true });
	if (!reply) {
		throw new Error("Mutation planning worker returned no plan");
	}
	for (const { level, message } of reply.logs) {
		logger[level](message);
	}
	for (const edit of reply.plan.result.edits) {
		Object.defineProperty(edit, "line", {
			value: edit.line,
			enumerable: false,
			writable: false,
			configurable: false,
		});
	}
	return reply.plan;
}

/** Graph construction and planning share the disposable process. */
export async function loadMutationPlanningGraphs(
	job: MutationPlanningJob
): Promise<DependencyGraph[]> {
	if (
		job.kind === "inline-constant" ||
		job.kind === "extract-interface" ||
		job.kind === "move-directory" ||
		job.kind === "rename-binding" ||
		job.kind === "change-signature" ||
		job.kind === "introduce-parameter" ||
		job.kind === "rename-propagation" ||
		job.kind === "extract-function" ||
		job.kind === "extract-type" ||
		job.kind === "extract-constant" ||
		job.kind === "delete-declaration" ||
		job.kind === "move-declaration" ||
		job.kind === "convert-export"
	) {
		return [];
	}
	const project = job.kind === "move" ? job.args[2] : job.args[3];
	const source = job.args[0];
	if (job.kind === "move") {
		return [
			createMutationPlanningGraph(
				await buildMoveGraph(project, job.args[11] ?? []),
				source
			),
		];
	}
	const graphs = [
		createMutationPlanningGraph(
			await buildDependencyGraph(project, { retainProgram: false }),
			source
		),
	];
	for (const extra of job.args[5] ?? []) {
		try {
			graphs.push(
				createMutationPlanningGraph(
					await buildDependencyGraph(extra, { retainProgram: false }),
					source
				)
			);
		} catch {
			// Preserve rename's best-effort discovery of workspace packages.
		}
	}
	return graphs;
}
