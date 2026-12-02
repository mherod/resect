import path from "node:path";
import { logger } from "../cli-logger.ts";
import { mapConcurrent } from "../core/concurrency.ts";
import {
	loadResectConfig,
	type ResectConfigDefaults,
	resolveResectConfig,
} from "../core/project-config.ts";
import { matchesRelatedPath } from "../core/similarity.ts";
import {
	discoverProject,
	type ProjectDiscovery,
	type TsConfigInfo,
} from "../core/tsconfig-discovery.ts";
import {
	discoverWorkspace,
	filterToWorkspaceBoundary,
} from "../core/workspace.ts";
import type { ReadOnlyCommandOptions } from "../types/commands.ts";

export interface DiscoverOptions extends ReadOnlyCommandOptions {
	directory: string;
	onlyRelatedTo?: string;
}

/**
 * Serialize a project discovery to the stable JSON report shape (#141).
 *
 * Shared by the CLI `--json` branch and the MCP `discover` tool so both
 * surfaces emit one model rather than maintaining separate payloads.
 */
export function discoveryReportToJson(
	discovery: ProjectDiscovery,
	baseDir: string
): Record<string, unknown> {
	return {
		rootConfig: discovery.rootConfig
			? path.relative(baseDir, discovery.rootConfig.path)
			: null,
		totalFiles: discovery.fileOwnership.size,
		fileOwnership: Object.fromEntries(
			[...discovery.fileOwnership].map(([file, config]) => [
				path.relative(baseDir, file),
				path.relative(baseDir, config.path),
			])
		),
		configs: discovery.configs.map((config) => ({
			path: path.relative(baseDir, config.path),
			rootDir: path.relative(baseDir, config.rootDir) || ".",
			isSolution: config.isSolution,
			fileCount: config.files.length,
			extends: config.extends ? path.relative(baseDir, config.extends) : null,
			references: config.references.length,
			referencePaths: config.references.map((reference) =>
				path.relative(baseDir, reference.path)
			),
			include: config.include,
			exclude: config.exclude,
			pathAliases: Object.fromEntries(config.pathAliases),
		})),
	};
}

export interface DiscoverProjectResult {
	directory: string;
	workspaceRoot: string | null;
	discoveries: Array<{
		name?: string;
		path: string;
		discovery: ProjectDiscovery;
	}>;
}

/** Shared project discovery; filtering never mutates cached ownership maps. */
export async function discoverProjects(
	options: DiscoverOptions
): Promise<DiscoverProjectResult> {
	const directory = path.resolve(options.directory);
	const workspace = options.workspace
		? await discoverWorkspace(directory)
		: null;
	if (options.workspace && (!workspace || workspace.packages.length === 0)) {
		throw new Error("No workspace packages found.");
	}
	if (
		workspace &&
		filterToWorkspaceBoundary([directory], workspace.root).length === 0
	) {
		throw new Error(`Directory is outside workspace root: ${workspace.root}`);
	}
	const discoveries: DiscoverProjectResult["discoveries"] = workspace
		? (
				await mapConcurrent(
					workspace.packages,
					async (pkg) => ({
						name: pkg.name,
						path: pkg.path,
						discovery: discoverProject(pkg.path),
					}),
					{ onError: () => null }
				)
			).filter((entry): entry is NonNullable<typeof entry> => entry !== null)
		: [{ path: directory, discovery: discoverProject(directory) }];
	const { onlyRelatedTo } = options;
	return {
		directory,
		workspaceRoot: workspace?.root ?? null,
		discoveries: discoveries.map((entry) => ({
			...entry,
			discovery: {
				...entry.discovery,
				fileOwnership: new Map(
					[...entry.discovery.fileOwnership].filter(
						([file]) =>
							(!workspace ||
								filterToWorkspaceBoundary([file], workspace.root).length > 0) &&
							(!onlyRelatedTo || matchesRelatedPath(file, onlyRelatedTo))
					)
				),
			},
		})),
	};
}

async function serializeDiscovery(
	result: DiscoverProjectResult
): Promise<Record<string, unknown>> {
	const loaded = await loadResectConfig(result.directory);
	const resectConfig = loaded
		? {
				path: path.relative(result.directory, loaded.path),
				defaults: resolveResectConfig(loaded, ""),
				commands: Object.fromEntries(
					Object.keys(loaded.config.commands ?? {})
						.sort()
						.map((command) => [command, resolveResectConfig(loaded, command)])
				),
			}
		: null;
	if (result.workspaceRoot) {
		return {
			workspaceRoot:
				path.relative(result.directory, result.workspaceRoot) || ".",
			packages: result.discoveries.map((entry) => ({
				name: entry.name,
				path: path.relative(result.directory, entry.path),
				...discoveryReportToJson(entry.discovery, result.directory),
			})),
			resectConfig,
		};
	}
	const first = result.discoveries[0];
	if (!first) {
		throw new Error("Project discovery returned no scope");
	}
	return {
		...discoveryReportToJson(first.discovery, result.directory),
		resectConfig,
	};
}

export async function discoverProjectReport(
	options: DiscoverOptions
): Promise<Record<string, unknown>> {
	return serializeDiscovery(await discoverProjects(options));
}

