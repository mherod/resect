/**
 * Single source of truth for the roster of resect commands.
 *
 * Per-command `CommandSpec` consolidation (#112). resect has three entry points
 * that each historically declared the command set on their own: the CLI registry
 * (`COMMANDS` in `registry.ts`), the MCP server (one `registerTool` call per
 * command in `mcp-server.ts`), and the `resect --help` global command list
 * (previously hand-typed in `cli.ts`). That third list had already drifted —
 * `extract-component` and `inline` were missing from `resect --help` entirely.
 *
 * This module gives the roster one home. Each command's presentation prose lives
 * on its spec:
 *  - `usage` + `summary` render the `resect --help` command list (`cli.ts`).
 *  - `cliHelp` is the full multi-line `resect <cmd> --help` text; `registry.ts`
 *    derives each `COMMANDS` entry's `helpText` from it.
 *  - `mcpDescription` is the dense agent-facing tool description; `mcp-server.ts`
 *    derives each `registerTool` description from it.
 *  - `options`, when present, attaches the zod-free option descriptors that
 *    generate the command's CLI flag/coercion contract during phased migration.
 * `cliHelp` and `mcpDescription` are intentionally DIFFERENT content for
 * different audiences, so they are separate fields — never merged. They are pure
 * strings (no zod, no command-module imports), so this module stays CLI-safe:
 * importing it never pulls zod into the CLI binary (zod is MCP-only).
 *
 * What stays OUT of the spec, by design:
 *  - CLI `run` handlers and positional-argument validation remain in
 *    `registry.ts`; descriptor-migrated option bags are generated separately.
 *  - The MCP `registerTool` zod `inputSchema` + handlers stay in `mcp-server.ts`
 *    (already single-source there) along with the deliberate dirty-worktree
 *    control-flow variation. Both reuse `option-flags.ts` / `option-domains.ts`
 *    / `ALL_TIDY_FIX_CATEGORIES`; none of that is forked here.
 *
 * `command-spec.test.ts` asserts the CLI registry, the MCP tool set, and this
 * roster stay in agreement so the three entry points can never silently drift.
 */

import { bin } from "../../package.json";
import {
	CHANGE_SIGNATURE_OPTIONS,
	CHANGE_SIGNATURE_POSITIONALS,
} from "./change-signature-descriptors.ts";
import {
	AUDIT_OPTION_DESCRIPTORS,
	AUDIT_POSITIONAL_DESCRIPTORS,
	type CommandDescriptor,
} from "./command-descriptor.ts";
import {
	CONVERT_EXPORT_OPTIONS,
	CONVERT_EXPORT_POSITIONALS,
} from "./convert-export-descriptors.ts";
import {
	DELETE_DECLARATION_OPTIONS,
	DELETE_DECLARATION_POSITIONALS,
} from "./delete-declaration-descriptors.ts";
import {
	DEPS_OPTION_DESCRIPTORS,
	DEPS_POSITIONAL_DESCRIPTORS,
	DISCOVER_OPTION_DESCRIPTORS,
	DISCOVER_POSITIONAL_DESCRIPTORS,
	WORKSPACE_OPTION_DESCRIPTORS,
	WORKSPACE_POSITIONAL_DESCRIPTORS,
} from "./directory-descriptors.ts";
import {
	EXTRACT_CONSTANT_OPTIONS,
	EXTRACT_CONSTANT_POSITIONALS,
} from "./extract-constant-descriptors.ts";
import {
	EXTRACT_FUNCTION_OPTIONS,
	EXTRACT_FUNCTION_POSITIONALS,
} from "./extract-function-descriptors.ts";
import {
	EXTRACT_INTERFACE_OPTIONS,
	EXTRACT_INTERFACE_POSITIONALS,
} from "./extract-interface-descriptors.ts";
import {
	EXTRACT_TYPE_OPTIONS,
	EXTRACT_TYPE_POSITIONALS,
} from "./extract-type-descriptors.ts";
import {
	INLINE_CONSTANT_OPTIONS,
	INLINE_CONSTANT_POSITIONALS,
} from "./inline-constant-descriptors.ts";
import {
	INTRODUCE_PARAMETER_OPTIONS,
	INTRODUCE_PARAMETER_POSITIONALS,
} from "./introduce-parameter-descriptors.ts";
import { withWorkspaceRebuildGuidance } from "./mcp-descriptions.ts";
import {
	MOVE_DECLARATION_OPTIONS,
	MOVE_DECLARATION_POSITIONALS,
} from "./move-declaration-descriptors.ts";
import {
	MOVE_OPTION_DESCRIPTORS,
	MOVE_POSITIONAL_DESCRIPTORS,
} from "./move-descriptors.ts";
import {
	MOVE_DIRECTORY_OPTIONS,
	MOVE_DIRECTORY_POSITIONALS,
} from "./move-directory-descriptors.ts";
import { toCliHelpOptions } from "./option-descriptor-help.ts";
import {
	PACKAGE_AUDIT_OPTIONS,
	PACKAGE_AUDIT_POSITIONALS,
} from "./package-audit-descriptors.ts";
import {
	AFFECTED_OPTION_DESCRIPTORS,
	AFFECTED_POSITIONAL_DESCRIPTORS,
	ANALYZE_IMPACT_OPTION_DESCRIPTORS,
	ANALYZE_IMPACT_POSITIONAL_DESCRIPTORS,
	ANALYZE_OPTION_DESCRIPTORS,
	ANALYZE_POSITIONAL_DESCRIPTORS,
	FIND_OPTION_DESCRIPTORS,
	FIND_POSITIONAL_DESCRIPTORS,
} from "./query-descriptors.ts";
import {
	BARREL_OPTION_DESCRIPTORS,
	BARREL_POSITIONAL_DESCRIPTORS,
	SIMILAR_OPTION_DESCRIPTORS,
	SIMILAR_POSITIONAL_DESCRIPTORS,
	UNUSED_OPTION_DESCRIPTORS,
	UNUSED_POSITIONAL_DESCRIPTORS,
} from "./report-descriptors.ts";

/**
 * The invocable CLI program name — the package `bin` key (`resect`), NOT the
 * npm package name (`@mherod/resect`). All `--help`, usage, and arg-error
 * rendering uses this so the printed command matches what users actually type.
 */
export const CLI_NAME: string = Object.keys(bin)[0] ?? "resect";

/** Canonical declaration of one resect command. */
export interface CommandSpec extends CommandDescriptor {
	/** Command name exactly as typed on the CLI and registered as an MCP tool. */
	name: string;
	/**
	 * Argument signature shown after the name in the `resect --help` command
	 * list (e.g. `<file> <oldName> <newName>`). Empty string for none.
	 */
	usage: string;
	/** One-line description shown in the `resect --help` command list. */
	summary: string;
	/**
	 * Full multi-line `resect <name> --help` text shown by the CLI. Sourced into
	 * `registry.ts` as the command's `helpText`.
	 */
	cliHelp: string;
	/**
	 * Dense agent-facing prose shown as the MCP `registerTool` description.
	 * Intentionally different content/audience from {@link cliHelp}.
	 */
	mcpDescription: string;
}

/**
 * The command roster, in `resect --help` presentation order (curated, not the
 * `registry.ts` execution order). `command-spec.test.ts` enforces that the set
 * of names here matches both the CLI registry and the MCP tool set.
 */
