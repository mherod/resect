# Core Engine Guide

Scope: `src/core/**` and shared types under `src/types/**`. See [`../../CLAUDE.md`](../../CLAUDE.md) for repository workflows and [`../commands/CLAUDE.md`](../commands/CLAUDE.md) for command behavior.

## Runtime and module map

Use Bun for runtime file I/O. Prefer `Bun.file()` for files; `Bun.file().exists()` returns false for directories, so use `node:fs/promises` `stat()` when either files or directories are valid.

- `project.ts`: load tsconfig, aliases, and TypeScript programs.
- `project-context.ts`: invocation-owned project selection, loading, and graph reuse.
- `tsconfig-discovery.ts`: discover configs, references, inheritance, and ownership.
- `source-file.ts`: `parseSourceFile()` and `withSourceFile()` file-path/program overloads.
- `scanner.ts`: AST imports/exports from a `ts.SourceFile`.
- `resolver.ts`: module resolution, aliases, relative paths, package subpaths.
- `graph.ts`: dependency `imports`, `importedBy`, `barrelReExports`, and `program` data.
- `updater.ts`: import edits and destination-barrel exports.
- `verify.ts`: before/after `tsc --noEmit` verification.
- `workspace.ts`: pnpm/yarn/npm workspaces, packages, barrels, configs.
- `text-changes.ts`: `TextChange`, `applyTextChanges()`, `deduplicateChanges()`.
- `constants.ts`: extension/export/diagnostic constants.
- `git.ts`: `isWorktreeDirty()`, the structured non-exiting `checkRollbackSafeWorktree()`, and the exiting `ensureCleanWorktree()`/`ensureRollbackSafeWorktree()`.
- `journal.ts`: the `prepareOperationJournal()`/`completeOperationJournal()` pair, plus `undoJournalOperation()`, which applies undo's own stricter guard internally.
- `rollback.ts`: `createRollbackCheckpoint()`/`tryRestoreRollback()` and the git-files, move, and file-contents strategies.
- `mutation-pipeline.ts`: `runMutation()`, the sole composer of the mutation sequence.
- `similarity-algorithms.ts`: synchronous, stateless normalization and scoring; no I/O.

## Type boundaries

Import domain types directly:

- `src/types.ts`: `ProjectConfig`, `ProjectReference`, compatibility re-exports.
- `src/types/graph.ts`: `ModuleReference`, `ReferenceType`, `ImportBinding`, `BarrelExport`, `BarrelExportEntry`.
- `src/types/move.ts`: `MoveOperation`, `MoveResult`, `UpdatedReference`, `MoveError`.
- `src/types/analysis.ts`: `AnalysisResult`, `ExportInfo`.
- `src/types/commands.ts`: `ReadOnlyCommandOptions`, `MutatingCommandOptions`.
- `src/types/similar.ts`: `FunctionInfo`, `SimilarityBucket`, `SimilarityGroup`, `SimilarityReport`.

```typescript
import type { ModuleReference } from "../types/graph.ts";
import type { ExportInfo } from "../types/analysis.ts";
import type { ProjectConfig } from "../types.ts";
```

`TsConfigInfo` remains in `tsconfig-discovery.ts`; `DependencyGraph` remains in `core/graph.ts`.

## TypeScript Compiler API

Always pass the source file to `node.getStart(sourceFile)`. Bare `node.getStart()` fails under Bun with `undefined is not an object`; `node.getEnd()` takes no parameter.

```typescript
const { line, character } = sourceFile.getLineAndCharacterOfPosition(
  node.getStart(sourceFile)
);
```

DON'T modify arbitrary string literals passed to `Bun.file` or filesystem APIs; they are not resolvable module paths.

For cross-package moves through a barrel, route dynamic imports, `require()` and
mock factories only when their complete export usage is explicit. Preserve
unmoved-only calls and barrel `require.resolve()` paths; refuse mixed or unknown
usage before any writes, including with `--force`. Direct references to the
moved file still follow the file. Refuse renamed/namespace barrel surfaces
that the destination does not recreate. Keep call identities and edits column-aware
so two calls to the same specifier on one line cannot overwrite each other.

## tsconfig discovery

