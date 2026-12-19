import { logger } from "../cli-logger.ts";
import { affectedCommand } from "./affected.ts";
import { aliasCommand } from "./alias.ts";
import { analyzeCommand } from "./analyze.ts";
import { analyzeImpactCommand } from "./analyze-impact.ts";
import { auditCommand } from "./audit.ts";
import { barrelCommand } from "./barrel.ts";
import { changeSignatureCommand } from "./change-signature.ts";
import { CHANGE_SIGNATURE_OPTIONS } from "./change-signature-descriptors.ts";
import {
	AUDIT_OPTION_DESCRIPTORS,
	type OptionDescriptor,
	type RegistryOptions,
	toRegistryOptions,
} from "./command-descriptor.ts";
import { CLI_NAME, cliHelp } from "./command-spec.ts";
import { convertExportCommand } from "./convert-export.ts";
import { CONVERT_EXPORT_OPTIONS } from "./convert-export-descriptors.ts";
import { deleteDeclarationCommand } from "./delete-declaration.ts";
import { DELETE_DECLARATION_OPTIONS } from "./delete-declaration-descriptors.ts";
import { depsCommand } from "./deps.ts";
import {
	DEPS_OPTION_DESCRIPTORS,
	DISCOVER_OPTION_DESCRIPTORS,
	WORKSPACE_OPTION_DESCRIPTORS,
} from "./directory-descriptors.ts";
import { discoverCommand } from "./discover.ts";
import { extractCommonCommand } from "./extract-common.ts";
import { extractComponentCommand } from "./extract-component.ts";
import { extractConstantCommand } from "./extract-constant.ts";
import { EXTRACT_CONSTANT_OPTIONS } from "./extract-constant-descriptors.ts";
import { extractFunctionCommand } from "./extract-function.ts";
import { EXTRACT_FUNCTION_OPTIONS } from "./extract-function-descriptors.ts";
import { extractInterfaceCommand } from "./extract-interface.ts";
import { EXTRACT_INTERFACE_OPTIONS } from "./extract-interface-descriptors.ts";
import { extractTypeCommand } from "./extract-type.ts";
import { EXTRACT_TYPE_OPTIONS } from "./extract-type-descriptors.ts";
import { findCommand } from "./find.ts";
import { inlineCommand } from "./inline.ts";
import { inlineConstantCommand } from "./inline-constant.ts";
import { INLINE_CONSTANT_OPTIONS } from "./inline-constant-descriptors.ts";
import { introduceParameterCommand } from "./introduce-parameter.ts";
import { INTRODUCE_PARAMETER_OPTIONS } from "./introduce-parameter-descriptors.ts";
import { mockCleanupCommand } from "./mock-cleanup.ts";
import { moveCommand } from "./move.ts";
import { moveBatchCommand } from "./move-batch.ts";
import { moveDeclarationCommand } from "./move-declaration.ts";
import { MOVE_DECLARATION_OPTIONS } from "./move-declaration-descriptors.ts";
import {
	MOVE_OPTION_DESCRIPTORS,
	parseMoveCliOptions,
} from "./move-descriptors.ts";
import { moveDirectoryCommand } from "./move-directory.ts";
import { MOVE_DIRECTORY_OPTIONS } from "./move-directory-descriptors.ts";
import { namingCommand } from "./naming.ts";
import {
	EXTENSION_POLICIES,
	FILENAME_CASING_STYLES,
	isInDomain,
	PREFER_STRATEGIES,
} from "./option-domains.ts";
import type { CliValues, OptionName } from "./option-flags.ts";
import type { RangeMutationOptions } from "./range-mutation-execution.ts";
import { refactorBatchCommand } from "./refactor-batch.ts";

export type { CliValues } from "./option-flags.ts";

import { organiseCommand } from "./organise.ts";
import { packageAuditCommand } from "./package-audit.ts";
import { PACKAGE_AUDIT_OPTIONS } from "./package-audit-descriptors.ts";
import {
	AFFECTED_OPTION_DESCRIPTORS,
	ANALYZE_IMPACT_OPTION_DESCRIPTORS,
	ANALYZE_OPTION_DESCRIPTORS,
	FIND_OPTION_DESCRIPTORS,
} from "./query-descriptors.ts";
import { renameCommand } from "./rename.ts";
import {
	BARREL_OPTION_DESCRIPTORS,
	SIMILAR_OPTION_DESCRIPTORS,
	UNUSED_OPTION_DESCRIPTORS,
} from "./report-descriptors.ts";
import { similarCommand } from "./similar.ts";
import { testRelocationCommand } from "./test-relocation.ts";
import { parseTidyFixCategories, tidyCommand } from "./tidy.ts";
import { undoCommand } from "./undo.ts";
import { workspaceCommand } from "./workspace.ts";