export const COMMAND_SPECS: readonly CommandSpec[] = [
	{
		name: "extract-interface",
		usage: "<file> <name> --position <offset> --members <json>",
		summary: "Extract an interface from selected public instance class members",
		options: EXTRACT_INTERFACE_OPTIONS,
		positionals: EXTRACT_INTERFACE_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} extract-interface <file> <name> --position <offset> --members <json> [options]

Select a top-level non-generic class name and an explicit JSON array of public
instance member names. Create a same-file interface and append its implements
entry, preserving member bodies, initializers, comments and existing contracts.

Options:
  --position <offset>  Required zero-based UTF-16 offset inside the class name
  --members <json>     Non-empty JSON array of selected public field/method names
  --dry-run           Preview exact edits without writes or applied history
  --force             Allow a dirty worktree; semantic refusals still apply
  --journal           Record a successful apply for guarded undo
  --verify            Enable before/after project verification (default)
  --no-verify         Disable additional project verification
  --json              Return the structured result
  -p, --project       Select a project directory or tsconfig
  --verbose           Show detailed progress
  --workspace         Unsupported; requires one selected project

Preserves optional/readonly members, parameter contracts and nameable types.
Refuses private/protected/static/accessor/computed/overloaded selections,
generic/inherited/ambient/merged/decorated class contexts, name collisions,
unsupported this-dependent types, unnameable inferred types and stale inputs.
MCP previews by default; CLI/library apply. Existing worktree, verification,
recovery and opt-in history policies remain in force. Force cannot bypass proof.

Examples:
  ${CLI_NAME} extract-interface src/repository.ts Reader --position 13 --members '["id","load"]'
  ${CLI_NAME} extract-interface src/repository.ts Reader --position 13 --members '["load"]' --dry-run --json
`,
		mcpDescription:
			"Extract a same-file named interface from explicitly selected public instance class fields and implemented methods, then append it to the class implements list. Requires file, new name, UTF-16 position inside the class declaration name and a non-empty duplicate-free members array. Preserves source order, optional/readonly modifiers, type references, inferred assignability, bodies, initializers, comments and existing implements entries. Refuses generic, inherited, ambient, merged or decorated class context, private/protected/static/accessor/overloaded/computed selections, unsupported this-dependent signatures, unnameable types, collisions and stale inputs. Returns extractedInterface, exact edits, structured refusals, diagnostics and recovery. MCP defaults dryRun:true and verify:true; CLI/library apply. Uses the shared worktree, recovery, opt-in journal and guarded undo policies; force and disabled optional verification cannot bypass semantic proof.",
	},
	{
		name: "find",
		options: FIND_OPTION_DESCRIPTORS,
		positionals: FIND_POSITIONAL_DESCRIPTORS,
		usage: "<query> -p <project>",
		summary: "Find files and exports by name",
		cliHelp: `
Usage: ${CLI_NAME} find <query> -p <project> [options]

Find files and exports by name within a project.

Arguments:
  query    Name to search for (case-insensitive, partial match)

Options:
${toCliHelpOptions(FIND_OPTION_DESCRIPTORS)}

Output includes:
  • Files matching the query by filename
  • Exports matching the query by name
  • Line numbers for each export

Examples:
  ${CLI_NAME} find Entity -p /path/to/project
  ${CLI_NAME} find User -p . --type export
  ${CLI_NAME} find config -p . --type file --verbose
`,
		mcpDescription:
			"Locate where a symbol or file lives when you know its name but not its path. Searches BOTH filenames and exported symbol names with case-insensitive partial matching (e.g. 'user' matches UserService.ts and `getUserById`). Use this FIRST to turn a name into a concrete file path + line before calling `analyze`, or before a CLI move/rename. Exact matches rank ahead of partial ones. Returns matched file paths plus exports (name, file, line, kind, isType). Read-only.",
	},
	{
		name: "analyze",
		options: ANALYZE_OPTION_DESCRIPTORS,
		positionals: ANALYZE_POSITIONAL_DESCRIPTORS,
		usage: "<file>",
		summary: "Analyze a module's imports, exports, and references",
		cliHelp: `
Usage: ${CLI_NAME} analyze <file> [options]

Analyze a module's imports, exports, and references throughout the codebase.

Arguments:
  file    Path to the file to analyze

Options:
${toCliHelpOptions(ANALYZE_OPTION_DESCRIPTORS)}

Output includes:
  • All exports from the file
  • All imports used by the file
  • All files that reference this module
  • Barrel files that re-export this module
  • Entrypoint classification that suppresses unsafe unused/delete advice

Examples:
  ${CLI_NAME} analyze src/utils/helpers.ts
  ${CLI_NAME} analyze src/components/Button.tsx --verbose
  ${CLI_NAME} analyze hooks/dispatch.ts --entrypoint-globs="hooks/**"
`,
		mcpDescription:
			"Get the full dependency picture of ONE module before you edit, move, rename, or delete it. Reports the file's exports, its imports (with bindings and type-only flags), every file that references it (reverse dependencies — the blast radius of a change), barrel files that re-export it, imports that fail to resolve, and exports that no other file imports. Recognized App Router files and caller-supplied entrypoint globs are treated as externally consumed because static imports cannot observe framework dispatch. Reach for this whenever you need to understand impact or wiring of a specific file; use `find` first if you only know the name. Pass a file, not a directory. Read-only.",
	},
	{
		name: "analyze-impact",
		options: ANALYZE_IMPACT_OPTION_DESCRIPTORS,
		positionals: ANALYZE_IMPACT_POSITIONAL_DESCRIPTORS,
		usage: "<source> <target>",
		summary: "Scout the impact radius of a proposed move/rename",
		cliHelp: `
Usage: ${CLI_NAME} analyze-impact <source> <target> [options]

Scout the impact radius of a proposed move/rename BEFORE mutating anything.
Read-only — safe to call speculatively.

Arguments:
  source    Path to the file you plan to move or rename
  target    Proposed destination path

Options:
${toCliHelpOptions(ANALYZE_IMPACT_OPTION_DESCRIPTORS)}

Output includes:
  • Impacted files (direct + indirect importers)
  • Workspace package boundaries crossed
  • Breaking-risk band (low/medium/high)
  • Dependencies missing from the target package

Examples:
  ${CLI_NAME} analyze-impact src/utils/foo.ts packages/shared/src/foo.ts
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Scout the blast radius of a proposed move/rename BEFORE you mutate anything. Given a source file and a proposed target path, returns the impact radius — impactedFilesCount + impactedFiles (direct + indirect/barrel-chain importers), boundaryCrossedCount with source/target package (workspace boundaries crossed), missingDependencies (external imports of the source absent from the target package, for cross-package moves), and breakingRisk ('low'|'medium'|'high'). Call this speculatively instead of running move/rename and reading the fallout. Strictly read-only — no writes, no worktree gating. NOTE: breakingRisk is not yet scored (always 'low') until #116 lands."
		),
	},
	{
		name: "affected",
		options: AFFECTED_OPTION_DESCRIPTORS,
		positionals: AFFECTED_POSITIONAL_DESCRIPTORS,
		usage: "<files...>",
		summary: "List all files affected by changes to the specified files",
		cliHelp: `
Usage: ${CLI_NAME} affected <files...> [options]

List all files affected by changes to the specified files (transitive importers).
Useful for scoping test or linting blast radius in git hooks.

Arguments:
  files...      One or more file paths that have changed

Options:
${toCliHelpOptions(AFFECTED_OPTION_DESCRIPTORS)}

Output includes:
  • The input files themselves (since they were changed)
  • All files that import them directly or transitively

Examples:
  ${CLI_NAME} affected src/utils/helpers.ts
  ${CLI_NAME} affected src/foo.ts src/bar.ts --json
  ${CLI_NAME} affected src/core.ts --workspace
`,
		mcpDescription:
			"Find the transitive blast radius of changes to a set of files. Returns the files themselves plus all direct and indirect/transitive importers. Useful for CI, testing, and linting pipelines to focus validation only on affected files. Read-only.",
	},
	{
		name: "discover",
		options: DISCOVER_OPTION_DESCRIPTORS,
		positionals: DISCOVER_POSITIONAL_DESCRIPTORS,
		usage: "<directory>",
		summary: "Discover tsconfig files and project structure",
		cliHelp: `
Usage: ${CLI_NAME} discover <directory> [options]

Discover all tsconfig.json files in a directory and understand project structure.

Arguments:
  directory    Path to the project directory to scan

Options:
${toCliHelpOptions(DISCOVER_OPTION_DESCRIPTORS)}

Output includes:
  • All tsconfig.json files found
  • Include/exclude patterns for each config
  • Project references (for solution-style configs)
  • File ownership map (which config controls each file)

Examples:
  ${CLI_NAME} discover .
  ${CLI_NAME} discover /path/to/project --verbose
  ${CLI_NAME} discover . --workspace
`,
		mcpDescription:
			"Map the TypeScript project topology of an unfamiliar repo before doing anything else. Recursively finds every tsconfig.json and reports the root config, total owned file count, and per-config rootDir, solution-style flag, file count, extends chain, project-reference count, and path aliases. Use this to learn how a repo is laid out, where path aliases (e.g. '@/…') point, and which config owns which files — context that `analyze`/`audit` need. For monorepo PACKAGE metadata (entrypoints, published exports) use `workspace` instead. Read-only.",
	},
	{
		name: "workspace",
		options: WORKSPACE_OPTION_DESCRIPTORS,
		positionals: WORKSPACE_POSITIONAL_DESCRIPTORS,
		usage: "<directory>",
		summary: "Discover pnpm/yarn/npm workspace packages",
		cliHelp: `
Usage: ${CLI_NAME} workspace <directory> [options]

Discover pnpm/yarn/npm workspace packages and their structure.

Arguments:
  directory    Path to the workspace root

Options:
${toCliHelpOptions(WORKSPACE_OPTION_DESCRIPTORS)}

Examples:
  ${CLI_NAME} workspace .
  ${CLI_NAME} workspace . --json
  ${CLI_NAME} workspace . --verbose
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Enumerate the packages in a pnpm/yarn/npm monorepo and how each is wired. Reads pnpm-workspace.yaml or the package.json 'workspaces' field, then reports per package: name, main/module/types entrypoints, the 'exports' map, dependencies, detected barrel (index) files, and tsconfig path. Use this in a monorepo to see what packages exist and their public surface before a cross-package move or import. For tsconfig/path-alias topology (including single-package repos) use `discover` instead. Returns an error if the directory is not a workspace root. Read-only."
		),
	},
	{
		name: "deps",
		options: DEPS_OPTION_DESCRIPTORS,
		positionals: DEPS_POSITIONAL_DESCRIPTORS,
		usage: "<directory>",
		summary: "Check and repair workspace consumer dependency contracts",
		cliHelp: `
Usage: ${CLI_NAME} deps <directory> [options]

Check dependency contracts declared by workspace packages. Packages opt in
with package.json#resect.consumerDependencies. Analysis is read-only by default.

Arguments:
  directory    Path to a pnpm, Yarn, or npm workspace

Options:
${toCliHelpOptions(DEPS_OPTION_DESCRIPTORS)}

Safety:
  • Conflicts and malformed policies block all writes
  • Lockfiles refresh through the detected package manager
  • Failed refresh or non-idempotent repair restores every touched file
  • Turbo tasks with ^build do not receive redundant explicit build edges

Examples:
  ${CLI_NAME} deps .
  ${CLI_NAME} deps . --strict --json
  ${CLI_NAME} deps . --fix --dry-run
  ${CLI_NAME} deps . --fix
`,
		mcpDescription:
			"Analyze and optionally repair workspace consumer dependency contracts. Packages declare `resect.consumerDependencies` in package.json; each contract can inherit the provider's dependency section/version, select an explicit section/specifier, and opt into recursive INTERNAL workspace closure. Reports policies, requirements, reason chains, manifest changes, conflicts, policy issues, and missing Turbo build edges. Read-only unless `fix:true` and `dryRun:false`; MCP defaults `dryRun:true`. Repairs require a clean worktree unless `force:true`, refresh the detected package-manager lockfile, verify idempotence, and roll back every touched file on failure.",
	},
	{
		name: "package-audit",
		options: PACKAGE_AUDIT_OPTIONS,
		positionals: PACKAGE_AUDIT_POSITIONALS,
		usage: "<directory>",
		summary: "Trace restricted dependencies from public exports",
		cliHelp: `
Usage: ${CLI_NAME} package-audit <directory> [options]

Trace restrictedDependencies from each public package export. Pass both move
paths to compare the current package with a Resect move plan without writing it.

Options:
${toCliHelpOptions(PACKAGE_AUDIT_OPTIONS)}

Examples:
  ${CLI_NAME} package-audit packages/ui --strict
  ${CLI_NAME} package-audit packages/ui --move-source apps/web/widget.ts --move-target packages/ui/src/widget.ts
  ${CLI_NAME} package-audit packages/ui --node --json
`,
		mcpDescription:
			"Trace restrictedDependencies from each public package export through authored code. Returns import chains, export conditions, and incomplete coverage. Pass moveSource and moveTarget together to compare a proposed move without writes. Static by default. node:true runs built exports in real Node processes and executes package code. Enable it only when explicitly asked to test trusted code.",
	},
	{
		name: "alias",
		usage: "<target> --prefer=<strategy>",
		summary: "Normalize imports to use aliases, relative paths, or shortest",
		cliHelp: `
Usage: ${CLI_NAME} alias <target> --prefer=<strategy> [options]
       ${CLI_NAME} alias <target> --rename-specifier="<from>=<to>" [options]

Normalize import specifiers to use path aliases, relative paths, or the shortest option.
Rewrite exact import specifiers with --rename-specifier for case-only alias moves.

Arguments:
  target    File or directory to process

Options:
  --prefer        Strategy: alias, relative, or shortest (required unless --rename-specifier is used)
  --extensions    File-extension policy: preserve (default) or explicit
  --rename-specifier  Exact specifier rewrite pair: <from>=<to> (repeatable)
  -p, --project   Path to project directory or tsconfig.json
  -n, --dry-run   Preview changes without modifying files
  --json          Emit structured edits as JSON (use with --dry-run)
  --force         Allow operation when git worktree has uncommitted changes
  --journal       Record the applied operation for a later resect undo
  --verify        Enable type checking verification, overriding project config
  --no-verify     Disable type checking verification (enabled by default)
  --verbose       Show detailed changes
  --workspace     Scan across all workspace packages

Strategies:
  alias      Convert to tsconfig path aliases where possible
  relative   Convert to relative paths (./... or ../...)
  shortest   Pick whichever is shorter

Verification:
  By default, runs tsc --noEmit before and after changes to ensure no
  type errors are introduced. Use --no-verify to skip this check.

Examples:
  ${CLI_NAME} alias src --prefer=alias
  ${CLI_NAME} alias src/utils --prefer=relative --dry-run
  ${CLI_NAME} alias src/components/Button.tsx --prefer=shortest
  ${CLI_NAME} alias src --prefer=alias --no-verify
  ${CLI_NAME} alias src --rename-specifier="@utils/Foo=@utils/foo"
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Normalize import specifiers across a file or directory to a chosen style, or redirect a module's importers with `renameSpecifiers`. Strategies: `alias` rewrites relative paths to tsconfig `paths` aliases where available; `relative` rewrites alias paths to `./…` relative paths; `shortest` picks whichever resulting specifier is shorter per import. `renameSpecifiers` accepts repeated `<from>=<to>` strings: it rewrites every exact `<from>` match AND, when `<to>` is a non-relative specifier, every other importer that resolves to the same module (e.g. a sibling's relative `./error` when redirecting `@scope/error`), so a module redirect completes in one pass. Importers reaching the module via a different specifier that cannot be rewritten (relative `<to>`) are reported in `missedEquivalents` rather than silently skipped. Defaults to `dryRun: true`; when `dryRun: false` and `verify: true` (both default) runs `tsc --noEmit` before AND after and returns the diagnostic delta. A dirty worktree is returned as an error unless `force: true`. Returns the strategy used, files processed, import count updated, conflicts, missedEquivalents, the per-change list, and (when verified) the typecheck delta."
		),
	},
	{
		name: "move",
		options: MOVE_OPTION_DESCRIPTORS,
		positionals: MOVE_POSITIONAL_DESCRIPTORS,
		usage: "<source> <target>",
		summary: "Move a module and update all references",
		cliHelp: `
Usage: ${CLI_NAME} move <source> <target> [options]
       ${CLI_NAME} move --batch <moves.json> [options]

Move a TypeScript/JavaScript module to a new location and update all references.

Arguments:
  source    Path to the file to move
  target    Destination path for the file

Options:
  -p, --project     Path to project directory or tsconfig.json
  -n, --dry-run     Preview changes without modifying files
  --json            Emit structured edits as JSON (use with --dry-run)
  --force           Allow operation when git worktree has uncommitted changes
  --journal         Record the applied operation for a later resect undo
  --verify          Enable type checking verification, overriding project config
  --no-verify       Disable type checking verification (enabled by default)
  --verbose         Show detailed information about each change
  --workspace       Scan across all workspace packages
  --batch=PATH      Apply an array of { source, target } moves from a JSON file
                    with one project load, worktree check, and verify gate
  --prefer=STRATEGY Import style for rewritten specifiers: alias, relative, or
                    shortest. Omit to keep each importer's existing style
                    (relative stays relative, aliased stays aliased). Use
                    relative for code run by node --experimental-strip-types,
                    which does not resolve tsconfig paths
  --extensions=POLICY File-extension policy for rewritten specifiers: preserve
                    (default) keeps each importer's convention, explicit emits
                    the target's real extension. Pair with --prefer=relative for
                    node --experimental-strip-types, whose loader cannot resolve
                    an extensionless specifier
  --transform=PATH  Apply declarative AST rewrites from a config (e.g.
                    .resect/transforms.js) to the moved file; verified and
                    rolled back on new type errors. The config is executed as
                    JavaScript with resect's privileges; only use trusted files

Features:
  • Updates all import statements referencing the moved file
  • Preserves each importer's existing specifier style by default
  • Updates barrel file re-exports
  • Handles dynamic imports and require() calls
  • Updates internal imports within the moved file
  • Applies --transform AST rewrites with tsc verify + rollback

Examples:
  ${CLI_NAME} move src/utils/old.ts src/helpers/new.ts
  ${CLI_NAME} move src/components/Button.tsx src/ui/Button.tsx --dry-run
  ${CLI_NAME} move lib/locale.ts lib/i18n/locale.ts --prefer=relative
  ${CLI_NAME} move lib/locale.ts lib/i18n/locale.ts --prefer=relative --extensions=explicit
  ${CLI_NAME} move src/config.ts packages/shared/src/config.ts --transform=.resect/transforms.js
  ${CLI_NAME} move --batch moves.json --dry-run
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Move one TypeScript/JavaScript file, or a batch of source/target pairs, and rewrite every affected import. Batch mode reuses one project graph, checks the worktree once, applies moves sequentially, and runs one before/after typecheck gate. Updates relative and alias specifiers, barrel re-exports, and cross-package imports. Same-package rewrites preserve each importer's existing style unless `prefer` is 'alias', 'relative', or 'shortest'. Defaults to `dryRun: true`. Supply either source+target or batch, never both."
		),
	},
	{
		name: "rename",
		usage: "<file> <oldName> <newName>",
		summary: "Rename an export or a local binding selected by position",
		cliHelp: `
Usage: ${CLI_NAME} rename <file> <oldName> <newName> [options]

Rename an export, propagate its name to consumers, or select a local binding by position.

Arguments:
  file       Path to the source file
  oldName    Current name of the export or selected local binding
  newName    New identifier

Options:
  -p, --project   Path to project directory or tsconfig.json
  --position <offset>  Select a local binding by zero-based UTF-16 offset
  --propagate     Rename unaliased consumers and named re-export chains
  -n, --dry-run   Preview changes without modifying files
  --json          Emit structured edits as JSON (use with --dry-run)
  --force         Allow operation when git worktree has uncommitted changes
  --journal       Record the applied operation for a later resect undo
  --verbose       Show detailed information about each change
  --workspace     Scan across all workspace packages
  --verify        Enable type checking verification, overriding project config
  --no-verify     Disable type checking verification (enabled by default)

Features:
  • Renames the export in the source file
  • Updates all named imports across the codebase
  • Updates barrel file re-exports
  • Preserves import aliases (import { Old as X } → import { New as X })
  • Runs tsc before and after the rename; fails when new type errors appear
  • Handles classes, functions, constants, types, and interfaces

Position mode:
  Select an identifier in a declaration or reference, preserving property keys.
  Supports local variables, destructuring, parameters, functions, classes and types.
  Also supports #private/private class fields and implemented methods; retain #.
  Includes static members and nested closures, preserving unrelated class symbols.
  Refuses captures, exports/imports, public/protected members and ambiguous targets.
  Private members require complete project types; computed/reflection/escaping
  access, accessors, decorators, merging and inherited shapes conservatively refuse.
  The file must belong to the selected project; --workspace is not supported.
  --force and --no-verify never override semantic proof. No-op creates no history.

Propagation mode:
  Renames unaliased imports, their references and named/local re-export chains.
  Preserves explicit aliases (including Old as Old), property keys and type modifiers.
  Select a named declaration or local export list in one configured project.
  Refuses default/re-export roots, captures, collisions and incomplete module coverage.
  Affected namespace/star/dynamic/import-type usage, semantic JavaScript JSDoc,
  module augmentations and unresolved/out-of-project local dependencies refuse
  the whole operation, including with --force.
  Cannot be combined with --position or --workspace. Omit to retain consumer names.

Examples:
  ${CLI_NAME} rename src/components/Button.tsx Button PrimaryButton
  ${CLI_NAME} rename src/utils/api.ts fetchUser getUser --dry-run
  ${CLI_NAME} rename src/types.ts UserDTO User --verbose
  ${CLI_NAME} rename src/types.ts UserDTO User --no-verify
  ${CLI_NAME} rename src/total.ts count amount --position 22 --dry-run --json
  ${CLI_NAME} rename src/api.ts fetchUser getUser --propagate --dry-run --json
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Rename an export and its import references. Set propagate=true to rename unaliased consumer bindings, resolved references and named/local re-export chains in one selected project. Explicit aliases, including same-spelling aliases, retain their local/public names; an explicitly aliased root renames only its public name. Propagation refuses incomplete coverage, unsupported namespace/star/dynamic/import-type usage, unresolved or out-of-project local dependencies, captures and collisions even with force. It cannot be combined with position or workspace. Alternatively provide position (zero-based UTF-16 offset) for one local non-exported binding or private class field/implemented method. Private members include static accesses and nested closures; retain # for hash-private names. Complete project symbol/type proof refuses collisions, computed/reflection/escaping access and unsupported class shapes even with force or verify:false. Position mode preserves unrelated bindings, classes and keys. Omitting both options retains exported-name behavior, preserving consumer bindings and optional workspace scope. Defaults to dryRun:true and verify:true. Applied changes use before/after type checking and rollback; journal is opt-in. A dirty worktree requires force. Returns exact edits, references, refusal codes, recovery status and diagnostic delta."
		),
	},
	{
		name: "convert-export",
		usage: "<file> <oldName> <newName>",
		summary: "Convert a local export between named and default forms",
		options: CONVERT_EXPORT_OPTIONS,
		positionals: CONVERT_EXPORT_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} convert-export <file> <oldName> <newName> [options]