`tsconfig-discovery.ts` recursively skips `node_modules`, `dist`, `build`, and `.git`; tracks `extends`; and maps files to the most specific config. Call `loadProject(tsconfigPath, targetFile)` when a target file is known.

Solution configs have `references`, no `include`, and no `files`. `files: []` is not a solution config under `parseTsConfig()`; do not use it in solution-style fixtures.

DO reuse one `resolveProjectGraphContext()` request for report-plus-fix flows.
Its `loadProject()` and `buildGraphs()` share the invocation's loader; repeated
graph requests return the same result. Reporting must not eagerly load a
malformed selected config when valid sibling configs can still be scanned.
Keep explicit-config workspace discovery rooted at the config's directory,
and preserve each caller's existing workspace and partial-failure policy.

## Scanner coverage

### `scanModuleReferences()`

| AST pattern | Reference type |
|---|---|
| `import './x'` | `import-side-effect` |
| default import | `import` |
| named import | `import-named` |
| namespace import | `import-namespace` |
| `import x = require('./x')` | `import-namespace` |
| `export * from './x'` | `export-all` |
| `export * as x from './x'` | `export-all-as` |
| `export { x } from './x'` | `export-from` |
| `import('./x')` | `import-dynamic` |
| `require('./x')` | `require` |
| `require.resolve('./x')` | `require-resolve` |
| `jest.mock('./x')`, `vi.mock('./x')` | `jest-mock` |

Non-string specifiers, `import.meta.url`, and `export namespace` are out of scope.

### `scanExports()` and barrels

| AST pattern | Result |
|---|---|
| exported identifier `VariableStatement` | named export; destructuring is out of scope |
| exported `FunctionDeclaration` or `ClassDeclaration` | named or `default` |
| exported `TypeAliasDeclaration` or `InterfaceDeclaration` | `isType:true` |
| exported `EnumDeclaration` | `isType:false` |
| `export default x` assignment | `default` |
| `export = x` assignment | `default` |
| local `export { x, y }` | named local exports |
| `export { x as y } from "source"` | named export with literal `from` |
| `export * as ns from "source"` | named namespace export with literal `from` |
| bare `export * from "source"` | no entry; names require resolution |

DO treat `ExportInfo.from` as syntax provenance, not resolved ownership. It is
absent on local declarations and local export lists, including imported bindings
exported later. Preserve an empty string literal and existing export membership,
ordering, flags and one-based binding lines. Keep scanning free of file I/O.

`scanBarrelExports()` maps `export *` to `all`, `export * as x` to `all-as`, and `export { x } from` to one `named` entry per binding.

`getNameNode()` returns:

- `node.name` for `FunctionDeclaration`, `ClassDeclaration`, `TypeAliasDeclaration`, `InterfaceDeclaration`, and `EnumDeclaration`;
- the first declaration identifier for `VariableStatement`/`VariableDeclaration`;
- `node.expression` for identifier `ExportAssignment` expressions, including `export default` and `export =`;
- `null` for `MethodDeclaration`, `ConstructorDeclaration`, accessors, and namespaces, which command code handles.

DON'T add a scanner reference type without updating `buildImportedBindingsMap()` in `src/core/export-liveness.ts`.

## Source changes and constants

Use `TextChange` plus `applyTextChanges()` and `deduplicateChanges()`; never implement text-edit application inline or printer-reserialize source files.

Local type and constant extraction share the confined two-edit naming proof in
`extraction-edits.ts` and moved declaration identities in `extraction-bindings.ts`.
Constant extraction inserts immediately before a whole return or single-binding
const/let initializer in its original block. Preserve selected bytes, contextual
annotations and inferred expression, receiving binding and function types. Refuse
subexpressions that cross unselected evaluation, suspended/assignment effects,
anonymous naming changes or incomplete type/declaration proofs. Keep every
compiler read and resolution probe in the resulting freshness proof.

`primitive-constant.ts` owns bounded non-executing primitive evaluation for
parameter introduction and constant inlining. Inline resolves only the selected
constant in its pure adjacent consumer; never execute source or infer effects.
`constant-inlining-selection.ts` proves one declaration/read and unchanged
evaluation boundaries. Preserve comments once and refuse inferred-type drift.

Import these from `constants.ts`:

