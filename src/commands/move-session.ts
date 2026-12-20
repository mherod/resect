import type { DependencyGraph } from "../core/graph.ts";
import { MoveGraphUpdater } from "../core/move-graph.ts";
import {
	addVirtualParentDirectories,
	createOverlayResolutionHost,
} from "../core/resolution-overlay.ts";
import { normalizePath } from "../core/resolver.ts";
import { createSourceFileFromText } from "../core/source-file.ts";
import {
	applyStructuredEdits,
	createStructuredEdit,
	type StructuredEdit,
} from "../core/text-changes.ts";
import type { WorkspaceInfo } from "../core/workspace.ts";
import { getRuntime } from "../runtime/index.ts";
import type { MoveResult } from "../types/move.ts";
import type { TransformRule } from "../types/transform.ts";
import type { ProjectConfig } from "../types.ts";
import { moveModuleWithRecovery } from "./move-apply.ts";
import type { MoveModuleContext } from "./move-module-plan.ts";
import { buildMoveGraph, createMoveProjectLookup } from "./move-workspace.ts";
import type { ExtensionPolicy, PreferStrategy } from "./option-domains.ts";

interface FileIdentity {
	originalPath: string;
	currentPath: string;
}

interface SessionMoveOptions {
	verbose?: boolean;
	workspace?: WorkspaceInfo;
	force?: boolean;
	transformRules?: TransformRule[];
	prefer?: PreferStrategy;
	extensions?: ExtensionPolicy;
	retainApplyResult?: (result: MoveResult) => void;
	/** Collect the first bytes for each edited file during composed previews. */
	previewOriginals?: Map<string, string>;
}

/** In-process state shared by sequential plans, applications and previews. */
export class MoveSession {
	readonly context: MoveModuleContext;
	private readonly project: ProjectConfig;
	private readonly dryRun: boolean;
	private readonly executeMove: typeof moveModuleWithRecovery;
	private readonly overlay = new Map<string, string | null>();
	private readonly virtualDirectories = new Set<string>();
	private readonly originalPaths = new Map<string, FileIdentity>();
	private readonly activePaths = new Map<string, FileIdentity>();
	private readonly graphUpdater: MoveGraphUpdater;

	static async create(
		project: ProjectConfig,
		dryRun: boolean
	): Promise<MoveSession> {
		return new MoveSession(project, await buildMoveGraph(project, []), dryRun);
	}

	/** Run text edits and moves in application order, then compare at final paths. */
	static async previewEdits(
		project: ProjectConfig,
		moves: readonly { source: string; target: string }[],
		textFiles: readonly { file: string; before: string; after: string }[]
	): Promise<StructuredEdit[]> {
		const session = await MoveSession.create(project, true);
		const originals = new Map<string, string>();
		for (const { file, before, after } of textFiles) {
			if (before !== after) {
				const source = normalizePath(file);
				originals.set(source, before);
				session.overlay.set(source, after);
			}
		}
		await session.graphUpdater.refreshSources(
			originals.keys(),
			session.resolutionHost
		);

		for (const { source, target } of moves) {
			await session.move(source, target, { previewOriginals: originals });
		}

		const edits: StructuredEdit[] = [];
		for (const [original, before] of originals) {
			const file = session.translateBeforeFile(original);
			const edit = createStructuredEdit(
				file,
				before,
				await session.readFile(file)
			);
			if (edit) {
				edits.push(edit);
			}
		}
		return edits;
	}

	constructor(
		project: ProjectConfig,
		graph: DependencyGraph,
		dryRun: boolean,
		executeMove = moveModuleWithRecovery,
		extraProjects: readonly ProjectConfig[] = [],
		absentPaths: readonly string[] = []
	) {
		this.project = project;
		this.dryRun = dryRun;
		this.executeMove = executeMove;
		for (const file of absentPaths) {
			this.overlay.set(normalizePath(file), null);
		}
		const projectForFile =
			extraProjects.length > 0
				? createMoveProjectLookup(project, extraProjects)
				: undefined;
		this.graphUpdater = new MoveGraphUpdater(
			graph,
			project,
			this.getSourceFile,
			projectForFile
		);
		this.context = {
			graph,
			readFile: this.readFile,
			exists: this.exists,
			getSourceFile: this.getSourceFile,
			resolutionHost: this.resolutionHost,
			projectForFile,
		};
	}