Convert one local export while preserving declaration identity, live bindings,
consumer-local names, explicit barrel APIs, type modifiers and module specifiers.
Exactly one name must be default; the other must be an explicit identifier.

Arguments:
  file       Source file in one configured project
  oldName    Current public export name
  newName    Destination public export name

Options:
${toCliHelpOptions(CONVERT_EXPORT_OPTIONS)}

Supported roots:
  Named functions, named classes and initialized single identifier const declarations.
  Direct exports and local export lists, including explicit public aliases.
  Private declaration names and references remain unchanged; aliases stay live.

Refusals:
  Anonymous/default expressions, export=, imported/re-export roots, mutable or
  destructured declarations, multiple declarators, type-only roots, ambient,
  decorated, merged or overloaded declarations, and duplicate destination exports.
  Affected namespace/star/dynamic/require/mock/import-type consumers, semantic
  JavaScript JSDoc imports, module augmentations and incomplete project coverage.
  Unresolved static bindings and stale source/configuration also refuse all writes.
  --force only relaxes the dirty-worktree guard. Preview creates no history.

Examples:
  ${CLI_NAME} convert-export src/Button.ts Button default --dry-run --json
  ${CLI_NAME} convert-export src/Button.ts default Button --journal
`,
		mcpDescription:
			"Convert one local export between named and default forms. Exactly one of oldName/newName must be default; the other is an explicit identifier export name. Supports named functions/classes and initialized single const declarations, including local export-list aliases. Preserves private declaration identity, live binding behavior, consumer local names, type-only/mixed imports and explicit barrel public names. Refuses unsupported roots, destination conflicts, ambiguous namespace/star/dynamic consumers, unresolved bindings and incomplete/stale project coverage even with force. Select one project; workspace is unsupported. Defaults to dryRun: true and verify: true; journal is opt-in. Returns exact edits, convertedExport, updated references, structured refusals, recovery status and diagnostic delta.",
	},
	{
		name: "delete-declaration",
		usage: "<file> --position <offset>",
		summary: "Delete one explicitly selected unused private declaration",
		options: DELETE_DECLARATION_OPTIONS,
		positionals: DELETE_DECLARATION_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} delete-declaration <file> --position <offset> [options]

Delete one private top-level function with a body, type alias or interface.
Select its name by zero-based UTF-16 position. CLI and library apply by default.

Arguments:
  file       Executable TypeScript module in one configured project

Options:
${toCliHelpOptions(DELETE_DECLARATION_OPTIONS)}

Safety:
  Refuses remaining references, exports, merged/ambient/nested declarations,
  classes, variables, dynamic scope, incomplete typing and incomplete coverage.
  Self references entirely inside the removed declaration disappear with it.
  Package/bin/framework and custom entrypoints remain protected. Out-of-project
  binary shims require coverage and currently refuse. --force only permits a
  dirty worktree; --no-verify never disables the mandatory semantic proof.
  Keeps imports, neighbors and unrelated comments; removes only attached JSDoc.
  Preview reports coverage, references, protection and exact removed text.
  --journal records successful applies; undo preserves later-edit safeguards.

Examples:
  ${CLI_NAME} delete-declaration src/helpers.ts --position 9 --dry-run --json
  ${CLI_NAME} delete-declaration src/types.ts --position 5 --journal
`,
		mcpDescription:
			"Delete one explicitly selected unused private top-level TypeScript function with a body, type alias or interface. Position is a required zero-based UTF-16 offset within its name. Preserves imports, neighbors and unrelated comments; removes only unambiguously attached JSDoc. Remaining references, exports, package/bin/framework/custom entrypoints, unsupported forms and incomplete or stale proof refuse even with force or verify false. Self references entirely inside the removed declaration disappear. One project only; no bulk or whole-file deletion. Returns selectedDeclaration, coverage, references, protection, exact edits and structured refusals. MCP defaults to preview; successful apply may opt into journal and guarded undo.",
	},
	{
		name: "move-directory",
		usage: "<source> <target>",
		summary: "Relocate one source directory through a complete validated plan",
		options: MOVE_DIRECTORY_OPTIONS,
		positionals: MOVE_DIRECTORY_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} move-directory <source> <target> [options]