- `TSC_ERROR_PATTERN` for `": error TS"` diagnostics.
- `EXPORT_STATEMENT_PATTERN` for barrel detection.
- `removeExtension()` for `.ts/.tsx/.js/.jsx/.mts/.cts/.mjs/.cjs`.
- `TS_JS_EXTENSIONS` for modern extensions.

DON'T use `TS_JS_EXTENSION_PATTERN` in new code; `/\.[tj]sx?$/` misses `.mts/.cts/.mjs/.cjs`.

## Verification seam

`runTypeCheck(project)` and `collectUnresolvableDiagnostics(project)` are shared from `verify.ts`. Verification runs `tsc --noEmit -p <tsconfig>` before and after, reports fixed diagnostics, and fails only on newly introduced errors. `VerificationResult.unresolvableDiagnostics` contains `UnresolvableDiagnosticWithFile[]`.

DON'T duplicate typecheck or unresolved-import scanning in command files.

Resolve explicit required type packages before allocating the full compiler.
Use TypeScript's inferred-type containing filename and originating config path
so explicit `typeRoots` cannot fall back to an excluded `node_modules` package.
Missing inputs remain incomplete, refresh on each check, and never authorize
a successful verification or an empty passing delta.

## Mutation sequence ownership

`mutation-pipeline.ts` owns one ordering for every mutating path: worktree guard, journal prepare, apply under the typecheck guard, then rollback-or-journal-complete, returning a `MutationOutcome<TResult>`. It returns results and never calls `process.exit`, so the `resect-mcp` stdio server cannot be killed from the data layer.

[`../commands/CLAUDE.md`](../commands/CLAUDE.md) owns the caller-side rules: route through `runMutation`, express variance as config, and never import the primitives it composes. The contracts below belong to the core modules themselves.

DO keep every seam in `MutationPipelineDependencies` — `checkRollbackSafeWorktree`, `prepareOperationJournal`, `completeOperationJournal`, `runWithTypecheckGuard` — injectable. Commands with a different verification shape override them rather than rebuilding the sequence: `alias --workspace` injects `runWithWorkspaceTypecheckGuard()`, and `undo` injects a guard over `runTypeCheckDetailed()` so it reads `TypeCheckOutcome.incomplete` directly instead of re-deriving incompleteness from diagnostic strings.

DO convert closing compiler exceptions through `checkAfterMutation` and compare
outcomes through `compareTypeCheckOutcomes`; preserve the explicit incomplete
flag, original failure message, and diagnostic path translation. Baseline
exceptions must propagate before apply starts. Keep exceptional cleanup inside
`runMutation` and shield it from request cancellation.

DO make `mapConcurrent` settle every started task before propagating an
unhandled failure, and stop scheduling further tasks. Recovery must not race
late writes. Checkpoint restoration uses per-item error handling so all files
are attempted before reporting an aggregate restoration failure.

DO let an injected `checkRollbackSafeWorktree` stand as already-decided. When a caller computes the guard to own its own refusal message and exit code, the pipeline must not re-check; that is what keeps one guard per command.

DO validate optional `journalFiles` during journal preparation, before verification
or apply. Resolve existing ancestors for new destinations and require every
write to be recoverable from the same Git baseline. Reject outside/nested
repositories, symlink targets, reserved metadata paths and ignored untracked
files; tracked files matched by ignore rules remain eligible. Keep callers that
omit this opt-in path validation on their established journal policy.

DO keep `ensureCleanWorktree()` and `ensureRollbackSafeWorktree()` exiting only as CLI-renderer conveniences, and keep `checkRollbackSafeWorktree()` free of `process.exit`. A data-layer exit kills the `resect-mcp` stdio server.

DON'T weaken the stricter guard inside `undoJournalOperation()` (`assertUndoState`, `journal.ts:439`) into the generic dirty-worktree check. It permits its journal entry's own files while refusing unrelated changes and sha256 divergence; the generic guard would refuse every legitimate undo.

Directory relocation snapshots the full tree, including empty directories, and
rechecks membership as well as physical identities before writes. Share proposed
source membership with the compiler and nearest-package observations with other
module mutations. Preserve optional directory metadata in version-one journals;
old entries retain their existing behavior. Directory undo must reject unrecorded
tree entries even under force, preserve exact root casing and recover the applied
tree after failed closing verification. Track every attempted temporary rename
path and remove only recorded empty parents created by the operation.