function requireArg(
	cmdName: string,
	argSpec: string,
	value: string | undefined
): asserts value is string {
	if (!value) {
		logger.error(`Error: ${cmdName} requires a ${argSpec} argument`);
		logger.error(`Run '${CLI_NAME} ${cmdName} --help' for usage`);
		process.exit(1);
	}
}

function parseDeclaredOptions<
	const Descriptors extends readonly OptionDescriptor[],
>(descriptors: Descriptors, values: CliValues): RegistryOptions<Descriptors> {
	const parsed = toRegistryOptions(descriptors, values);
	if (!parsed.ok) {
		logger.error(parsed.message);
		if (parsed.usageCommand) {
			logger.error(`Run '${CLI_NAME} ${parsed.usageCommand} --help' for usage`);
		}
		process.exit(1);
	}
	return parsed.value;
}

/**
 * Parse an optional numeric CLI flag, rejecting values that would otherwise
 * coerce to NaN and silently disable a check (#236). Mirrors the truthy
 * handling the call sites used before: an absent or empty value returns
 * undefined so the command default applies. Anything non-finite or below
 * `min` (or non-integer when `integer` is set) exits non-zero with the
 * standard CLI error style. Descriptor-migrated commands use the pure
 * `toRegistryOptions` path; this compatibility helper remains for legacy
 * call sites such as extract-common's `--group` until their own phase.
 */
function parseNumericFlag(
	flagName: string,
	raw: string | undefined,
	{ min = 0, integer = false }: { min?: number; integer?: boolean } = {}
): number | undefined {
	if (raw === undefined || raw === "") {
		return undefined;
	}
	const value = Number(raw);
	const isValid =
		(integer ? Number.isInteger(value) : Number.isFinite(value)) &&
		value >= min;
	if (!isValid) {
		const kind = integer ? `an integer >= ${min}` : `a finite number >= ${min}`;
		logger.error(`Error: --${flagName} must be ${kind}`);
		process.exit(1);
	}
	return value;
}

interface CommandDef {
	name: string;
	helpText: string;
	options: readonly OptionName[];
	run: (args: string[], values: CliValues) => Promise<void> | void;
}

function rangeMutationCommand(
	name:
		| "extract-function"
		| "extract-type"
		| "extract-constant"
		| "introduce-parameter",
	descriptors:
		| typeof EXTRACT_FUNCTION_OPTIONS
		| typeof EXTRACT_TYPE_OPTIONS
		| typeof EXTRACT_CONSTANT_OPTIONS
		| typeof INTRODUCE_PARAMETER_OPTIONS,
	handler: (options: RangeMutationOptions) => Promise<void>
): CommandDef {
	return {
		name,
		helpText: cliHelp(name),
		options: descriptors.map((option) => option.name),
		run: async ([file, alias], values) => {
			requireArg(name, "<file>", file);
			requireArg(name, "<name>", alias);
			const { noVerify, ...options } = parseDeclaredOptions(
				descriptors,
				values
			);
			await handler({ ...options, file, name: alias, verify: !noVerify });
		},
	};
}