Relocate a nonempty source-only tree within one TypeScript project and package.
Preserve nested structure and empty child directories. CLI/library apply by default.

Arguments:
  source     Existing source directory
  target     Absent destination, or case-only change of the selected basename

Options:
${toCliHelpOptions(MOVE_DIRECTORY_OPTIONS)}

Safety:
  Validates the complete file map and final references before any writes.
  Refuses target merging, nested roots, symlinks, assets, configs, package or
  project crossings, protected entrypoints and incomplete or stale coverage.
  Workspace expansion and transforms are unsupported. --force only permits a
  dirty worktree; rollback remains disabled for forced dirty operations.
  Uses one verification/recovery transaction and optional history entry.
  Undo restores original paths and bytes, preserving later-edit safeguards.
  Unrecorded files or directories inside the moved tree block undo even with force.

Examples:
  ${CLI_NAME} move-directory src/cart src/domain/cart --dry-run --json
  ${CLI_NAME} move-directory src/cart src/Cart --journal
`,
		mcpDescription:
			"Relocate one nonempty source-only directory within one project and package. Returns a complete file map, empty-directory membership, consolidated final edits and reference coverage. Refuses existing destinations, nested roots, assets/configs/symlinks, cross-package/project moves, protected entrypoints and incomplete or stale proof. Supports a case-only selected basename rename. One shared mutation/verification/recovery transaction and optional journal entry; undo refuses unrecorded tree additions even with force. MCP defaults to preview; set dryRun false to apply. Workspace expansion and transforms are unsupported.",
	},
	{
		name: "move-declaration",
		usage: "<file> <target> --position <offset>",
		summary: "Move selected top-level declarations between modules",
		options: MOVE_DECLARATION_OPTIONS,
		positionals: MOVE_DECLARATION_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} move-declaration <file> <target> --position <offset> [options]

Move a top-level function, type alias or interface to a new or existing module.
Select its name with a zero-based UTF-16 offset. The destination must belong to
the same TypeScript project and package. CLI and library calls apply by default.
Repeat --with-position for every helper or type to move in the same atomic group.

Arguments:
  file       Source module in one configured project
  target     New or existing destination module

Options:
${toCliHelpOptions(MOVE_DECLARATION_OPTIONS)}

Preserves:
  Declaration text, attached documentation, generics and recursive references.
  Required imports, consumer aliases, explicit barrel APIs and unrelated code.
  Literal dynamic imports stay lazy; inline import types retain type-only meaning.
  Embedded relative module paths and emitted extensions keep resolved identity.
  Remaining source references through an import from the destination.
  Preview reports exact edits and creates no files, directories or history.
  Group previews identify required declarations, imports, import-backs and exports.
  Groups preserve source order, comments, mutual recursion and shared value identity.

Safety limits:
  Supports private or directly named-exported functions with bodies and types.
  Groups also support one initialized const helper per statement with inert values.
  Every source-local dependency must be explicitly selected; none move implicitly.
  Additional private helpers stay private unless remaining source references need
  an export and import-back, both shown in the preview.
  Types require explicit type-only dependencies and affected consumers.
  Value moves require inert initialization throughout both eager runtime closures.
  Supports literal JSON import options and import-type resolution-mode attributes.
  Computed module references, unknown attributes and unproven identities refuse.
  Refuses unselected captures, mutable/eager helpers, new cycles, conflicts,
  unsupported consumers, incomplete coverage, unsafe destinations and stale inputs,
  including with --force.
  Default/export-list roots, overloads, merged declarations, classes, members,
  JavaScript, ambient declarations and workspace expansion are unsupported.
  Applied changes are verified by default. --journal records all changed files;
  undo restores prior contents and removes a newly created destination.

Examples:
  ${CLI_NAME} move-declaration src/math.ts src/numbers.ts --position 16 --dry-run --json
  ${CLI_NAME} move-declaration src/types.ts src/model.ts --position 17 --journal
  ${CLI_NAME} move-declaration src/cart.ts src/price.ts --position 120 --with-position 6 --dry-run --json
`,
		mcpDescription:
			"Move a top-level TypeScript function with a body, type alias or interface to a new or existing module in the same project and package. Position is a required zero-based UTF-16 declaration-name offset. Optional additionalPositions explicitly selects other source declarations for one atomic group, including initialized single-binding const helpers with inert values. Every source-local dependency must be selected; missing members return their exact positions without edits. dependencyGroup reports selected/required declarations, dependencies, remaining source references, imports, import-backs and export effects. Additional private helpers remain private unless remaining source references require an export and import-back. Preserves source order, comments, generics, mutual recursion, shared value identity, imported aliases and public consumers. Literal dynamic imports stay lazy and inline import types remain type-only, including proven JSON options and resolution-mode attributes. Types require explicit type-only edges; value source/destination eager closures require inert initialization. Refuses mutable/eager helpers, computed references, unknown attributes, unproven identities, unselected captures, new cycles, conflicts, unsafe paths, unsupported roots/consumers and incomplete or stale coverage even with force. Workspace expansion is unsupported. Defaults to dryRun: true and verify: true; journal is opt-in. Preview creates no files/directories/history. Returns movedDeclaration, createdDestination, exact edits, references, structured refusals, recovery status and diagnostic delta. Undo restores the entire group and removes a newly created destination.",
	},
	{
		name: "extract-function",
		usage: "<file> <name> --start <offset> --end <offset>",
		summary: "Extract selected statements into a typed same-file helper",
		options: EXTRACT_FUNCTION_OPTIONS,
		positionals: EXTRACT_FUNCTION_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} extract-function <file> <name> --start <offset> --end <offset> [options]

Extract complete contiguous const/let declarations and expression statements from
one block inside an ordinary synchronous function in a TypeScript module.
Offsets are zero-based UTF-16; end is exclusive. The selected file needs a valid
type context. CLI and library calls apply by default; MCP previews by default.

Arguments:
  file       TypeScript module in the selected project
  name       Available identifier for the new non-exported helper

Options:
${toCliHelpOptions(EXTRACT_FUNCTION_OPTIONS)}

Preserves:
  Typed stable local inputs, representable generics, shadowing and evaluation order.
  Live module references and zero or one escaping const/let value.
  Exact previews, opt-in journal/undo, verification and existing recovery policy.

Safety limits:
  Refuses partial ranges, conflicts, outer writes, multiple escaping values,
  reassigned inputs, unsafe closures, dynamic scope and unrepresentable types.
  Control flow, directives, var/using, nested functions/classes, async/generators,
  methods, this/super/arguments, JavaScript, global scripts and workspace expansion
  are unsupported. --force never overrides these semantic refusals.
  Changed source, type inputs or project configuration invalidate an apply plan.

Examples:
  ${CLI_NAME} extract-function src/total.ts calculateTotal --start 80 --end 150 --dry-run --json
  ${CLI_NAME} extract-function src/total.ts calculateTotal --start 80 --end 150 --journal