export async function discoverCommand(options: DiscoverOptions): Promise<void> {
	const result = await discoverProjects(options);
	if (options.json) {
		logger.json(await serializeDiscovery(result));
		return;
	}
	await printResectConfig(result.directory);
	logger.info(
		result.workspaceRoot
			? `\n🔍 Discovering tsconfig files across ${result.discoveries.length} workspace package(s)\n`
			: `\n🔍 Discovering tsconfig files in ${result.directory}\n`
	);
	for (const entry of result.discoveries) {
		if (entry.name) {
			logger.info(
				`📦 ${entry.name} (${path.relative(result.directory, entry.path)})`
			);
		}
		printDiscovery(entry.discovery, result.directory, options.verbose);
	}
}

async function printResectConfig(baseDir: string): Promise<void> {
	const loaded = await loadResectConfig(baseDir);
	if (!loaded) {
		logger.info("⚙️  Resect config: none (built-in defaults)\n");
		return;
	}

	const relativePath =
		path.relative(baseDir, loaded.path) || path.basename(loaded.path);
	logger.info(`⚙️  Resect config: ${relativePath}`);
	logger.info(
		`   Global: ${formatResectDefaults(resolveResectConfig(loaded, ""))}`
	);

	const commands = Object.keys(loaded.config.commands ?? {}).sort();
	for (const command of commands) {
		logger.info(
			`   ${command}: ${formatResectDefaults(resolveResectConfig(loaded, command))}`
		);
	}
	logger.empty();
}

function formatResectDefaults(defaults: ResectConfigDefaults): string {
	return [
		`prefer=${defaults.prefer ?? "<built-in>"}`,
		`ignore=${defaults.ignore ?? "<built-in>"}`,
		`verify=${defaults.verify ?? "<built-in>"}`,
		`transformConfigPath=${defaults.transformConfigPath ?? "<built-in>"}`,
	].join(", ");
}

function printDiscovery(
	discovery: ProjectDiscovery,
	baseDir: string,
	verbose?: boolean
): void {
	const { configs, fileOwnership, rootConfig } = discovery;

	if (configs.length === 0) {
		logger.info("   No tsconfig.json files found.\n");
		return;
	}

	// Summary
	logger.info(`📦 Found ${configs.length} tsconfig file(s)\n`);

	// Root/solution config
	if (rootConfig) {
		const relativePath = path.relative(baseDir, rootConfig.path);
		logger.info(`🏠 Root config: ${relativePath}`);
		if (rootConfig.isSolution) {
			logger.info("   (solution-style with project references)");
		}
		logger.empty();
	}

	// List each config
	for (const config of configs) {
		printConfigInfo(config, baseDir, verbose);
	}

	// File ownership stats
	const totalFiles = fileOwnership.size;
	logger.info(`\n📊 Total files tracked: ${totalFiles}`);

	if (verbose) {
		// Group files by owning config
		const filesByConfig = new Map<string, string[]>();
		for (const [file, config] of fileOwnership) {
			const existing = filesByConfig.get(config.path) ?? [];
			existing.push(file);
			filesByConfig.set(config.path, existing);
		}

		logger.info("\n📁 Files by config:");
		for (const [configPath, files] of filesByConfig) {
			const relativePath = path.relative(baseDir, configPath);
			logger.info(`\n   ${relativePath} (${files.length} files)`);
			if (files.length <= 10) {
				for (const file of files) {
					logger.info(`      ${path.relative(baseDir, file)}`);
				}
			} else {
				// Show first 5 and last 5
				for (const file of files.slice(0, 5)) {
					logger.info(`      ${path.relative(baseDir, file)}`);
				}
				logger.info(`      ... ${files.length - 10} more ...`);
				for (const file of files.slice(-5)) {
					logger.info(`      ${path.relative(baseDir, file)}`);
				}
			}
		}
	}

	logger.empty();
}

function printConfigInfo(
	config: TsConfigInfo,
	baseDir: string,
	verbose?: boolean
): void {
	const relativePath = path.relative(baseDir, config.path);

	logger.info(`📄 ${relativePath}`);
	logger.info(`   Root: ${path.relative(baseDir, config.rootDir) || "."}`);

	if (config.isSolution) {
		logger.info("   Type: Solution (project references only)");
	} else {
		logger.info(`   Files: ${config.files.length}`);
	}

	if (config.extends) {
		const extendsRel = path.relative(baseDir, config.extends);
		logger.info(`   Extends: ${extendsRel}`);
	}

	if (config.references.length > 0) {
		logger.info(`   References: ${config.references.length}`);
		if (verbose) {
			for (const ref of config.references) {
				const refRel = path.relative(baseDir, ref.path);
				logger.info(`      → ${refRel}`);
			}
		}
	}

	if (verbose) {
		if (config.include.length > 0) {
			logger.info(`   Include: ${config.include.join(", ")}`);
		}
		if (config.exclude.length > 0) {
			logger.info(`   Exclude: ${config.exclude.join(", ")}`);
		}

		// Path aliases
		if (config.pathAliases.size > 0) {
			logger.info("   Path aliases:");
			for (const [alias, paths] of config.pathAliases) {
				logger.info(`      ${alias} → ${paths.join(", ")}`);
			}
		}
	}

	logger.empty();
}