DON'T let `createGitFilesRollbackStrategy()` become the default for new callers. `git restore` cannot recreate a file the command created and does not work outside a git repository, which is why `createFileContentsRollbackStrategy()` exists.

## Workspace and package resolution

`discoverWorkspace()` reads `pnpm-workspace.yaml` or `package.json#workspaces`, returning package entrypoints, exports, dependencies, barrels, and configs. A barrel must be named `index.ts`, `index.tsx`, or `index.js` and match `EXPORT_STATEMENT_PATTERN`; not every index is a barrel.

Use this directory-aware existence check because `Bun.file().exists()` only covers files:

```typescript
async function fileExists(filePath: string): Promise<boolean> {
  try {
    if (await Bun.file(filePath).exists()) return true;
    const { stat } = await import("node:fs/promises");
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}
```

`findCrossPackageImport()` resolves in this order:

1. Explicit non-wildcard `exports` entry via `findExplicitSubpathExport()`; this must beat root barrels (#93).
2. Deepest existing source barrel covered by a dedicated export target -> that subpath (#263).
3. Existing root barrel for a file under `src/` -> package name.
4. Wildcard `exports` -> package plus subpath.
5. Package name plus relative subpath.

DO share `findSubpathBarrelForFile()` between import and destination-barrel
selection. Match export targets, including nested conditions, through
`package-export-targets.ts`; export keys need not match source folders. Reject
ambiguous barrel mappings and use directory containment, not string prefixes.
Workspace discovery probes these declared barrel candidates and watches absent
ones too, so additions and removals invalidate cached routes. A nested barrel
alone never proves the package root exists.

DON'T run the barrel short-circuit before explicit exports or use relative cross-package paths.

Keep automatic move publication separate from existing-export routing.
Extraction's `findCrossPackageImport(..., false)` can use an existing root
export. A test move excluded from publication must not assume its destination
barrel exports the moved file; preserve explicit file and wildcard routes.

DO preserve a destination-local relative barrel import through final specifier
selection. An `index.ts`/`index.js` filename does not declare a public `/index`
export. For alias/shortest preferences, reuse an existing spelling or declared
export pattern only when its targets map to that barrel; otherwise keep the
relative fallback. Pass existing workspace metadata and retain the requested
extension policy. DON'T let an originating app's wildcard alias invent a
package self-import that the destination's own configuration cannot resolve.

`DependencyGraph.barrelReExports` tracks actual `export ... from` relationships. DON'T infer re-exports from `graph.imports`; regular barrel imports are not exports.

`move-graph.ts` owns sequential relocation and refresh of forward references,
reverse references and barrel relationships. Move sessions supply current source
contents; keep graph mutations here and retain no additional TypeScript program.
Use `MoveGraphUpdater` once per session. Rescan changed virtual contents and
discover affected exporters through existing reverse buckets. Replace only
touched forward/reverse/barrel entries; never clear/rebuild the reverse map or
sweep unrelated edges per move. Preserve importer order within affected buckets
with the session's file-order index. Finish reads before publishing, and detach
the matching graph from the filesystem cache before its first mutation.

Bundler-owned stylesheet and SQL imports resolve as `asset`, never as TypeScript graph nodes. DO preserve the reported module specifier while stripping `?query` and `#fragment` suffixes only for extension classification and filesystem lookup. Missing relative assets must remain unresolvable; bare package assets remain external.

## Performance and caching

`declaration-deletion.ts` owns one explicit private top-level declaration's
reference and typed removal proof. Keep remaining documentation references,
export aliases, merged declarations and dynamic scope conservative. The
`export-liveness.ts` policy owns package/bin/convention protections for both
reporting and deletion; re-evaluate its compact entrypoint proof before writes.
`typed-source-diagnostics.ts` and `mergeModuleMutationInputs` share declaration
diagnostics and compiler/inventory snapshot merging with extraction.


### Benchmark acceptance

DO verify VS Code analysis and move/rename workloads against a **2,000,000,000-byte
peak RSS ceiling**, including all worker threads and subprocesses. Read
`Bun.Subprocess.resourceUsage().maxRSS` after process exit. For process workers,
add the parent peak to the greatest sum of overlapping child peaks and retain
both components. Read the parent's own native `getrusage(RUSAGE_SELF)` at exit:
Bun's JS resource counters understate Darwin memory, and subprocess usage can
include the largest waited-for child. Keep the raw subprocess receipt separate
to avoid double-counting it as the parent. This conservative bound must pass;
parent-only RSS cannot.
Current RSS samples
and JavaScript heap size do not establish the peak. Dropping AST references
alone is not evidence that the runtime reclaimed them before the peak.

Run at least three sequential fresh processes per changed command on the same
source revision and options, with no overlapping tests, typechecks, or builds.
Report the worst peak and median elapsed time, baseline repetition count,
runtime/hardware, and filesystem/cache conditions. A small speed regression is
acceptable to meet the memory target; preserve full output, order, warnings,
and coverage. DON'T infer a cause from a rerun that changes both concurrency
and overlapping checks; retain both receipts and state the changed conditions.

Compare complete CLI reports against the baseline, and exercise repeated calls
through one initialized MCP server to catch retained state. Distinguish exact
parity, subset parity, and broader coverage without a baseline. Zero skipped
files does not resolve unknown external export usage. A measured ceiling on
this workload is not an OS-enforced limit for arbitrary projects or mutations.
Reference: [VS Code measurements and provenance](../../.memory/MEMORY.md).

### Reuse parsed programs

`private-member-rename.ts` requires one invocation-owned project-root snapshot
through `source-file.ts`, because private property coverage includes roots that
do not import the declaration. Dispose it before returning compact edits and
proofs. Keep target/reflection policy in `private-member-target.ts` and compare
all before/after declaration identities through `private-member-identities.ts`;
a green typecheck alone cannot prove that nested private names avoided capture.
Ordinary private keys remain reflectable through widened types and containers;
check call, constructor and tagged-template arguments before accepting coverage.
`text-changes.ts` owns shared token position mapping for lexical and member rename.

Use `withSourceFile(program, filePath, callback, fallback)` inside loops. The file-path overload rereads and reparses every call.

```typescript
// Wrong: disk read and parse per call
withSourceFile(file, scanExports, []);
// Correct: reuse graph program
withSourceFile(graph.program, file, scanExports, []);
```

Move, batch move and rename use streamed graph metadata and parse only affected
files. Do not collect importer ASTs into an array or recreate a whole-project
program. Move/barrel rewrites need syntax only; rename binds the declaration
file's local symbol identities while graph resolution finds other files.
Keep before/after compiler verification separate and test complete edit parity.
Single-move, rename, declaration-move and export-conversion planning for large default-runtime projects also owns a
disposable VM. Reserve the shared worker budget, keep filesystem mutations in
the caller, and measure mixed analysis/mutation MCP sessions: individually
small command peaks do not establish bounded server retention.

`module-mutation-inventory.ts` owns complete source membership, plain module
identities and hash/configuration/resolution preflight for propagation, declaration
movement, statement extraction and export conversion. DO extend that owner rather than adding another module scanner.
`export-conversion.ts` plans exact syntax changes without renaming private or
consumer bindings. Keep every compiler scope confined to one file and dispose
original and virtual snapshots before returning plain changes.

`function-extraction.ts` uses a selected-file typed language service, including
its real imported/library context. DO validate the bounded statement/data-flow
contract before accepting compiler refactor edits; compiler availability alone
is not semantic approval. Preserve flow/literal types and inspect the generated
helper/call. Record reads, missing resolution candidates, ambient directories and
physical paths for the shared stale-input guard, then dispose the service.
Use `isLexicalWriteReference()` for binding writes: object shorthand reads the
binding even when TypeScript marks the property as a write.

`type-extraction.ts` accepts one exact inline type and a private same-file alias.
Preserve the selected text and copied generic declarations byte for byte.
`type-extraction-bindings.ts` proves moved references, constraints and local type
binders retain their declaration identities; ordinary diagnostics alone miss
constraint capture. Reuse `lexicalIdentifierIndex()` for that proof. Require
valid unsuppressed type context and relevant declaration diagnostics, and refuse
ambient, namespace, this-dependent and decorator-metadata contexts. Dispose the
typed service before returning plain edits and compiler-input observations.

`interface-extraction.ts` proves explicit public class-member contracts before
adding a same-file interface and implements type. Preserve original members and
binding identities; compare member types and class assignability in the overlay.
Reject unnameable inference rather than inventing `any`. Return compiler input
observations and dispose the selected-file service before returning the plan.

`module-statement-partition.ts` owns exact import/re-export splitting, including
aliases, comments, type flags and attributes; reuse it from updater and declaration
movement. Keep whole-file move's all-type split promotion explicit through
`typeOnlyModuleStatement()`; ordinary partitioning retains inline type tokens.
Its `commaListParts()` also owns exact parameter/argument list chunks, commas,
comments and trailing trivia. Reuse it for signature edits rather than splitting
source text on commas. `signature-change-analysis.ts` binds one file at a time;
`signature-change.ts` follows plain module identities and proves complete direct
calls. Preserve argument effects and initialization failures, including unary
plus on bigint and reads from later parameter initializers. Virtual type proof
uses `languageServiceErrors()` and the recorded snapshot overlays: do not inherit
`noCheck` or accept comments that suppress required diagnostics.
`parameter-introduction.ts` selects one exact function-body expression and uses
the shared bounded primitive interpreter. Never execute selected
source. Reuse signature call coverage and transformation, replace the selected
node before capture-proof renaming, and preserve internal comments inside a
parenthesized replacement so return statements cannot acquire an ASI boundary.
Reject type, directive, class, enum and tagged-template roles before planning.
`resolution-overlay.ts` owns virtual source/directory resolution for
batch moves and created modules. `reachability.ts` owns graph traversal shared
by export liveness and changed-edge cycle proof. Keep runtime initialization
classification syntax-only; imported external runtime code remains unproven.
Use `filesystem-proof.ts` for content/identity observations and physical ancestry,
and `project-source-membership.ts` for TypeScript's checked virtual-file matcher.
Validate absence, membership and identities before the first write.

`export-liveness.ts` owns destructive export-verdict policy for both `analyze`
and `unused`: imported bindings, package/public/bin evidence, convention
entrypoints, internal references, reachability, transitive-dead chains, and
orphans. DON'T reconstruct that ordering in a command adapter.

Retain exact unresolved package targets and manifest paths in trace reasons.
Malformed manifests and public entrypoints outside graph coverage must remain
unknown. Prove new emitted-entrypoint mappings only with explicit, unambiguous
compiler root/output settings and TypeScript's output-path API; supply the
originating config path. Cache fingerprints include those emitter settings.
DON'T infer a custom build's source identity merely from an `out/` filename.
Standalone in-repository test fixtures need their own package boundary so they
do not inherit Resect's unrelated public entrypoints.

`audit`, `analyze`, and `unused` request `retainProgram: false`: graphs retain
plain export metadata and resolution settings. Graphs of at least 128 files run
in a bounded parser worker that reclaims ASTs every 64 files, including on
single-core hosts. `withGraphSourceFile()` binds
one file's scopes on demand for these graphs, with imports, ambient types, and
libraries disabled. This checker is for local symbol identity only, including
rename inside its declaration file; never use it for cross-file type checking.
The ordinary full-program API remains available. Cache fingerprints distinguish
both modes.

Feed `evaluateExportLiveness()` an iterable of candidates. Streamed candidates
carry exports and a lazy source loader; bind only when an unused export needs
an internal-reference verdict. DON'T accumulate source files or checkers across
candidates. Audit reads cached export counts, including imported files outside
the config's include set. Preserve config settings for package-bin resolution.
When a generated/non-source classifier excludes nothing, reuse the input graph;
copying every edge for every overlapping config defeats the memory savings.
Use `prepareSourceGraphs()` for audit, barrel, and unused coverage after project
context builds the graphs. Each caller chooses the classifiers and whether to
filter the merged graph or its per-config inputs. Keep report mapping and unused
candidate filtering in the commands.

### Workspace and graph caches

`discoverWorkspace()` stores hydrated workspace metadata once per canonical root. Its root LRU charges workspace patterns, packages, retained manifest size, and watched paths. Root eviction removes its aliases as a group. Positive entries watch workspace configuration, root/package manifests, and source/barrel/tsconfig layout candidates. A throttled ~2s manifest re-glob detects additions, and the watched manifest paths detect removals. Negative aliases expire after ~2s. Keep warming lazy because caller paths are high-cardinality. Call discovery once per command and pass `WorkspaceInfo | null`. Use `clearWorkspaceCache()` only for test isolation.

Workspace hydration collects and deduplicates package manifests before parsing, then uses `mapConcurrent()` with a cap of four for independent package, source-directory, barrel, tsconfig, and package-entrypoint probes. Preserve input order in intermediate results and sort public package output by name. Raw parsed manifests stay in a weak side table so package-entrypoint discovery can reuse fields such as `bin` without changing serialized `WorkspaceInfo`; fall back to a fresh read for packages not produced by workspace discovery. Keep per-package failures isolated as omitted metadata, and DON'T parallelize any causal mutation or verification sequence as part of discovery work.

`graphCache` (#78, #87) and `discoveryCache` (#88) use the shared weighted LRU and store each snapshot with its invalidation metadata. Graph weights include retained references, exports, watched inputs, and source text backing retained Programs. Discovery weights include overlapping config membership, scoped ownership maps, and watched inputs. Each owner keeps its entry cap alongside its aggregate weight budget. A result larger than its budget still reaches the caller, and the cache keeps other admitted entries. These weights estimate retention. Use the cross-project MCP benchmark to verify peak RSS and warm latency.

Both caches use `snapshotMtimes(paths)` plus `mtimesUnchanged(snapshot)` from `path-utils.ts`. The sync `statSync().mtimeMs` probe catches edits and deletions without rebuilding unchanged graphs. Discovery detects added configs with a throttled ~2s re-glob.

Streamed graph reuse also validates ordered source membership, imported source
mtimes outside `include`, and resolver manifest/directory probes. Reparse fewer
than 128 changed files in the caller and reuse unchanged plain records without
mutating an older graph. Rebuild after membership/configuration/resolution
changes or 32 incremental builds; the latter bounds retained probe history.
Snapshot inputs before reading, and compare complete ordered graphs with a
fresh build after edits, additions, deletions, renames and mixed changes.

Discovery watches include-root directory membership, including roots outside
the project, so source additions invalidate ownership without a tsconfig edit.
Keep source-content changes separate from ownership changes.

DO write invalidation regressions first in `graph.test.ts` or `tsconfig-discovery.test.ts`, then remeasure `unused` and `audit` against the 20s Bun test timeout.

DON'T use async `Bun.file().lastModified` or content hashing in validity checks; both caused full rebuilds and timeouts.

`export-index.ts` keeps at most 10,000 files' export metadata. Searches larger
than that bound must use `createExportIndexLookup()` for one query so early
misses cannot evict later hits before they are read. Keep its retained metadata
local to the query, revalidate mtimes at each lookup, and preserve input order
for equal-name results. DON'T grow the persistent cache to fit each project or
retain parsed ASTs; test repeated queries above the cap as well as file edits,
additions, deletions, and file-only searches.

### Parallel analysis

`similarity-collection.ts` owns source parsing and declaration normalization for
both the main thread and `analysis-worker.ts`. `collectFunctionsFromFiles()`
uses workers for scans of at least 2,048 files on multicore hosts, with at least
1,024 files per worker and a process-wide cap of two. Smaller scans retain
bounded I/O on the main thread. Preserve input order, duplicate inputs, missing
file handling, and the `collectFunctions` compatibility export from `similarity.ts`.

Parser workers collect in 64-file batches and synchronously reclaim discarded
ASTs between batches. Keep this collection inside the dedicated worker VM;
DON'T force collection in a library/MCP caller's heap or restart TypeScript for
each batch. Collection needs no AST parent links: pass the source file explicitly
for text and position queries. Measure fresh-process peak RSS and elapsed time
on the same inputs before changing the worker cap or batch size; include all
worker threads and preserve exact result parity.

Workers exchange plain paths and declaration records. Never send ASTs, programs,
checkers, or callbacks through structured clone. Keep greedy similarity grouping
in its original order. Full-program graphs reuse their ASTs; streamed graphs
retain only plain records. Each analysis releases its workers on
success, failure, or timeout; infrastructure failures must reject rather than
silently report an empty successful scan.

Large similarity scans collect and group in one worker, preserving the greedy
algorithm and avoiding a declaration round trip through the host. When an MCP
tool already owns a disposable process, collect and group directly there rather
than cloning the full report through another thread. Large async
export searches use the same
bounded queue. Preserve the synchronous `search` library API; command and MCP
adapters await `searchAsync`. Wait for a clean worker exit after its result;
a late worker error must reject the request. Release worker-owned roots before
collection and close the worker port; never leave idle workers pinning a caller.

Similarity keeps one compressed declaration/group or full-report snapshot within
a 128 MiB budget charged against the uncompressed representation. Never retain
both snapshot kinds or let compression widen the admission budget. Validate
ordered file membership and pre-scan mtimes; key
grouping results by options and working directory. Recheck non-source exclusions
before using cached groups. Return independent records to callers, and decode
declarations lazily when a cached report already suffices. Cache ownership uses
opaque tokens so a caller retaining an old array cannot pin an evicted snapshot.

Only projects at `project-scale.ts`'s 2,048-source-file threshold use
disposable processes: standalone MCP audit/analyze/unused/find/similar calls,
sized from cached `discoverProject()` ownership at the resolved tsconfig root
and deduplicated workspace package sources, and mutation planners. Never size
graph analysis from the requested report subdirectory alone. Smaller
projects stay warm; never add a second cutoff. Transfer only completed
reports and edits; copying graphs between processes retains native
allocations. Reserve both scheduler slots per process job. Keep the thread path
for library analysis; imported tool handlers stay inert unless the standalone
server enables isolation.

Write a process result to its private temporary directory and decode only after
clean child exit. A posted result followed by failure must reject. Acknowledge
the completion message before disconnecting IPC; close and remove the owned
temporary result on success, cancellation, timeout and failure. Request
cancellation must terminate the process and release its scheduler reservation.
Standalone binaries must dispatch the private process-host mode before CLI
argument parsing or MCP transport connection; source-only tests cannot prove it.

Include the worker entrypoint in all compiled and library build commands. Verify
worker execution from the installed shims, standalone binaries, and built library
outside the source directory; source-only tests cannot catch missing worker assets.
Resolve bundled worker URLs through `resolveAnalysisEntrypoint()`: nested
compiled entrypoints inline shared modules with their own `import.meta.url`,
so a relative `./core/` path can incorrectly resolve under `mcp-tools/`.

### Similarity grouping

Count collection tokens without retaining full token arrays. Stream grouping
bigrams directly into unique sets and reuse a query-marker array for candidate
deduplication. Preserve the shared tokenizer's exact grammar and token counts.
Prepare bigram, content, name, and member sets once per scan. Sift candidates
with exact-name buckets when requested, otherwise probe a rare-token prefix
whose omitted suffix cannot contain the required Jaccard overlap. Preserve the
low-threshold content-blend bound, empty-set behavior, and ascending candidate
order; greedy assignment makes both membership and ordering observable.

Intern structural bigrams to sorted, unique numeric IDs and share fingerprints
for identical normalized bodies. Numeric intersection must preserve exact
Jaccard scores, including empty sets; retain insertion order for frequency ties.
Keep candidate prefixes in typed arrays. In dedicated analysis VMs, reclaim
temporary prefix/query buffers between bounded candidate batches as well as
fingerprint preparation; collecting only during parsing leaves a later peak.

DON'T partition mixed declarations by kind unless the caller requested a kind
filter, or discard common tokens without an overlap bound. Verify pruning
against the exhaustive scan across filters and threshold boundaries, and compare
complete real-project groups, scores, and order when benchmarking changes.

### Concurrent writes

Use `mapConcurrent(updates, writer, { concurrency: 4 })` from `src/core/concurrency.ts` for independent move/rename/alias writes. DON'T use sequential `await` loops or unbounded `Promise.all`, which can exhaust file descriptors.

`onProgress(done, total)` fires once after each successful or handled item. Keep that core callback output-free; TTY detection, throttling, and carriage-return rendering belong to `CLILogger.createFileScanProgress()`, and JSON or non-TTY callers must omit the reporter.