`,
		mcpDescription:
			"Extract complete contiguous const/let declarations and expression statements inside an ordinary synchronous function in a TypeScript module into one non-exported same-file helper. Requires an available name and zero-based UTF-16 start/exclusive-end offsets. Preserves stable typed local inputs, representable generics, shadowing, evaluation order and live module access; returns zero or one escaping binding while preserving const/let. The selected file needs a complete valid type context. Refuses invalid ranges/names, outer writes, multiple outputs, reassigned inputs, unsafe closures, dynamic scope, control flow, var/using, nested functions/classes, async/generators, methods, this/super/arguments, JavaScript, scripts, workspace expansion and stale inputs, even with force. Defaults to dryRun:true and verify:true; journal is opt-in. Returns extractedFunction, exact edits, references, structured refusals, diagnostic delta and recovery status. Undo protects later edits.",
	},
	{
		name: "extract-type",
		usage: "<file> <name> --start <offset> --end <offset>",
		summary: "Name one selected inline type with a private same-file alias",
		options: EXTRACT_TYPE_OPTIONS,
		positionals: EXTRACT_TYPE_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} extract-type <file> <name> --start <offset> --end <offset> [options]

Extract exactly one inline object, union, intersection or function type into a
private alias before its enclosing statement. Replace only the selected occurrence.

Options:
  --start <offset>  Zero-based UTF-16 start of the complete inline type
  --end <offset>    Exclusive UTF-16 end of the complete inline type
  --dry-run        Preview exact edits without writes or applied history
  --force          Allow a dirty worktree; semantic refusals still apply
  --journal        Record a successful apply for guarded undo
  --verify         Enable before/after project verification (default)
  --no-verify      Disable additional project verification
  --json           Return the structured result
  -p, --project    Select a project directory or tsconfig
  --verbose        Show detailed progress
  --workspace      Unsupported; requires one selected project

Preserves exact type text, comments, optional/readonly members, imported bindings
and representable generic constraints. Captured parameters are explicit.
Refuses partial ranges, existing type references, unavailable names, changed
binding identity, invalid typing, ambient/namespace/this-type contexts and
emitDecoratorMetadata projects. Force and --no-verify do not bypass typed proofs.
CLI/library apply by default; MCP previews. Recovery and opt-in undo preserve
the existing worktree policy and protect later edits.

Example:
  ${CLI_NAME} extract-type src/state.ts UserState --start 24 --end 61 --dry-run --json
`,
		mcpDescription:
			"Extract exactly one selected inline TypeScript object, union, intersection or function type into one caller-named private alias in the same file. Requires file, available name and zero-based UTF-16 start/exclusive-end offsets. Preserves original type text/comments, optional/readonly modifiers, signatures, imports and safely captured generic identities/constraints. Refuses partial ranges, existing references, unavailable names, inaccessible or changed bindings, invalid type/declaration contexts, ambient/namespace/this-type and emitDecoratorMetadata contexts, workspace expansion and stale inputs even with force or additional verification disabled. Reports extractedType, captured typeParameters, exact edits, structured refusals, diagnostics and recovery. MCP defaults dryRun:true and verify:true; CLI/library apply. Journal and guarded undo are opt-in.",
	},
	{
		name: "inline-constant",
		usage: "<file> --position <offset>",
		summary: "Inline one local constant into its sole resolved read",
		options: INLINE_CONSTANT_OPTIONS,
		positionals: INLINE_CONSTANT_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} inline-constant <file> --position <offset> [options]

Replace one local const's sole read with its exact primitive initializer and
remove that declaration. Select its declaration or read identifier by position.

Options:
  --position <offset>  Required zero-based UTF-16 identifier offset
  --dry-run        Preview exact edits without writes or history
  --force          Allow a dirty worktree; semantic refusals still apply
  --journal        Record a successful apply for guarded undo
  --verify         Enable before/after project verification (default)
  --no-verify      Disable additional project verification
  --json           Return the structured result
  -p, --project    Select a project directory or tsconfig
  --verbose        Show detailed progress
  --workspace      Unsupported; requires one selected project

Supports closed primitive literals/arithmetic and an adjacent pure return or
single const/let initializer in the same function-owned block. Preserves exact
initializer text, comments, precedence and inferred expression/binding/function
types. Refuses dependency reads, calls, allocations, effects, multiple uses,
writes, type/documentation references, exports, destructuring, declaration lists,
loops, closures, conditional evaluation and intervening statements.
CLI/library apply; MCP previews. Force and --no-verify cannot bypass semantic
proof. Existing barrel inline behavior is unchanged. Journal/undo are opt-in.

Example:
  ${CLI_NAME} inline-constant src/total.ts --position 36 --dry-run --json
`,
		mcpDescription:
			"Inline one explicitly selected local const into its sole resolved runtime read and remove only that declaration. Requires file and a zero-based UTF-16 position inside its declaration or read identifier. Supports closed primitive literals/arithmetic and an immediately adjacent pure return or single const/let initializer in the same function-owned block. Preserves exact initializer text, comments, precedence, unrelated symbols and inferred types. Refuses effects, dependency reads, calls, allocations, multiple or type/documentation references, writes, exported/module-level values, destructuring, declaration lists, loops, closures, conditional evaluation, incomplete typing and stale inputs. Mandatory semantic proof remains enabled with force or optional verification disabled. Returns inlinedConstant, exact edits, structured refusals, diagnostics and recovery. MCP defaults dryRun:true and verify:true; CLI/library apply. Journal and guarded undo are opt-in; barrel inline remains compatible.",
	},
	{
		name: "extract-constant",
		usage: "<file> <name> --start <offset> --end <offset>",
		summary: "Extract one whole expression into a same-block local constant",
		options: EXTRACT_CONSTANT_OPTIONS,
		positionals: EXTRACT_CONSTANT_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} extract-constant <file> <name> --start <offset> --end <offset> [options]

Select one whole return value or one identifier-bound const/let initializer in a
TypeScript block. Insert a local const immediately before that statement and
replace only the selected occurrence, preserving expression text and bindings.

Options:
  --start <offset>  Zero-based UTF-16 start of the complete expression
  --end <offset>    Exclusive UTF-16 end of the complete expression
  --dry-run        Preview exact edits without writes or applied history
  --force          Allow a dirty worktree; semantic refusals still apply
  --journal        Record a successful apply for guarded undo
  --verify         Enable before/after project verification (default)
  --no-verify      Disable additional project verification
  --json           Return the structured result
  -p, --project    Select a project directory or tsconfig
  --verbose        Show detailed progress
  --workspace      Unsupported; requires one selected project

Whole-expression calls retain receiver, order and execution frequency. Explicit
contextual annotations and inferred expression, binding and function types must
remain unchanged. Refuses partial or conditional subexpressions, loop headers,
assignments, updates, await/yield/delete, destructuring, declaration lists,
anonymous function/class naming changes and unprovable typing or bindings.
No all-occurrence replacement, module promotion or export is performed.
CLI/library apply by default; MCP previews. Force and --no-verify cannot bypass
semantic proofs. Dirty/stale guards, recovery and opt-in journal/undo apply.

Example:
  ${CLI_NAME} extract-constant src/total.ts subtotal --start 46 --end 55 --dry-run --json
`,
		mcpDescription:
			"Extract exactly one complete TypeScript return expression or identifier-bound single const/let initializer into a caller-named constant immediately before the statement in the same block. Requires file, available name and zero-based UTF-16 start/exclusive-end offsets. Preserves selected text, imported/local binding identities, whole-expression receiver/order/frequency, contextual typing and inferred expression/binding/function types. Refuses partial or conditional subexpressions, loop headers, assignments, updates, await/yield/delete, destructuring, multiple declarations, anonymous name changes, invalid or unprovable typing, dynamic scope, workspace expansion and stale inputs even with force or additional verification disabled. No all-occurrence replacement or export. Returns extractedConstant, exact edits, structured refusals, diagnostics and recovery status. MCP defaults dryRun:true and verify:true; CLI/library apply. Journal and guarded undo are opt-in.",
	},
	{
		name: "change-signature",
		usage: "<file> --position <offset> --parameters <json>",
		summary: "Change named function parameters and every resolved direct call",
		options: CHANGE_SIGNATURE_OPTIONS,
		positionals: CHANGE_SIGNATURE_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} change-signature <file> --position <offset> --parameters <json> [options]

Rename, reorder, remove unused parameters or append explicitly typed parameters
on one named TypeScript function. Updates all resolved direct calls in the project.
Position is a zero-based UTF-16 offset inside the declaration name.

Arguments:
  file       TypeScript module containing the selected function

Options:
${toCliHelpOptions(CHANGE_SIGNATURE_OPTIONS)}

Mapping:
  Retain original index: {"from":1}; optionally add "name":"label".
  Append: {"name":"flag","type":"boolean","arguments":[
    {"file":"src/caller.ts","position":123,"value":"false"}]}
  Supply exactly one primitive literal for each original callee position.
  New parameters follow retained entries. [] removes only unused parameters.

Safety:
  Named imports, explicit aliases, nested functions and recursion are supported.
  Refuses escaping values, overloads, optional/default/rest/destructured parameters,
  methods, constructors, spread/indirect calls, default/namespace/star consumers,
  capture, missing call values, effects on removal/reorder and invalid type context.
  Reports original calls/count and exact edits. Force never overrides semantic refusal.
  CLI/library apply by default; MCP previews. Supports verification and journal/undo.

Examples:
  ${CLI_NAME} change-signature src/format.ts --position 16 --parameters '[{"from":1},{"from":0}]' --dry-run --json
`,
		mcpDescription:
			"Change a position-selected named TypeScript function's simple required parameters and every resolved direct call in one project. Explicit ordered parameters retain original from indices, optionally rename bindings, omit only unused parameters, or append name/type/arguments with exactly one primitive literal per original file/callee position. Preserves retained types, binding identity and evaluation order. Refuses unsafe effects, incomplete coverage, escaping values, unsupported syntax/consumers, stale inputs and capture even with force. Reports changedSignature, original calls/count, exact edits, refusals and recovery. CLI/library apply by default; MCP defaults dryRun:true and verify:true. Journal/undo is opt-in; workspace expansion is unsupported.",
	},
	{
		name: "introduce-parameter",
		usage: "<file> <name> --start <offset> --end <offset>",
		summary:
			"Turn one constant expression into a typed parameter and update direct calls",
		options: INTRODUCE_PARAMETER_OPTIONS,
		positionals: INTRODUCE_PARAMETER_POSITIONALS,
		cliHelp: `