export const COMMANDS: CommandDef[] = [
	{
		name: "inline-constant",
		helpText: cliHelp("inline-constant"),
		options: INLINE_CONSTANT_OPTIONS.map((option) => option.name),
		run: async ([file], values) => {
			requireArg("inline-constant", "<file>", file);
			const { noVerify, ...options } = parseDeclaredOptions(
				INLINE_CONSTANT_OPTIONS,
				values
			);
			await inlineConstantCommand({ ...options, file, verify: !noVerify });
		},
	},
	{
		name: "extract-interface",
		helpText: cliHelp("extract-interface"),
		options: EXTRACT_INTERFACE_OPTIONS.map((option) => option.name),
		run: async ([file, name], values) => {
			requireArg("extract-interface", "<file>", file);
			requireArg("extract-interface", "<name>", name);
			const { noVerify, ...options } = parseDeclaredOptions(
				EXTRACT_INTERFACE_OPTIONS,
				values
			);
			await extractInterfaceCommand({
				...options,
				file,
				name,
				verify: !noVerify,
			});
		},
	},
	{
		name: "move",
		helpText: cliHelp("move"),
		options: MOVE_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([source, target], values) => {
			if (values.batch && (source || target)) {
				logger.error(
					"Error: move accepts either <source> <target> or --batch <moves.json>, not both"
				);
				process.exit(1);
			}
			if (!(values.batch || (source && target))) {
				logger.error("Error: move requires <source> and <target> arguments");
				logger.error("       or provide --batch <moves.json>");
				logger.error(`Run '${CLI_NAME} move --help' for usage`);
				process.exit(1);
			}
			const parsed = parseMoveCliOptions(values);
			if (!parsed.ok) {
				logger.error(parsed.message);
				process.exit(1);
			}
			const { batch, ...options } = parsed.value;
			if (batch) {
				await moveBatchCommand({
					batch,
					...options,
				});
				return;
			}
			requireArg("move", "<source>", source);
			requireArg("move", "<target>", target);
			await moveCommand({
				source,
				target,
				...options,
			});
		},
	},

	{
		name: "rename",
		helpText: cliHelp("rename"),
		options: [
			"dry-run",
			"force",
			"journal",
			"json",
			"verbose",
			"project",
			"position",
			"propagate",
			"workspace",
			"verify",
			"no-verify",
		],
		run: async ([file, oldName, newName], values) => {
			if (!(file && oldName && newName)) {
				logger.error(
					"Error: rename requires <file>, <oldName>, and <newName> arguments"
				);
				logger.error(`Run '${CLI_NAME} rename --help' for usage`);
				process.exit(1);
			}
			let position: number | undefined;
			if (values.position !== undefined) {
				position = /^\d+$/.test(values.position)
					? Number(values.position)
					: Number.NaN;
			}
			await renameCommand({
				file,
				oldName,
				newName,
				position,
				propagate: values.propagate,
				dryRun: values["dry-run"],
				force: values.force,
				journal: values.journal,
				json: values.json,
				verbose: values.verbose,
				project: values.project,
				workspace: values.workspace,
				verify: !values["no-verify"],
			});
		},
	},

	{
		name: "convert-export",
		helpText: cliHelp("convert-export"),
		options: CONVERT_EXPORT_OPTIONS.map((option) => option.name),
		run: async ([file, oldName, newName], values) => {
			requireArg("convert-export", "<file>", file);
			requireArg("convert-export", "<oldName>", oldName);
			requireArg("convert-export", "<newName>", newName);
			const { noVerify, ...options } = parseDeclaredOptions(
				CONVERT_EXPORT_OPTIONS,
				values
			);
			await convertExportCommand({
				...options,
				file,
				oldName,
				newName,
				verify: !noVerify,
			});
		},
	},
	{
		name: "delete-declaration",
		helpText: cliHelp("delete-declaration"),
		options: DELETE_DECLARATION_OPTIONS.map((option) => option.name),
		run: async ([file], values) => {
			requireArg("delete-declaration", "<file>", file);
			const { noVerify, ...options } = parseDeclaredOptions(
				DELETE_DECLARATION_OPTIONS,
				values
			);
			await deleteDeclarationCommand({ ...options, file, verify: !noVerify });
		},
	},
	{
		name: "move-directory",
		helpText: cliHelp("move-directory"),
		options: MOVE_DIRECTORY_OPTIONS.map((option) => option.name),
		run: async ([source, target], values) => {
			requireArg("move-directory", "<source>", source);
			requireArg("move-directory", "<target>", target);
			const { noVerify, ...options } = parseDeclaredOptions(
				MOVE_DIRECTORY_OPTIONS,
				values
			);
			await moveDirectoryCommand({
				...options,
				source,
				target,
				verify: !noVerify,
			});
		},
	},
	{
		name: "move-declaration",
		helpText: cliHelp("move-declaration"),
		options: MOVE_DECLARATION_OPTIONS.map((option) => option.name),
		run: async ([file, target], values) => {
			requireArg("move-declaration", "<file>", file);
			requireArg("move-declaration", "<target>", target);
			const { noVerify, ...options } = parseDeclaredOptions(
				MOVE_DECLARATION_OPTIONS,
				values
			);
			await moveDeclarationCommand({
				...options,
				file,
				target,
				verify: !noVerify,
			});
		},
	},
	rangeMutationCommand(
		"extract-constant",
		EXTRACT_CONSTANT_OPTIONS,
		extractConstantCommand
	),
	rangeMutationCommand(
		"extract-type",
		EXTRACT_TYPE_OPTIONS,
		extractTypeCommand
	),
	rangeMutationCommand(
		"extract-function",
		EXTRACT_FUNCTION_OPTIONS,
		extractFunctionCommand
	),
	{
		name: "change-signature",
		helpText: cliHelp("change-signature"),
		options: CHANGE_SIGNATURE_OPTIONS.map((option) => option.name),
		run: async ([file], values) => {
			requireArg("change-signature", "<file>", file);
			const { noVerify, ...options } = parseDeclaredOptions(
				CHANGE_SIGNATURE_OPTIONS,
				values
			);
			await changeSignatureCommand({ ...options, file, verify: !noVerify });
		},
	},
	rangeMutationCommand(
		"introduce-parameter",
		INTRODUCE_PARAMETER_OPTIONS,
		introduceParameterCommand
	),
	{
		name: "undo",
		helpText: cliHelp("undo"),
		options: ["dry-run", "force", "json", "project", "verify", "no-verify"],
		run: async ([id], values) => {
			await undoCommand({
				id,
				dryRun: values["dry-run"],
				force: values.force,
				json: values.json,
				project: values.project,
				verify: !values["no-verify"],
			});
		},
	},

	{
		name: "analyze",
		helpText: cliHelp("analyze"),
		options: ANALYZE_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([file], values) => {
			requireArg("analyze", "<file>", file);
			await analyzeCommand({
				file,
				...parseDeclaredOptions(ANALYZE_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "analyze-impact",
		helpText: cliHelp("analyze-impact"),
		options: ANALYZE_IMPACT_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([source, target], values) => {
			requireArg("analyze-impact", "<source>", source);
			requireArg("analyze-impact", "<target>", target);
			await analyzeImpactCommand({
				source,
				target,
				...parseDeclaredOptions(ANALYZE_IMPACT_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "affected",
		helpText: cliHelp("affected"),
		options: AFFECTED_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async (files, values) => {
			if (files.length === 0) {
				logger.error("Error: affected requires at least one <file> argument");
				logger.error(`Run '${CLI_NAME} affected --help' for usage`);
				process.exit(1);
			}
			await affectedCommand({
				files,
				...parseDeclaredOptions(AFFECTED_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "discover",
		helpText: cliHelp("discover"),
		options: DISCOVER_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("discover", "<directory>", directory);
			await discoverCommand({
				directory,
				...parseDeclaredOptions(DISCOVER_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "workspace",
		helpText: cliHelp("workspace"),
		options: WORKSPACE_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("workspace", "<directory>", directory);
			await workspaceCommand({
				directory,
				...parseDeclaredOptions(WORKSPACE_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "deps",
		helpText: cliHelp("deps"),
		options: DEPS_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("deps", "<directory>", directory);
			await depsCommand({
				directory,
				...parseDeclaredOptions(DEPS_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "package-audit",
		helpText: cliHelp("package-audit"),
		options: PACKAGE_AUDIT_OPTIONS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("package-audit", "<directory>", directory);
			await packageAuditCommand({
				directory,
				...parseDeclaredOptions(PACKAGE_AUDIT_OPTIONS, values),
			});
		},
	},
	{
		name: "find",
		helpText: cliHelp("find"),
		options: FIND_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([query], values) => {
			requireArg("find", "<query>", query);
			await findCommand({
				query,
				...parseDeclaredOptions(FIND_OPTION_DESCRIPTORS, values),
			});
		},
	},

	{
		name: "alias",
		helpText: cliHelp("alias"),
		options: [
			"prefer",
			"extensions",
			"rename-specifier",
			"dry-run",
			"force",
			"journal",
			"json",
			"verbose",
			"verify",
			"no-verify",
			"project",
			"workspace",
		],
		run: async ([target], values) => {
			requireArg("alias", "<target>", target);
			const renameSpecifiers = values["rename-specifier"] ?? [];
			if (!(values.prefer || renameSpecifiers.length > 0)) {
				logger.error("Error: alias requires --prefer option");
				logger.error(`Run '${CLI_NAME} alias --help' for usage`);
				process.exit(1);
			}
			const prefer = values.prefer;
			if (prefer !== undefined && !isInDomain(PREFER_STRATEGIES, prefer)) {
				logger.error(
					"Error: --prefer must be 'alias', 'relative', or 'shortest'"
				);
				process.exit(1);
			}
			const extensions = values.extensions;
			if (
				extensions !== undefined &&
				!isInDomain(EXTENSION_POLICIES, extensions)
			) {
				logger.error("Error: --extensions must be 'preserve' or 'explicit'");
				process.exit(1);
			}
			await aliasCommand({
				target,
				prefer,
				extensions,
				dryRun: values["dry-run"],
				force: values.force,
				journal: values.journal,
				json: values.json,
				verbose: values.verbose,
				verify: !values["no-verify"],
				project: values.project,
				renameSpecifiers,
				workspace: values.workspace,
			});
		},
	},

	{
		name: "similar",
		helpText: cliHelp("similar"),
		options: SIMILAR_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("similar", "<directory>", directory);
			const parsed = toRegistryOptions(SIMILAR_OPTION_DESCRIPTORS, values);
			if (!parsed.ok) {
				logger.error(parsed.message);
				process.exit(1);
			}
			await similarCommand({ directory, ...parsed.value });
		},
	},
	{
		name: "extract-common",
		helpText: cliHelp("extract-common"),
		options: [
			"project",
			"threshold",
			"dry-run",
			"force",
			"journal",
			"json",
			"strict",
			"group",
			"workspace",
			"output",
			"verify",
			"no-verify",
			"skip-same-file",
			"only-related-to",
			"min-lines",
			"skip-directives",
			"name-threshold",
			"same-name-only",
			"skip-wrappers",
		],
		run: async ([directory], values) => {
			requireArg("extract-common", "<directory>", directory);
			const rawThreshold = values.threshold;
			const threshold =
				rawThreshold === undefined ? 0.95 : Number(rawThreshold);
			if (Number.isNaN(threshold) || threshold < 0 || threshold > 1) {
				logger.error("Error: --threshold must be a number between 0.0 and 1.0");
				process.exit(1);
			}
			const group = parseNumericFlag("group", values.group, {
				min: 1,
				integer: true,
			});
			await extractCommonCommand({
				directory,
				project: values.project,
				threshold,
				dryRun: values["dry-run"],
				force: values.force,
				journal: values.journal,
				json: values.json,
				strict: values.strict,
				group,
				workspace: values.workspace,
				output: values.output,
				verify: !values["no-verify"],
				skipSameFile: values["skip-same-file"],
				onlyRelatedTo: values["only-related-to"],
				minLines: values["min-lines"] ? Number(values["min-lines"]) : undefined,
				skipDirectives: values["skip-directives"],
				nameThreshold: values["name-threshold"]
					? Number(values["name-threshold"])
					: undefined,
				sameNameOnly: values["same-name-only"],
				skipWrappers: values["skip-wrappers"],
			});
		},
	},

	{
		name: "extract-component",
		helpText: cliHelp("extract-component"),
		options: ["json", "dry-run", "force", "journal", "verbose", "project"],
		run: async ([file, selector, newFile], values) => {
			if (!(file && selector && newFile)) {
				logger.error(
					"Error: extract-component requires <file>, <selector>, and <new-file> arguments"
				);
				logger.error(`Run '${CLI_NAME} extract-component --help' for usage`);
				process.exit(1);
			}
			await extractComponentCommand({
				file,
				selector,
				newFile,
				json: values.json,
				dryRun: values["dry-run"],
				force: values.force,
				journal: values.journal,
				verbose: values.verbose,
				project: values.project,
			});
		},
	},

	{
		name: "refactor-batch",
		helpText: cliHelp("refactor-batch"),
		options: ["dry-run"],
		run: async ([manifest, ...args], values) => {
			requireArg("refactor-batch", "<manifest.json>", manifest);
			await refactorBatchCommand(manifest, args, values["dry-run"] ?? false);
		},
	},

	{
		name: "test-relocation",
		helpText: cliHelp("test-relocation"),
		options: [
			"project",
			"workspace",
			"verbose",
			"json",
			"fix",
			"dry-run",
			"force",
			"convention-threshold",
		],
		run: async ([directory], values) => {
			requireArg("test-relocation", "<directory>", directory);
			const rawConventionThreshold = values["convention-threshold"];
			const conventionThreshold =
				rawConventionThreshold === undefined
					? undefined
					: Number(rawConventionThreshold);
			if (
				conventionThreshold !== undefined &&
				(Number.isNaN(conventionThreshold) ||
					conventionThreshold < 0 ||
					conventionThreshold > 100)
			) {
				logger.error(
					"Error: --convention-threshold must be between 0.0 and 1.0 or 0 and 100"
				);
				process.exit(1);
			}
			let normalizedThreshold: number | undefined;
			if (conventionThreshold !== undefined) {
				normalizedThreshold =
					conventionThreshold > 1
						? conventionThreshold / 100
						: conventionThreshold;
			}
			try {
				await testRelocationCommand({
					directory,
					project: values.project,
					workspace: values.workspace,
					verbose: values.verbose,
					json: values.json,
					fix: values.fix,
					dryRun: values["dry-run"],
					force: values.force,
					conventionThreshold: normalizedThreshold,
				});
			} catch (error) {
				logger.error(error instanceof Error ? error.message : String(error));
				process.exit(1);
			}
		},
	},

	{
		name: "mock-cleanup",
		helpText: cliHelp("mock-cleanup"),
		options: [
			"project",
			"workspace",
			"json",
			"fix",
			"dry-run",
			"force",
			"verify",
			"no-verify",
		],
		run: async ([directory], values) => {
			requireArg("mock-cleanup", "<directory>", directory);
			try {
				await mockCleanupCommand({
					directory,
					project: values.project,
					workspace: values.workspace,
					json: values.json,
					fix: values.fix,
					dryRun: values["dry-run"],
					force: values.force,
					verify: !values["no-verify"],
				});
			} catch (error) {
				logger.error(error instanceof Error ? error.message : String(error));
				process.exit(1);
			}
		},
	},

	{
		name: "naming",
		helpText: cliHelp("naming"),
		options: [
			"project",
			"workspace",
			"verbose",
			"json",
			"fix",
			"force",
			"dry-run",
			"min-siblings",
			"majority-threshold",
			"case",
			"include-tests",
			"include-ignored",
		],
		run: async ([directory], values) => {
			requireArg("naming", "<directory>", directory);
			const rawMinSiblings = values["min-siblings"];
			const minSiblings =
				rawMinSiblings === undefined ? undefined : Number(rawMinSiblings);
			if (
				minSiblings !== undefined &&
				(!Number.isInteger(minSiblings) || minSiblings < 1)
			) {
				logger.error("Error: --min-siblings must be a positive integer");
				process.exit(1);
			}
			const rawMajorityThreshold = values["majority-threshold"];
			const majorityThreshold =
				rawMajorityThreshold === undefined
					? undefined
					: Number(rawMajorityThreshold);
			if (
				majorityThreshold !== undefined &&
				(Number.isNaN(majorityThreshold) ||
					majorityThreshold < 0 ||
					majorityThreshold > 1)
			) {
				logger.error(
					"Error: --majority-threshold must be a number between 0.0 and 1.0"
				);
				process.exit(1);
			}
			const targetCase = values.case;
			if (
				targetCase !== undefined &&
				!isInDomain(FILENAME_CASING_STYLES, targetCase)
			) {
				logger.error(
					"Error: --case must be 'kebab-case', 'camelCase', 'PascalCase', or 'snake_case'"
				);
				process.exit(1);
			}
			try {
				await namingCommand({
					directory,
					project: values.project,
					workspace: values.workspace,
					verbose: values.verbose,
					json: values.json,
					fix: values.fix,
					force: values.force,
					dryRun: values["dry-run"],
					minSiblings,
					majorityThreshold,
					case: targetCase,
					includeTests: values["include-tests"],
					includeIgnored: values["include-ignored"],
				});
			} catch (error) {
				logger.error(error instanceof Error ? error.message : String(error));
				process.exit(1);
			}
		},
	},

	{
		name: "organise",
		helpText: cliHelp("organise"),
		options: ["project", "json", "verbose", "ignore", "workspace"],
		run: async ([directory], values) => {
			requireArg("organise", "<directory>", directory);
			try {
				await organiseCommand({
					directory,
					project: values.project,
					json: values.json,
					verbose: values.verbose,
					ignore: values.ignore,
					workspace: values.workspace,
				});
			} catch (error) {
				logger.error(error instanceof Error ? error.message : String(error));
				process.exit(1);
			}
		},
	},

	{
		name: "tidy",
		helpText: cliHelp("tidy"),
		options: [
			"project",
			"json",
			"workspace",
			"verbose",
			"experimental",
			"scope",
			"out",
			"fix",
			"dry-run",
			"fix-category",
			"alias-prefer",
			"force",
			"journal",
			"max-changes",
			"fan-out-threshold",
			"fan-in-threshold",
			"export-threshold",
		],
		run: async ([directory], values) => {
			requireArg("tidy", "<directory>", directory);
			try {
				const fixCategories =
					values.fix || values["fix-category"]
						? parseTidyFixCategories(values["fix-category"])
						: undefined;
				const maxChanges = values["max-changes"]
					? Number(values["max-changes"])
					: undefined;
				if (
					maxChanges !== undefined &&
					(!Number.isInteger(maxChanges) || maxChanges < 1)
				) {
					logger.error("Error: --max-changes must be a positive integer");
					process.exit(1);
				}
				const aliasPrefer = values["alias-prefer"];
				if (
					aliasPrefer !== undefined &&
					!isInDomain(PREFER_STRATEGIES, aliasPrefer)
				) {
					logger.error(
						"Error: --alias-prefer must be 'alias', 'relative', or 'shortest'"
					);
					process.exit(1);
				}
				await tidyCommand({
					directory,
					project: values.project,
					json: values.json,
					workspace: values.workspace,
					verbose: values.verbose,
					experimental: values.experimental,
					scope: values.scope,
					out: values.out,
					fix: values.fix,
					dryRun: values["dry-run"],
					fixCategories,
					aliasPrefer,
					force: values.force,
					journal: values.journal,
					maxChanges,
					fanOutThreshold: values["fan-out-threshold"]
						? Number(values["fan-out-threshold"])
						: undefined,
					fanInThreshold: values["fan-in-threshold"]
						? Number(values["fan-in-threshold"])
						: undefined,
					exportThreshold: values["export-threshold"]
						? Number(values["export-threshold"])
						: undefined,
				});
			} catch (error) {
				logger.error(error instanceof Error ? error.message : String(error));
				process.exit(1);
			}
		},
	},

	{
		name: "audit",
		helpText: cliHelp("audit"),
		options: AUDIT_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("audit", "<directory>", directory);
			const parsed = toRegistryOptions(AUDIT_OPTION_DESCRIPTORS, values);
			if (!parsed.ok) {
				logger.error(parsed.message);
				process.exit(1);
			}
			await auditCommand({
				directory,
				...parsed.value,
			});
		},
	},

	{
		name: "unused",
		helpText: cliHelp("unused"),
		options: UNUSED_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("unused", "<directory>", directory);
			const parsed = toRegistryOptions(UNUSED_OPTION_DESCRIPTORS, values);
			if (!parsed.ok) {
				logger.error(parsed.message);
				process.exit(1);
			}
			const { unusedCommand: cmd } = await import("./unused.ts");
			await cmd({ directory, ...parsed.value });
		},
	},
	{
		name: "barrel",
		helpText: cliHelp("barrel"),
		options: BARREL_OPTION_DESCRIPTORS.map(({ name }) => name),
		run: async ([directory], values) => {
			requireArg("barrel", "<directory>", directory);
			const parsed = toRegistryOptions(BARREL_OPTION_DESCRIPTORS, values);
			if (!parsed.ok) {
				logger.error(parsed.message);
				process.exit(1);
			}
			try {
				await barrelCommand({ directory, ...parsed.value });
			} catch (error) {
				logger.error(error instanceof Error ? error.message : String(error));
				process.exit(1);
			}
		},
	},
	{
		name: "inline",
		helpText: cliHelp("inline"),
		options: [
			"dry-run",
			"force",
			"journal",
			"verbose",
			"verify",
			"no-verify",
			"project",
			"json",
		],
		run: async ([barrelFile], values) => {
			requireArg("inline", "<barrel-file>", barrelFile);
			await inlineCommand({
				barrelFile,
				dryRun: values["dry-run"],
				force: values.force,
				journal: values.journal,
				verbose: values.verbose,
				verify: !values["no-verify"],
				project: values.project,
				json: values.json,
			});
		},
	},
];
