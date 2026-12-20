import { getRuntime } from "../runtime/index.ts";
import type { UpdatedReference } from "../types/move.ts";
import { mapConcurrent } from "./concurrency.ts";
import {
	createGitFilesRollbackStrategy,
	createRollbackCheckpoint,
	tryRestoreRollback,
} from "./rollback.ts";
import { createSourceFileFromText } from "./source-file.ts";
import {
	applyStructuredEdits,
	applyTextChanges,
	createStructuredEdit,
	deduplicateChanges,
	type StructuredEdit,
} from "./text-changes.ts";
import { specifierEditsToTextChanges } from "./updater.ts";

const SPECIFIER_WRITE_CONCURRENCY = 4;

export interface SpecifierChange extends UpdatedReference {
	strategy: string;
	/** Exact binding and path edits supersede lookup for this record, even when empty. */
	edits?: StructuredEdit[];
}

function planFile(
	file: string,
	content: string,
	changes: readonly SpecifierChange[]
): StructuredEdit | undefined {
	const semantic = changes.filter((change) => change.edits === undefined);
	const replacements = semantic.length
		? specifierEditsToTextChanges(
				createSourceFileFromText(file, content),
				semantic
			).map((pair) => pair.change)
		: [];
	const exact = changes.flatMap((change) => change.edits ?? []);
	if (!(replacements.length || exact.length)) {
		return undefined;
	}

	// Validate every original span before deduplication. An earlier edit must
	// neither conceal a stale record nor shift the coordinates of a later one.
	const exactContent = applyStructuredEdits(content, exact);
	const unique = deduplicateChanges([...replacements, ...exact]);
	const next =
		replacements.length || unique.length !== exact.length
			? applyTextChanges(content, unique)
			: exactContent;
	return createStructuredEdit(file, content, next);
}

/** Produce one serializable preview per changed file in first-seen order. */
export async function planSpecifierEdits(
	changes: readonly SpecifierChange[]
): Promise<StructuredEdit[]> {
	const byFile = new Map<string, SpecifierChange[]>();
	for (const change of changes) {
		const group = byFile.get(change.file) ?? [];
		group.push(change);
		byFile.set(change.file, group);
	}

	const { fs } = getRuntime();
	const edits = await mapConcurrent(
		[...byFile],
		async ([file, records]) => {
			let content: string;
			try {
				content = await fs.readFile(file);
			} catch (error) {
				// Legacy lookups omit unreadable files. Exact edits require proof.
				if (records.some((record) => record.edits !== undefined)) {
					throw error;
				}
				return undefined;
			}
			return planFile(file, content, records);
		},
		{ concurrency: SPECIFIER_WRITE_CONCURRENCY }
	);
	return edits.filter((edit): edit is StructuredEdit => edit !== undefined);
}

/** Recheck each preview span at write time. All started writes settle before rejection. */
export async function applySpecifierChanges(
	changes: SpecifierChange[]
): Promise<void> {
	const edits = await planSpecifierEdits(changes);
	const { fs } = getRuntime();
	await mapConcurrent(
		edits,
		async (edit) => {
			const content = await fs.readFile(edit.file);
			await fs.writeFile(edit.file, applyStructuredEdits(content, [edit]));
		},
		{ concurrency: SPECIFIER_WRITE_CONCURRENCY }
	);
}

/** Only the caller's mutation guard can authorize restoration from Git. */
export async function rollbackSpecifierChanges(
	rootDir: string,
	files: readonly string[]
): Promise<boolean> {
	const checkpoint = await createRollbackCheckpoint(
		createGitFilesRollbackStrategy(rootDir, files)
	);
	return tryRestoreRollback(checkpoint);
}