Usage: ${CLI_NAME} introduce-parameter <file> <name> --start <offset> --end <offset> [options]

Replace exactly one constant expression in a named TypeScript function body with
a new typed parameter. Append its original value to every resolved direct call.
Offsets are zero-based UTF-16; end is exclusive. Duplicate expressions stay unchanged.

Arguments:
  file       TypeScript module in the selected project
  name       Available parameter identifier without binding capture

Options:
${toCliHelpOptions(INTRODUCE_PARAMETER_OPTIONS)}

Supported constants:
  Number, string, boolean, null and bigint literals; plain templates; parentheses.
  Numeric unary +/-, bigint unary -, primitive !, finite numeric + - * / % **,
  string addition, and && || ?? with both operands supported constants.
  At most 65,536 UTF-16 units, 256 evaluated nodes and 64 evaluator levels.

Safety:
  Preserves existing argument order/effects; supports named aliases and recursion.
  Refuses scope reads, calls, allocation, throwing/non-finite results, unsupported
  operators, invalid ranges, class/enum/template/property/type/directive roles,
  capture and stale inputs. Inherits change-signature target and complete-call
  coverage limits. The original and transformed context must typecheck, even with
  --no-verify or --force. CLI/library apply by default; MCP previews. Verification
  and journal/undo retain the shared worktree/recovery policy.
  Workspace expansion is unsupported.

Example:
  ${CLI_NAME} introduce-parameter src/discount.ts rate --start 67 --end 70 --dry-run --json
`,
		mcpDescription:
			"Introduce one typed required parameter from exactly one supported primitive constant expression in a named TypeScript function body and supply its original value at every resolved direct call. Requires file, available name and zero-based UTF-16 start/exclusive-end offsets. Preserves comments, existing argument order/effects and duplicate expressions; supports named aliases, nested functions and recursion. Closed AST evaluation never executes source. Refuses scope/effects/allocation, unsupported operators/roles/targets/calls, capture, invalid typing and stale inputs even with force or additional verification disabled. Limits: 65,536 selected UTF-16 units, 256 constant nodes and 64 evaluator levels. Reports introducedParameter, original calls/count, exact edits, structured refusal, diagnostics and recovery. Defaults dryRun:true and verify:true; journal/undo opt-in. Workspace expansion is unsupported.",
	},
	{
		name: "undo",
		usage: "[operation-id]",
		summary: "Undo the latest or a named journaled refactor",
		cliHelp: `
Usage: ${CLI_NAME} undo [operation-id] [options]

Restore the files recorded before a journaled operation. When no
operation ID is supplied, the latest applied entry is selected.

Arguments:
  operation-id    Optional journal entry ID; defaults to the latest applied entry

Options:
  -p, --project   Path to project directory or tsconfig.json
  -n, --dry-run   Preview the files that would be restored
  --force         Override unrelated or diverged-work safeguards
  --json          Output the structured undo result
  --verify        Enable type checking verification, overriding project config
  --no-verify     Skip the post-undo typecheck

Examples:
  ${CLI_NAME} undo --dry-run
  ${CLI_NAME} undo
  ${CLI_NAME} undo 7b3c2af0-7d8e-4bb8-a8fa-8abfdc73640e
`,
		mcpDescription:
			"Undo the latest or a named operation from `.resect/history.json`. Defaults to `dryRun: true`; set `dryRun: false` to restore recorded files. Refuses unrelated or later edits unless `force: true`. When `verify: true`, runs TypeScript checks before and after restoring files and fails only for newly introduced diagnostics or incomplete verification; a failed check rolls back the attempted undo before the entry is marked undone.",
	},
	{
		name: "similar",
		options: SIMILAR_OPTION_DESCRIPTORS,
		positionals: SIMILAR_POSITIONAL_DESCRIPTORS,
		usage: "<directory>",
		summary: "Find similar or duplicate functions for consolidation",
		cliHelp: `
Usage: ${CLI_NAME} similar <directory> [options]

Scan a project or directory for similar or duplicate top-level functions,
type aliases, and interfaces. Reports candidate groups with similarity score,
file paths, symbol names, and line numbers for consolidation work.

Arguments:
  directory    Path to the project directory to scan

Options:
${toCliHelpOptions(SIMILAR_OPTION_DESCRIPTORS)}

Similarity buckets:
  exact   Identical after normalization (renamed identifiers or literal differences)
  high    ≥85% token overlap
  medium  ≥80% token overlap

Name filtering:
  Uses camelCase token comparison. E.g., makeTempDir and createTempDir
  share tokens "temp" + "dir" and score high, while isShellTool and
  createTempDir share nothing and are filtered out.

Examples:
  ${CLI_NAME} similar src
  ${CLI_NAME} similar . --threshold=0.85
  ${CLI_NAME} similar src --json
  ${CLI_NAME} similar . --workspace
  ${CLI_NAME} similar src --max-groups=20
  ${CLI_NAME} similar src --strict              # fail if duplicates found
  ${CLI_NAME} similar src --name-threshold=0.5  # require similar names
  ${CLI_NAME} similar src --same-name-only      # only identical names
  ${CLI_NAME} similar src --only-related-to=src/utils/helpers.ts
  ${CLI_NAME} similar src --kinds=function      # functions only (previous default)
  ${CLI_NAME} similar src --kinds=type,interface # types and interfaces only
  ${CLI_NAME} similar src --bucket=exact        # only exact duplicates
  ${CLI_NAME} similar src --format=compact      # minimal output for scripting
`,
		mcpDescription:
			"Find duplicate or near-duplicate top-level declarations (functions, type aliases, interfaces) that are candidates for consolidation. Use this to hunt copy-paste code, redundant types, or DRY opportunities across the project. Groups declarations by structural similarity and returns each group with its similarity bucket, score, and members (name, kind, file, line). Tune `threshold` for how alike members must be, and use `sameNameOnly`/`nameThreshold`/`minLines`/`kinds`/`skipSameFile` to narrow noise. Identifies candidates only — it does not merge anything. Read-only.",
	},
	{
		name: "extract-common",
		usage: "<directory>",
		summary: "Extract duplicate functions into shared modules",
		cliHelp: `
Usage: ${CLI_NAME} extract-common <directory> [options]

Extract duplicate functions found by 'similar' into shared modules.
Keeps one canonical copy and replaces all others with imports.

Arguments:
  directory    Path to the project directory to scan

Options:
  --threshold        Minimum similarity score 0.0–1.0 (default: 0.95)
  --group            Target a specific group number (from 'similar' output)
  -o, --output       Write extracted functions to this file (consolidate into one location)
  -n, --dry-run      Preview changes without modifying files
  --force            Allow operation when git worktree has uncommitted changes
  --journal          Record successful extraction for undo (requires a clean Git baseline)
  --verify           Enable type checking verification, overriding project config
  --no-verify        Disable type checking verification (enabled by default)
  --json             Output results as JSON
  --strict           Exit 1 if extractable duplicate groups are found (use with --dry-run for CI)
  --skip-same-file   Skip groups where all functions are in the same file
  --only-related-to  Only process groups related to a file or folder (path or glob)
  --min-lines        Exclude functions with fewer body lines (filters thin wrappers)
  --skip-directives  Skip functions containing compile-time directives
  --skip-wrappers    Skip thin wrapper functions (single return + call expression)
  --name-threshold   Name similarity threshold 0.0–1.0 for filtering groups by function name
  --same-name-only   Only group functions with identical names
  --workspace        Scan across all workspace packages
  -p, --project      Path to project directory or tsconfig.json

Without --output, keeps one canonical copy in place and removes others.
With --output, writes the function to the specified file and removes from all sources.

