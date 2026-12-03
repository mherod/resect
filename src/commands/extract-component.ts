import { existsSync } from "node:fs";
import path from "node:path";
import { logger } from "../cli-logger.ts";
import type { PlannedFileWrite } from "../types/commands.ts";
import {
	type FreeVariableReport,
	prepareExtractComponent,
} from "./extract-component-analyze.ts";
import {
	buildPreparedComponentModule,
	type ExtractComponentApplyResult,
	executeExtractComponent,
	planExtractComponentWrites,
} from "./extract-component-apply.ts";
import {
	describeCandidate,
	type ExtractComponentOptions,
	type ExtractComponentReport,
	locateExtractComponentTarget,
} from "./extract-component-locate.ts";

export type {
	FreeVariableReport,
	PropCandidate,
	UnliftableHook,
} from "./extract-component-analyze.ts";
export {
	analyzeExtractComponentFreeVariables,
	classifyFreeVariables,
} from "./extract-component-analyze.ts";
export type {
	ComponentCodegenResult,
	ComponentNames,
	ExtractComponentApplyResult,
	ExtractComponentTypecheck,
	ExtractComponentWrite,
} from "./extract-component-apply.ts";
export {
	buildExtractComponentModule,
	collectJsxImports,
	componentNamesFromNewFile,
	executeExtractComponent,
	generateComponentModule,
	planExtractComponentWrites,
	reindentJsx,
	renderPropsInterface,
	toPascalCase,
} from "./extract-component-apply.ts";
export type {
	ExtractComponentOptions,
	ExtractComponentReport,
	JsxNodeKind,
	LocatedJsxNode,
} from "./extract-component-locate.ts";
export {
	locateExtractComponentTarget,
	locateJsxNode,
	parseSelector,
	resolveJsxTsNode,
} from "./extract-component-locate.ts";

/**
 * CLI entry point. Mutates by default (writes the new module + rewrites the
 * call site, gated by the dirty-worktree guard and a closing tsc check that
 * rolls back on regression). `--dry-run` previews the locate + classify +
 * codegen report without writing. Exits non-zero on failure, conflict, or block.
 */
export async function extractComponentCommand(
	options: ExtractComponentOptions
): Promise<void> {
	if (options.dryRun) {
		printExtractComponentDryRun(options);
		return;
	}

	let result: ExtractComponentApplyResult;
	try {
		result = await executeExtractComponent(options);
	} catch (error) {
		logger.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}

	if (options.json) {
		logger.info(JSON.stringify(result, null, 2));
	} else {
		printExtractComponentResult(result);
	}
	if (!result.success) {
		process.exit(1);
	}
}

function printExtractComponentResult(
	result: ExtractComponentApplyResult
): void {
	logger.info("\n🧩 extract-component");
	logger.info(`   Component: ${result.componentName}`);
	logger.info(`   New file:  ${result.newFile}`);
	if (result.blocked || result.conflict) {
		logger.error(`⛔ ${result.errors.join(" ")}`);
		return;
	}
	if (!result.success) {
		logger.error(
			result.rolledBack
				? "❌ Extraction failed verification — all writes rolled back:"
				: "❌ Extraction failed verification; changes remain applied:"
		);
		for (const error of result.errors.slice(0, 10)) {
			logger.error(`   ${error}`);
		}
		return;
	}
	logger.info(`   Import:    ${result.importSpecifier}`);
	logger.info(`   Call site: ${result.callSite}`);
	logger.info(`✅ Wrote ${result.modifiedFiles.length} file(s):`);
	for (const file of result.modifiedFiles) {
		logger.info(`   ${file}`);
	}
	if (result.journalEntryId) {
		logger.info(`Journaled operation ${result.journalEntryId}`);
	}
}

export interface ExtractComponentPreview {
	report: ExtractComponentReport;
	classification: FreeVariableReport | null;
	classificationError: string | null;
	generatedModule: string | null;
	writes: PlannedFileWrite[];
}

/** Preview the target, with a locate-only result if project analysis fails. */
export function previewExtractComponent(
	options: ExtractComponentOptions
): ExtractComponentPreview {
	const { file, selector, newFile } = options;
	// Validate the target independently of the project's compiler settings.
	const report = locateExtractComponentTarget(
		path.resolve(file),
		selector,
		newFile
	);
	try {
		const prepared = prepareExtractComponent(options);
		const { classification } = prepared;
		const codegen = classification.blocked
			? null
			: buildPreparedComponentModule(prepared, newFile);
		const writes = codegen
			? planExtractComponentWrites({
					sourceFile: prepared.sourceFile,
					jsxNode: prepared.jsxNode,
					codegen,
					originalFile: prepared.absolutePath,
					newFile: path.resolve(newFile),
					destinationExists: existsSync(path.resolve(newFile)),
				}).writes
			: [];
		return {
			report,
			classification,
			classificationError: null,
			generatedModule: codegen?.moduleText ?? null,
			writes,
		};
	} catch (error) {
		return {
			report,
			classification: null,
			classificationError:
				error instanceof Error ? error.message : String(error),
			generatedModule: null,
			writes: [],
		};
	}
}

function printExtractComponentDryRun(options: ExtractComponentOptions): void {
	let preview: ExtractComponentPreview;
	try {
		preview = previewExtractComponent(options);
	} catch (error) {
		logger.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}

	const {
		report,
		classification,
		classificationError,
		generatedModule,
		writes,
	} = preview;

	if (options.json) {
		logger.info(
			JSON.stringify(
				{ ...report, classification, generatedModule, writes },
				null,
				2
			)
		);
		return;
	}

	const { located } = report;
	logger.info("\n🧩 extract-component (dry-run)");
	logger.info(`   File:     ${report.file}`);
	logger.info(`   Selector: ${report.selector}`);
	logger.info(`   New file: ${report.newFile}`);
	logger.empty();
	logger.info("📍 Target JSX node:");
	logger.info(`   ${describeCandidate(located)}`);
	logger.info(`   kind: ${located.kind}`);
	logger.info(`   span: chars ${located.start}-${located.end}`);
	logger.empty();
	printClassification(classification, classificationError);
	if (generatedModule) {
		logger.info(`🛠️  Generated module (${report.newFile}):`);
		logger.info(generatedModule);
		logger.empty();
	}
	for (const write of writes) {
		if (write.file !== path.resolve(options.newFile)) {
			logger.info(`Planned ${write.kind}: ${write.file}`);
			logger.info(write.content);
		}
	}
	logger.info("Read-only: no files or operation history written.");
}

function printClassification(
	classification: FreeVariableReport | null,
	error: string | null
): void {
	if (!classification) {
		logger.info(`🔍 Free-variable analysis skipped: ${error ?? "unavailable"}`);
		logger.empty();
		return;
	}

	const { propCandidates, unliftableHooks, blocked } = classification;
	logger.info("🔍 Free-variable classification:");
	if (propCandidates.length === 0) {
		logger.info("   Prop candidates: none");
	} else {
		logger.info("   Prop candidates:");
		for (const prop of propCandidates) {
			logger.info(`     - ${prop.name}: ${prop.type}`);
		}
	}
	if (unliftableHooks.length > 0) {
		logger.info("   Hook invocations (block extraction):");
		for (const hook of unliftableHooks) {
			logger.info(`     - ${hook.name} (from ${hook.derivedFrom})`);
		}
	}
	logger.info(
		blocked
			? "   ⛔ Extraction blocked: selected JSX contains hook invocations."
			: "   ✅ Extraction safe: parent hook values can be passed as props."
	);
	logger.empty();
}