	/** The compatibility wrapper completes planning/application before state advances. */
	async move(
		source: string,
		target: string,
		options: SessionMoveOptions = {}
	): Promise<MoveResult> {
		const result = await this.executeMove(
			source,
			target,
			this.project,
			this.dryRun,
			options.verbose ?? false,
			options.workspace,
			options.force ?? false,
			options.transformRules ?? [],
			options.prefer,
			options.extensions,
			this.context,
			options.retainApplyResult
		);
		if (result.success) {
			await this.advance(result, options.previewOriginals);
		}
		return result;
	}

	readonly translateBeforeFile = (file: string): string => {
		const normalized = normalizePath(file);
		return this.originalPaths.get(normalized)?.currentPath ?? normalized;
	};

	/** Paths with contents after the preview, including new wildcard targets. */
	get plannedFiles(): readonly string[] {
		return [...this.overlay]
			.filter(([, content]) => content !== null)
			.map(([file]) => file);
	}

	readonly resolutionHost = createOverlayResolutionHost(
		this.overlay,
		this.virtualDirectories
	);

	private readonly readFile = async (file: string): Promise<string> => {
		const normalized = normalizePath(file);
		if (this.overlay.has(normalized)) {
			const content = this.overlay.get(normalized);
			if (content === null || content === undefined) {
				throw new Error(`File does not exist: ${file}`);
			}
			return content;
		}
		return getRuntime().fs.readFile(file);
	};

	private readonly exists = async (file: string): Promise<boolean> => {
		const normalized = normalizePath(file);
		return this.overlay.has(normalized)
			? this.overlay.get(normalized) !== null
			: getRuntime().fs.exists(file);
	};

	private readonly getSourceFile: MoveModuleContext["getSourceFile"] = async (
		file
	) => {
		return (await this.exists(file))
			? createSourceFileFromText(file, await this.readFile(file))
			: undefined;
	};

	private async advance(
		result: MoveResult,
		originals?: Map<string, string>
	): Promise<void> {
		const source = normalizePath(result.movedFile.from);
		const target = normalizePath(result.movedFile.to);
		const previous = new Map<string, string | null | undefined>();
		const addedDirectories = new Set<string>();
		if (this.dryRun) {
			for (const [file, content] of await this.previewChanges(
				result,
				source,
				target,
				originals
			)) {
				previous.set(file, this.overlay.get(file));
				this.overlay.set(file, content);
				if (content !== null) {
					addVirtualParentDirectories(
						file,
						this.virtualDirectories,
						addedDirectories
					);
				}
			}
		}
		try {
			await this.graphUpdater.update(result, this.resolutionHost);
		} catch (error) {
			for (const [file, content] of previous) {
				if (content === undefined) {
					this.overlay.delete(file);
				} else {
					this.overlay.set(file, content);
				}
			}
			for (const directory of addedDirectories) {
				this.virtualDirectories.delete(directory);
			}
			throw error;
		}
		const identity = this.activePaths.get(source) ?? {
			originalPath: source,
			currentPath: source,
		};
		identity.currentPath = target;
		if (!this.originalPaths.has(source)) {
			this.originalPaths.set(source, identity);
		}
		this.activePaths.delete(source);
		this.activePaths.set(target, identity);
	}

	private async previewChanges(
		result: MoveResult,
		source: string,
		target: string,
		originals?: Map<string, string>
	): Promise<Map<string, string | null>> {
		const changes = new Map<string, string | null>([
			[target, await this.readFile(source)],
		]);
		const editsByFile = new Map<string, StructuredEdit[]>();
		for (const edit of result.edits) {
			const file = normalizePath(edit.file);
			const edits = editsByFile.get(file) ?? [];
			edits.push(edit);
			editsByFile.set(file, edits);
		}
		for (const [file, edits] of editsByFile) {
			const before = changes.get(file) ?? (await this.readFile(file));
			if (originals) {
				// Paths still describe the state immediately before this move.
				const prior = file === target ? source : file;
				const original = this.activePaths.get(prior)?.originalPath ?? prior;
				if (!originals.has(original)) {
					originals.set(original, before);
				}
			}
			changes.set(file, applyStructuredEdits(before, edits));
		}
		changes.set(source, null);
		return changes;
	}
}