Examples:
  ${CLI_NAME} extract-common src --dry-run
  ${CLI_NAME} extract-common . --threshold=1.0
  ${CLI_NAME} extract-common src --group=1
  ${CLI_NAME} extract-common src --output=src/shared/utils.ts
  ${CLI_NAME} extract-common src --only-related-to=src/utils/helpers.ts
  ${CLI_NAME} extract-common . --workspace
  ${CLI_NAME} extract-common src --dry-run --json
  ${CLI_NAME} extract-common src --dry-run --strict
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Consolidate duplicate or near-duplicate top-level functions across a project by extracting one canonical copy and removing the rest. Internally runs `similar` to find groups, picks a canonical per group, removes the others, and rewrites their callers' imports to reference the canonical's location (or a shared `output` file when provided). Defaults to `dryRun: true`; the preview includes complete planned `writes` with file paths, create/modify kinds and final contents. When `dryRun: false` and `verify: true` (verification defaults true), runs `tsc --noEmit` before AND after and returns the diagnostic delta in `typecheck`. A dirty worktree is returned as an error unless `force: true`. Returns success flag, total groups extracted, total duplicates removed, modified file list, per-group plan (canonical + removed + all functions), errors, worktree-dirty flag, and (when verified) the typecheck delta. Set `journal: true` to record successful extraction for undo and return `journalEntryId`; every planned write must be recoverable from the same clean Git baseline. Skips groups that would create circular imports."
		),
	},
	{
		name: "refactor-batch",
		usage: "<manifest.json> [--dry-run]",
		summary: "Plan and verify an ordered refactor batch with durable recovery",
		cliHelp: `
Usage: ${CLI_NAME} refactor-batch <manifest.json> [--dry-run]
       ${CLI_NAME} refactor-batch recover <root> <checkpoint>

Plan ordered declaration moves, JSX extractions and named import substitutions.
The JSON manifest contains root, steps and an optional rebuild boolean. Step
paths are relative to root or absolute. Positions and JSX selectors refer to
the proposed source after earlier steps. Apply requires a clean worktree.

Options:
  --dry-run            Return the combined plan without writing
`,
		mcpDescription:
			"Plan an ordered batch of declaration moves, component extractions and named import substitutions. Preview is read-only. Start returns a job ID and continues independently of the request. Poll status for progress and verification. Recovery resumes from a durable checkpoint path; never retry the mutation over an incomplete rollback.",
	},
	{
		name: "extract-component",
		usage: "<file> <selector> <new-file>",
		summary: "Locate a JSX/TSX subtree to extract into a sub-component",
		cliHelp: `
Usage: ${CLI_NAME} extract-component <file> <selector> <new-file> [options]

Extract a JSX/TSX subtree into its own typed sub-component.

Writes the generated module to <new-file>, inserts its import into the source
file, and replaces the extracted span with <NewComponent propA={propA} … />
passing each classified prop, including parent hook values and callbacks.
Hook declarations stay in the parent. Refuses to move hook invocations inside
the selected JSX, even with --force. Also refuses on a dirty worktree (unless
--force) or when a call-site name conflict is detected.
Runs tsc --noEmit before/after and rolls every write
back on any new type error. Use --dry-run to preview the generated module and
complete source rewrite without writing. Add --journal when applying to record
successful extraction for undo from a clean Git baseline.

Arguments:
  file        Path to the source file containing the JSX
  selector    Either a line range (L<start>-<end> or <start>-<end>, 1-based,
              inclusive) or a JSX tag/component name (e.g. Card, div)
  new-file    Destination module the extracted component will live in

Options:
  -n, --dry-run   Preview the generated module and complete source rewrite
  --force         Override the dirty-worktree guard and call-site conflict check
  --journal       Record successful extraction for undo (requires a clean Git baseline)
  --json          Output the result/report as JSON
  --verbose       Show detailed information about each change
  -p, --project   Path to project directory or tsconfig.json

Examples:
  ${CLI_NAME} extract-component src/App.tsx Card src/Card.tsx
  ${CLI_NAME} extract-component src/App.tsx L12-40 src/Panel.tsx --dry-run --json
`,
		mcpDescription:
			"Split a JSX/TSX subtree into its own typed sub-component. Resolves a selector — a line range ('L12-40' or '12-40', 1-based inclusive) or a JSX tag/component name ('Card', 'div') — to exactly ONE JSX node. Returns its kind (element/self-closing/fragment), tag name, character span, line range, and (when the file resolves to a tsconfig project) a `classification`: prop candidates (name + resolved type), including parent hook values, setters and callbacks, and unliftable hooks (hook invocations inside the selected JSX) with a `blocked` flag; `classificationError` is set instead when the type-checker is unavailable. Parent hook declarations remain unchanged. Defaults to `dryRun: true`, returning the located node, `generatedModule` text and complete planned `writes` for both files without writing. When `dryRun: false`, it writes the new module to newFile, inserts its import into the source file, replaces the extracted span with `<NewComponent propA={propA} … />`, then runs `tsc --noEmit` before/after and returns a `result` with success, the writes, modifiedFiles, and the typecheck delta — rolling every write back on any new type error. Set `journal: true` to record successful extraction and return `result.journalEntryId`; every planned write must be recoverable from the same clean Git baseline. Refuses to move selected hook invocations even with `force: true`, to write on a dirty worktree unless forced, or to introduce a call-site name conflict. Errors clearly when nothing matches or the selector is ambiguous (lists candidates so you can narrow with a line range).",
	},
	{
		name: "audit",
		usage: "<directory>",
		summary: "Analyze module health: fan-out, fan-in, cycles",
		options: AUDIT_OPTION_DESCRIPTORS,
		positionals: AUDIT_POSITIONAL_DESCRIPTORS,
		cliHelp: `
Usage: ${CLI_NAME} audit <directory> [options]

Analyze module health metrics: fan-out, fan-in, instability ratios,
and circular dependency detection.

Arguments:
  directory    Path to the project directory to scan

Options:
${toCliHelpOptions(AUDIT_OPTION_DESCRIPTORS)}

Metrics:
  Fan-out       Number of distinct modules a file imports
  Fan-in        Number of distinct files that import a module
  Instability   fan-out / (fan-in + fan-out) — 0 = maximally stable, 1 = maximally unstable

Examples:
  ${CLI_NAME} audit src
  ${CLI_NAME} audit . --json
  ${CLI_NAME} audit . --workspace
  ${CLI_NAME} audit src --fan-out-threshold=8 --export-threshold=5
`,
		mcpDescription:
			"Assess architectural health across a whole project or every sibling package when `workspace: true`, and surface refactoring targets. Builds the import graph and reports: circular dependencies (cycles), files with high fan-out (import too many modules — likely doing too much), files with high fan-in (imported by many — high-blast-radius hubs), and files with large export surfaces. Use this to find god modules, over-coupled files, and dependency cycles, or to answer 'what's the riskiest/most-tangled part of this codebase?'. To drill into one file the audit flags, follow up with `analyze`. Tune thresholds to widen or narrow what gets flagged. Read-only.",
	},
	{
		name: "barrel",
		options: BARREL_OPTION_DESCRIPTORS,
		positionals: BARREL_POSITIONAL_DESCRIPTORS,
		usage: "<directory>",
		summary: "Analyze barrel files: shadowing, wildcards, chains",
		cliHelp: `
Usage: ${CLI_NAME} barrel <directory> [options]

Analyze barrel files (index.ts re-export hubs) and surface problem cases.

Arguments:
  directory    Path to the project directory to scan

Options:
${toCliHelpOptions(BARREL_OPTION_DESCRIPTORS)}

Findings:
  Sub-path export shadowing — files reachable through a barrel that ALSO have a
    dedicated package "exports" sub-path entry; consumers should prefer the
    sub-path specifier (e.g. @scope/utils/cn), not the package root barrel.
  Wildcard re-exports — barrels using \`export * from\` that obscure the surface.
  Barrel chains — barrels that re-export other barrels.
  Unused barrels — barrel files no other file imports.

Examples:
  ${CLI_NAME} barrel src
  ${CLI_NAME} barrel . --json
  ${CLI_NAME} barrel . --workspace
`,
		mcpDescription:
			'Analyze barrel files (index.ts re-export hubs) and surface problem cases for consumers. The headline finding is sub-path export shadowing (issue #93): files reachable through a barrel that ALSO have a dedicated package `exports` sub-path entry (e.g. `"./cn"`) — consumers should import via the sub-path specifier (`@scope/utils/cn`), NOT the package root barrel, and a cross-package `move` should target that sub-path. Also reports: wildcard re-exports (`export * from`) that obscure a package\'s public surface, barrel chains (barrels re-exporting other barrels), and unused barrels (no importers). Per barrel it returns entry counts by kind (wildcard/named/namespace), distinct source-module count, and consumer count. Workspace-aware (set `workspace:true` to span every package). Read-only.',
	},
	{
		name: "inline",
		usage: "<barrel-file>",
		summary: "Inline a re-export barrel into its importers",
		cliHelp: `
Usage: ${CLI_NAME} inline <barrel-file> [options]

Inline a pure re-export barrel: rewrite all importers to import directly
from the canonical source(s), removing the barrel indirection at call sites.
The barrel file itself is left in place (use 'unused' to identify it for removal).

Arguments:
  barrel-file    Path to the barrel file to inline

Options:
  -n, --dry-run   Preview changes without modifying files
  --force         Allow operation when git worktree has uncommitted changes
  --journal       Record the applied operation for a later resect undo
  --verify        Enable type checking verification, overriding project config
  --no-verify     Disable type checking verification (enabled by default)
  --verbose       Show detailed information about each change
  --json          Output results as JSON
  -p, --project   Path to project directory or tsconfig.json

Requirements:
  The barrel file must be a "pure re-export barrel" — every top-level statement
  must be an \`export … from "…"\` statement. Any local declarations, imports, or
  bare exports without a 'from' clause cause the command to abort.

Limitations (v1):
  • Namespace imports (\`import * as x\`) of the barrel are skipped with a warning.
  • Dynamic imports and require() are skipped with a warning.
  • Multi-source barrels (re-exports from >1 canonical source) are skipped with a warning.

Examples:
  ${CLI_NAME} inline src/shared/index.ts
  ${CLI_NAME} inline src/utils/barrel.ts --dry-run
  ${CLI_NAME} inline src/api/index.ts --no-verify
`,
		mcpDescription: withWorkspaceRebuildGuidance(
			"Inline a pure re-export barrel: rewrite all importers to import directly from the canonical source(s), removing the barrel indirection at call sites. The barrel file itself is left in place. The barrel must be a 'pure re-export barrel' — every top-level statement must be an `export … from '…'` statement. Namespace imports (`import * as x`), dynamic imports, and multi-source barrels (re-exports from >1 canonical source) are skipped with a warning. Defaults to `dryRun: true` so callers preview the change first; when `dryRun: false` and `verify: true` (both default) runs `tsc --noEmit` before AND after and returns the diagnostic delta. A dirty worktree is returned as an error unless `force: true`. Set `journal: true` to record the applied operation for a later resect undo."
		),
	},
	{
		name: "unused",
		options: UNUSED_OPTION_DESCRIPTORS,
		positionals: UNUSED_POSITIONAL_DESCRIPTORS,
		usage: "<directory>",
		summary: "Find exports never imported by other files",
		cliHelp: `
Usage: ${CLI_NAME} unused <directory> [options]

Find exports and files that are never imported by any other file in the project.

Arguments:
  directory    Path to the project directory to scan

Options:
${toCliHelpOptions(UNUSED_OPTION_DESCRIPTORS)}

Recognized Next.js App Router code entrypoints are excluded automatically.

Examples:
  ${CLI_NAME} unused src
  ${CLI_NAME} unused . --json
  ${CLI_NAME} unused src --ignore="*.test.ts"
  ${CLI_NAME} unused packages/provider --workspace
  ${CLI_NAME} unused src --entrypoint-globs="hooks/**"
  ${CLI_NAME} unused src --entrypoint-globs="hooks/**" --entrypoint-globs="scripts/*.ts"
`,
		mcpDescription:
			"Find exports that no OTHER file in the project imports, plus exported files with no external usage. A per-export hit is a DE-EXPORT signal, not automatically a DELETE signal: each entry carries `internalUsage`/`internalRefCount` telling you whether the symbol is still referenced WITHIN its own file. `internalUsage:false` (`internalRefCount:0`) means referenced nowhere — safe to delete; `internalUsage:true` means only the `export` keyword is redundant — deleting the symbol would break its own module, so just drop the `export`. `orphanFiles` lists files with exports but zero external importers, excluding package entrypoints. Recognized App Router code entrypoints and caller-supplied entrypoint globs are omitted from unused/dead verdicts and reported in `excludedEntrypointFiles`, because static imports cannot observe framework dispatch. Aliased imports (`import { a as b }`) count as cross-file usage; whole-module imports (`import *`, `export *`, dynamic `import()`, `require()`) mark every export of that module as used. Usage is counted across ALL tsconfigs discovered in the project (the scanned set is returned as `scannedConfigs`/`scannedFileCount`), so an export consumed only by a sibling config (e.g. `scripts/` on `tsconfig.scripts.json`) is not falsely reported dead. The `ignore` glob suppresses files only as reported candidates — ignored files (e.g. tests) still count as usage sources, so a test-only export is not reported dead. Returns total export/file counts, `deadCount`, `internalOnlyCount`, `orphanFiles`, `excludedEntrypointFiles`, `scannedConfigs`, `scannedFileCount`, and the unused list. Read-only.",
	},
	{
		name: "mock-cleanup",
		usage: "<directory>",
		summary: "Find orphan keys in mock factories",
		cliHelp: `
Usage: ${CLI_NAME} mock-cleanup <directory> [options]

Find mock factory keys that no longer exist as exports on the mocked module.

Arguments:
  directory    Path to the project directory to scan

Options:
  -p, --project Path to project directory or tsconfig.json
  --workspace   Check sibling exports and disclose incomplete coverage
  --json        Output results as JSON
  --fix         Remove orphan factory keys and run type checking
  -n, --dry-run Preview even when --fix is set
  --force       Allow single-project fixes on a dirty worktree
  --verify      Enable type checking verification, overriding project config
  --no-verify   Skip single-project verification (not recommended)

Examples:
  ${CLI_NAME} mock-cleanup src
  ${CLI_NAME} mock-cleanup src --json
  ${CLI_NAME} mock-cleanup src --fix
  ${CLI_NAME} mock-cleanup packages/ui --workspace --fix --dry-run
`,
		mcpDescription:
			"Detect orphan keys in jest.mock, vi.mock, vitest.mock, and bun:test mock.module object-literal factories. Defaults to dryRun=true and reports keys whose names are no longer exports on the mocked module, plus skipped factories such as spread or computed shapes. When dryRun=false, removes only those orphan keys, leaves the mock call in place even if the factory becomes empty, runs tsc before/after by default, and rolls back on typecheck regression. Set workspace=true to check sibling exports within the requested directory. Workspace fixes require complete target evidence, a clean worktree and successful per-config verification. Mutating.",
	},
	{
		name: "test-relocation",
		usage: "<directory>",
		summary: "Find stranded or misnamed test files",
		cliHelp: `
Usage: ${CLI_NAME} test-relocation <directory> [options]

Find stranded or misnamed test files from their imports-under-test.

Arguments:
  directory    Path to the project directory to scan

Options:
  -p, --project              Path to project directory or tsconfig.json
  --workspace                Scan across all workspace packages
  --verbose                  Show detailed information about each change
  --json                    Output results as JSON
  --fix                     Move tests via the existing move pipeline
  -n, --dry-run             Preview even when --fix is set
  --force                   Allow --fix when the git worktree is dirty
  --convention-threshold    Required __tests__ majority 0.0-1.0 or 0-100 (default: 0.7)

Examples:
  ${CLI_NAME} test-relocation src
  ${CLI_NAME} test-relocation src --json
  ${CLI_NAME} test-relocation src --fix
`,
		mcpDescription:
			"Find test files whose imports indicate they are stranded away from their subject module or misnamed relative to the subject they import. Defaults to dryRun=true and returns suggested moves. When dryRun=false, moves each test through the existing move pipeline, then runs one closing typecheck and rolls back on regression. Mutating.",
	},
	{
		name: "naming",
		usage: "<directory>",
		summary: "Audit per-directory filename casing",
		cliHelp: `
Usage: ${CLI_NAME} naming <directory> [options]

Audit per-directory filename casing conventions or enforce an explicit target.

Arguments:
  directory    Path to the project directory to scan

Options:
  -p, --project          Path to project directory or tsconfig.json
  --verbose              Show detailed information about each change
  --json                  Output results as JSON
  --workspace             Scan across workspace packages
  --min-siblings          Minimum files in a directory before auditing (default: 3)
  --majority-threshold    Required casing majority 0.0-1.0 (default: 0.6)
  --case=STYLE            Require kebab-case, camelCase, PascalCase, or snake_case
  --include-tests         Include *.test.* and *.spec.* files
  --include-ignored       Analyse git-ignored files too. Off by default: a
                          gitignored build directory is not a naming convention
                          anyone maintains
  --fix                   Rename flagged files to their suggested names
  -n, --dry-run           Preview planned renames without writing files
  --force                 Allow --fix when the git worktree is dirty

Examples:
  ${CLI_NAME} naming src
  ${CLI_NAME} naming src --json
  ${CLI_NAME} naming src --majority-threshold=0.8
  ${CLI_NAME} naming src --case=kebab-case
  ${CLI_NAME} naming src --fix --dry-run
  ${CLI_NAME} naming src --fix
`,
		mcpDescription:
			"Audit filename casing conventions using either per-directory majority or an explicit `case` target across camelCase, PascalCase, kebab-case, and snake_case. An explicit target reports every mismatched file and ignores `majorityThreshold`. Returns suggested filenames plus confidence. When fix=true and dryRun=false, applies safe case-only renames via the move pipeline, updates imports, runs a closing tsc --noEmit gate, and rolls back on new type errors. Mutating when fix=true and dryRun=false; read-only otherwise.",
	},
	{
		name: "organise",
		usage: "<directory>",
		summary: "Audit folder organisation and basename collisions",
		cliHelp: `
Usage: ${CLI_NAME} organise <directory> [options]

Audit folder organisation: detect non-test files that live outside their
primary importer cluster and identify basename collisions between files that
export same-named symbols with divergent signatures.

Arguments:
  directory    Path to the project directory to scan

Options:
  -p, --project Path to project directory or tsconfig.json
  --workspace   Use sibling evidence and report package coverage for this directory
  --json        Output results as JSON
  --ignore      Glob pattern to exclude files (e.g. "*.generated.ts")
  --verbose     Show detailed output

Findings:
  Misplaced files — files whose only importers are in a single subdirectory
    but the file itself lives outside that cluster.
  Basename collisions — files sharing a basename that export same-named
    symbols with structurally different signatures.

Examples:
  ${CLI_NAME} organise src
  ${CLI_NAME} organise src --json
  ${CLI_NAME} organise packages/ui --workspace --json
  ${CLI_NAME} organise src --ignore="*.generated.ts"
`,
		mcpDescription:
			"Audit folder organisation: detect non-test source files whose entire importer set lives within a single subdirectory elsewhere (misplaced files) and identify basename collisions between files that export same-named symbols with divergent type signatures. Set workspace=true for package-local findings with sibling context and explicit coverage. Read-only.",
	},
	{
		name: "tidy",
		usage: "<directory>",
		summary: "Compose unused, similar, and audit reports",
		cliHelp: `
Usage: ${CLI_NAME} tidy <directory> --experimental [options]

Run a structural tidyup report by composing unused, similar, and audit.

Arguments:
  directory    Path to the project directory to scan

Options:
  -p, --project          Path to project directory or tsconfig.json
  --experimental         Required in 1.x to opt into the unstable tidy schema
  --json                 Output results as JSON
  --scope                Only show findings whose source file is under this path
  --out                  Write the report to a file instead of stdout
  --workspace            Scan across all workspace packages where supported
  --fix                  Apply safe fixes (dead-exports, alias-normalisation)
  --fix=<categories>     Apply comma-separated tidy fix categories
  --fix-category=<name>  Apply one tidy fix category (repeatable)
  -n, --dry-run         Plan selected fixes and emit their diffs without writing
  --alias-prefer=<s>     Alias-normalisation strategy: alias, relative, or shortest
  --max-changes          Abort --fix when planned changes exceed this limit (default: 50)
  --force                Allow --fix when the git worktree is dirty
  --journal              Record the applied fix batch for a later resect undo
  --verbose              Show extra operational messages
  --fan-out-threshold    Flag files with more than N imports
  --fan-in-threshold     Flag files with more than N consumers
  --export-threshold     Flag files with more than N exports

Examples:
  ${CLI_NAME} tidy src --experimental
  ${CLI_NAME} tidy src --experimental --json
  ${CLI_NAME} tidy src --experimental --fix
  ${CLI_NAME} tidy src --experimental --fix --dry-run
  ${CLI_NAME} tidy src --experimental --fix=dead-exports
  ${CLI_NAME} tidy src --experimental --fix=alias-normalisation --alias-prefer=relative
  ${CLI_NAME} tidy src --experimental --scope src/core
  ${CLI_NAME} tidy src --experimental --out tidy-report.json --json
`,
		mcpDescription:
			"Run the experimental tidy orchestrator over a TypeScript project. Composes the existing unused, similar, and audit analyses into one versioned grouped report with per-category findings and a summary. Defaults to dryRun:true. When dryRun:false, applies safe fixes, refuses a dirty worktree unless force:true, runs type checking after the batch, and rolls back on new errors or incomplete verification.",
	},
];

/** Set of all command names for fast membership and parity checks. */
export const COMMAND_NAMES: ReadonlySet<string> = new Set(
	COMMAND_SPECS.map((spec) => spec.name)
);

/** Spec lookup by command name. */
const SPEC_BY_NAME: ReadonlyMap<string, CommandSpec> = new Map(
	COMMAND_SPECS.map((spec) => [spec.name, spec])
);

/** Resolve a command's full spec by name, throwing on an unknown command. */
export function commandSpec(commandName: string): CommandSpec {
	const spec = SPEC_BY_NAME.get(commandName);
	if (!spec) {
		throw new Error(`Unknown command spec: ${commandName}`);
	}
	return spec;
}

/**
 * Build a CommandSpec prose accessor. `cliHelp` and `mcpDescription` share the
 * exact same lookup shape, so they derive from one factory rather than two twin
 * one-line functions (which `resect similar` rightly flags as duplicates).
 */
const specProse =
	(field: "cliHelp" | "mcpDescription") =>
	(commandName: string): string =>
		commandSpec(commandName)[field];

/** The full multi-line CLI `--help` text for a command (`registry.ts` helpText). */
export const cliHelp = specProse("cliHelp");

/** The dense agent-facing MCP tool description for a command. */
export const mcpDescription = specProse("mcpDescription");

/** The left column (`name` + ` ` + `usage`) for a spec's help row. */
function helpSignature(spec: CommandSpec): string {
	return spec.usage ? `${spec.name} ${spec.usage}` : spec.name;
}

/**
 * Render the `Commands:` block of `resect --help` from {@link COMMAND_SPECS},
 * aligning summaries into a single padded column. Two-space indented to match
 * the surrounding help layout.
 */
export function formatCommandList(
	specs: readonly CommandSpec[] = COMMAND_SPECS
): string {
	const columnWidth =
		Math.max(...specs.map((spec) => helpSignature(spec).length)) + 2;
	return specs
		.map(
			(spec) => `  ${helpSignature(spec).padEnd(columnWidth)}${spec.summary}`
		)
		.join("\n");
}
