<img src="plugins/resect/assets/logo.png" alt="Resect logo" width="128" height="128">

# resect

**The surgical refactoring tool for TypeScript monorepos.** Move files between packages, rename exports, and watch every import update automatically — with zero breaking changes.

Built on the TypeScript Compiler API for AST-level precision. Understands your barrel files, respects your path aliases, detects unresolvable imports, and handles the gnarly edge cases that break other tools.

## Why resect?

**Stop wasting tokens.** resect was born from a simple idea: static analysis tools should be more capable than LLMs for structural changes, and vastly more efficient. The proper way forward for AI-assisted coding isn't to burn context window on read/write loops while a model tries to guess import paths. It's to have the model orchestrate a battle-tested static tool to do the heavy lifting deterministically.

Refactoring in monorepos is painful for humans, too. Move a utility from your app to a shared package and you'll spend the next hour:
- Hunting down every import that needs updating
- Figuring out which barrel files need new exports
- Rebuilding packages in the right order
- Fixing the type errors you inevitably missed

**resect does all of this in one command:**

```bash
resect move apps/web/src/utils/formatDate.ts packages/shared/src/formatDate.ts
```

That's it. Every import updated. Barrel files handled. Packages rebuilt. Type-checked and verified.

## Install

```bash
# Global install (recommended)
npm install -g @mherod/resect

# Or with pnpm
pnpm add -g @mherod/resect

# Or with bun
bun add -g @mherod/resect
```

### Install a development checkout globally

From a cloned resect repository, install the locked dependencies, build both
entrypoints, and register that checkout as the global package:

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm add --global .
```

If pnpm reports that its global bin directory is not on `PATH`, run the
one-time setup first, then restart the shell (or source the startup file that
pnpm names) and repeat the global install:

```bash
pnpm setup
pnpm add --global .
```

Verify that both entrypoints resolve from the refreshed shell:

```bash
command -v resect
command -v resect-mcp
resect --version
resect move --help | rg -- '--batch'
```

The pre-commit hook rebuilds the standalone binaries and repeats
`pnpm add --global .`, so a successful commit also refreshes the global
checkout installation. For a Bun-managed development link instead, run
`bun link` from the repository and ensure `~/.bun/bin` is on `PATH`; do not use
`bun link --global`.

## Quick Start

```bash
# Move a file and update all imports
resect move src/old/file.ts src/new/file.ts

# Preview changes without modifying files
resect move src/old.ts src/new.ts --dry-run

# Preview the same change as machine-readable edits
resect move src/old.ts src/new.ts --dry-run --json

# Move between packages in a monorepo
resect move apps/web/src/utils/helper.ts packages/shared/src/helper.ts
```

### Dry-run diffs and structured edits

`move`, `move-declaration`, `rename`, `convert-export`, `extract-function`, `change-signature`, and `alias` print unified diff hunks during a dry run. Add
`--json` to receive the same plan as an `edits` array. `tidy --fix --dry-run`
aggregates the selected fix categories into this same schema. No dry-run path
writes files.

```json
{
  "edits": [
    {
      "file": "src/example.ts",
      "start": 18,
      "end": 42,
      "oldText": "import { oldName } from \"./old\";\n",
      "newText": "import { oldName } from \"./new\";\n"
    }
  ]
}
```

`start` and `end` are zero-based, half-open JavaScript string offsets into the
original file. An edit is applied by first checking that
`content.slice(start, end) === oldText`, then replacing that span with
`newText`. Edits are line-aligned so the JSON payload and human unified diff
describe the same change. For `move`, perform the reported `movedFile`
relocation first; an edit whose `file` is the destination then applies to the
content moved from the source. Applying the reported relocation and edits
verbatim produces the same file contents as the real command.

The MCP `move`, `move-declaration`, `rename`, `convert-export`, `extract-function`, `change-signature`, `alias`, and `tidy` tools return the identical
five-field `edits` schema when `dryRun: true`.

## Operation journal and undo

Add `--journal` to an applied `move`, `move-declaration`, `rename`, `convert-export`, `extract-function`, `change-signature`, `alias`, `inline`,
`extract-component`, `extract-common`, or `tidy --fix` to
record the operation in `.resect/history.json`. Journaling requires a clean Git
baseline. Successful mutations create an entry, as do plain moves whose changes
remain applied after failed or incomplete verification. Such moves still report
failure and their verification diagnostics, along with the journal entry ID.
Previews, no-ops, and fully rolled-back operations create no entry. If recording
a retained failed move fails, the result reports both failures and claims no
new entry.

```bash
resect move src/old.ts src/new.ts --journal
resect extract-component src/App.tsx Card src/Card.tsx --journal
resect undo --dry-run                         # preview the latest undo
resect undo                                   # restore the latest entry
resect undo <operation-id>                    # restore a named entry
```

The journal retains the newest 20 entries. It is a single-operation safety aid,
not a transaction log or a replacement for Git: commit or stash one operation
before journaling another. Undo refuses unrelated changes or later edits to an
affected file unless `--force` is explicit. Unless `--no-verify` is supplied,
applied undo compares TypeScript diagnostics before and after the restore and
fails only for newly introduced errors or an incomplete check. A failed check
rolls back the attempted undo and leaves the entry applied. Because `--force`
can overwrite later work, preview first when the recorded state is no longer
current.

The MCP `undo` tool defaults to `dryRun: true`, like the other mutating tools.
Library consumers can call `executeUndo()` or `undoCommand()`; journal and undo
results use the same entry IDs across all three surfaces.

Journaled extraction records every rewritten source and generated file. Undo
restores existing files exactly and removes files created by that extraction.
Every planned write must be recoverable from the same clean Git baseline:
outside-repository targets, nested repositories, symlink write targets and
ignored untracked files are refused before writing. Tracked files remain eligible
even if an ignore pattern matches them. `--force` does not relax this journal
requirement. Extraction without journaling still works outside Git and retains
its in-memory failure rollback.

## Cross-Package Refactoring

The killer feature. Move files between packages in your monorepo and resect handles everything:

```bash
resect move apps/main-web/lib/utils/date-formatter.ts packages/shared-utils/src/date-formatter.ts --verbose
```

### What happens automatically:

1. **Workspace discovery** — Detects pnpm, yarn, or npm workspaces
2. **Smart import updates** — Changes imports to use package names (`@scope/shared`) instead of brittle relative paths
3. **Barrel file management** — Adds export to destination package's index.ts, removes from source
4. **Import splitting** — When a file imports multiple things from a barrel and only some are moving, splits the import correctly:

```typescript
// Before: importing from a barrel that re-exports the moved file
import { formatDate, makeAuthorUrl } from "@/lib/utils";

// After: automatically split into two imports
import { formatDate } from "@plugg/shared-utils";
import { makeAuthorUrl } from "@/lib/utils";
```

5. **Package rebuilds** — The CLI attempts the source and destination packages' build scripts when available. Check the build log for each package.
6. **Type verification** — Runs `tsc --noEmit` before and after to catch any issues

After an applied cross-package refactor, use the workspace build scripts to
refresh packages whose public entrypoints load generated JavaScript or
declarations. Build providers before dependents, then verify the changed import
from a consuming package. A single-file MCP move leaves these builds to the
caller. A successful `tsc --noEmit` check can still read stale output.

### No more duplicate export errors

Other tools naively change `export * from "./moved-file"` to `export * from "@scope/package"`, which pulls in everything and causes conflicts. resect removes the re-export entirely — the destination package exports it now.

## AST Transform Pipelines (`move --transform`)

When a file changes _environment_ as it moves — say, out of a Vite app and into a Next.js package — the imports update cleanly but the runtime API calls inside it don't. `import.meta.env.VITE_API_URL` is valid in the old home and broken in the new one. `move --transform` applies a declarative, reviewable set of AST node rewrites to the moved file as part of the same operation, so the move lands type-checked rather than half-migrated.

```bash
# Apply the conventional config at .resect/transforms.js
resect move src/config.ts packages/shared/src/config.ts --transform=.resect/transforms.js

# Point at any other config path
resect move src/config.ts packages/shared/src/config.ts --transform=config/env-transforms.js

# Preview the rewrites without writing anything
resect move src/config.ts packages/shared/src/config.ts --transform=.resect/transforms.js --dry-run
```

> `--transform` takes its config path as a value, so use the `--transform=<path>` form (a bare `--transform` would swallow the next argument). `.resect/transforms.js` is the conventional location, but the path is always explicit.

> [!WARNING]
> Transform configs are executed as JavaScript with the same process privileges as resect. Only use `.resect/transforms.js` files and other transform configs you trust.

### The config file

The config exports a list of `{ from, to }` rules — either as `{ transforms: [...] }` or as a bare array:

```js
// .resect/transforms.js
module.exports = {
  transforms: [
    { from: "import.meta.env.VITE_API_URL", to: "process.env.NEXT_PUBLIC_API_URL" },
    { from: "import.meta.env.MODE", to: "process.env.NODE_ENV" },
  ],
};
```

`export default [...]` and `export const transforms = [...]` are both accepted.

### What it does

1. **Matches AST nodes, not text** — each rule rewrites property-access (`a.b.c`) and element-access (`a["b"]`) expressions in the moved file whose normalized source exactly equals `from`. Whitespace differences are tolerated; unrelated substrings are never touched.
2. **Reports every rewrite** — applied changes come back as `transformRewrites` (`from`, `to`, `file`, `line`); the CLI prints them as `file:line  from → to`.
3. **Normalizes imports** — after rewriting, the moved file's import specifiers are re-normalized so the new code stays consistent with its destination.
4. **Verifies and rolls back** — the standard `tsc --noEmit` gate runs after the move; if a rewrite introduced a type error (or verification was incomplete), the entire move is rolled back — source restored, destination removed — so a bad transform never leaves a broken tree.

A missing or malformed config fails fast with a clear error and writes nothing — there is no partial move on a bad config.

> **Security note:** a `.js` config is evaluated to load it. resect validates that the _result_ is a pure declarative mapping, but does not yet sandbox arbitrary user-supplied JS — treat the config like any other code you run.

The same option is available on the MCP `move` tool (pass `transform: "<path>"`) and the library `moveModule()`, which accepts the parsed `TransformRule[]` directly.

## Project-wide defaults

Put shared command defaults in `resect.config.ts` or `.resect/config.json`. Resect searches upward from the current working directory; when both files exist at the same level, `resect.config.ts` wins.

```ts
// resect.config.ts
export default {
  prefer: "alias",
  ignore: "**/*.generated.ts",
  verify: true,
  transformConfigPath: ".resect/transforms.js",
  commands: {
    move: { prefer: "relative" },
    unused: { ignore: "**/*.test.ts" },
  },
};
```

The equivalent JSON shape is supported in `.resect/config.json`. `transformConfigPath` is resolved relative to the directory containing the config.

Precedence is: explicit CLI flag or MCP argument → command-specific default → global default → built-in behavior. Use `--verify` to override `verify: false`, or `--no-verify` to override `verify: true`. The `prefer`, `ignore`, and `verify` defaults are used by commands that expose those options; `transformConfigPath` supplies `move`'s transform config when `--transform` is omitted. `resect discover <directory>` prints the config it found and the resolved global and per-command values.

## Commands

### `move <source> <target>`

Move a file and update all import references across the codebase.

```bash
resect move src/utils/old.ts src/helpers/new.ts --dry-run
```

**Handles:**
- All import statements referencing the moved file
- Path aliases from tsconfig.json
- Barrel file re-exports (`export * from`)
- Dynamic imports and `require()` calls
- Internal imports within the moved file
- Jest/Vitest mock calls
- Case-only renames on case-insensitive filesystems
- Declarative AST rewrites via `--transform` (see [AST Transform Pipelines](#ast-transform-pipelines-move---transform))

**Import style is preserved by default.** A relative import stays relative and an aliased import stays aliased, so a move never silently promotes `./locale` to `@/lib/i18n/locale`. That matters for code run by `node --experimental-strip-types`, which does not resolve tsconfig `paths`. Override per move with `--prefer`:

```bash
resect move lib/locale.ts lib/i18n/locale.ts --prefer=relative  # force relative paths
resect move src/a.ts src/nested/a.ts --prefer=alias             # force tsconfig aliases
resect move src/a.ts src/nested/a.ts --prefer=shortest          # pick whichever is shorter
```

Cross-package moves are unaffected — they still resolve to the destination package's import specifier.

#### Batch moves

Use one JSON manifest when many files need to move. Resect loads the project and dependency graph once, checks the worktree once, applies each move sequentially, and runs one before/after typecheck gate for the whole batch.

```json
[
  { "source": "src/components/OldCard.tsx", "target": "src/components/old-card.tsx" },
  { "source": "src/components/OldList.tsx", "target": "src/components/old-list.tsx" }
]
```

```bash
resect move --batch moves.json --dry-run
resect move --batch moves.json
```

Manifest paths are resolved from the current working directory. Each entry must contain exactly one non-empty `source` and `target`. CLI options such as `--prefer`, `--transform`, `--force`, and `--no-verify` apply to the whole batch. A failed move is reported alongside successful moves, and the command exits non-zero if any move or the closing verification fails.

### `rename <file> <oldName> <newName>`

Rename an exported symbol and update all imports, or select one local binding by its source position.

```bash
resect rename src/components/Button.tsx Button PrimaryButton --dry-run
```

- Renames the export in the source file
- Updates all named imports across the codebase
- Updates barrel file re-exports
- Preserves import aliases (`import { Old as X }` → `import { New as X }`)

Add `--propagate` to rename unaliased consumer bindings and their resolved references, following direct named re-exports and imported bindings exposed through local export lists. The default keeps consumer names by introducing aliases. Explicit aliases—including `Old as Old`—retain their local or public names in propagation mode. Renaming an explicitly aliased root export changes only its public name, leaving the private declaration intact.

```bash
resect rename src/api.ts fetchUser getUser --propagate --dry-run --json
resect rename src/api.ts fetchUser getUser --propagate --journal
```

Propagation preserves type-only modifiers, unrelated shadows, property keys, comments and strings. It supports one named declaration or local export list in the selected project's TS/JS files; `--position` and `--workspace` cannot be combined with it. Default conversions, direct re-export roots, merged/overloaded or ambient/namespace declarations and dynamic-scope hazards are refused. Affected namespace imports, star/namespace re-exports, import-type queries (including semantic JavaScript JSDoc), module augmentations and dynamic/require/mock uses also refuse the complete operation. Pure side-effect imports and `require.resolve` paths stay unchanged. Computed module loads, malformed or unreadable selected files, unresolved local/alias imports and local dependencies outside the selected project prevent complete coverage and return a concrete file/reason without writes. `--force` cannot override these checks.

Preview contains the exact complete edit plan. Captures and duplicate local/public names are checked before writes; every scanned source, project membership and module resolution is rechecked before applying, including imports previously classified as external. Library callers must reload a stale project configuration before retrying. An unchanged supported name produces no edits or history. The existing journal records every affected file for undo, and the shared verification/recovery policy applies to the whole operation, including forced-dirty rollback-disabled reporting.

Use `--position <offset>` for a local variable, destructured binding, parameter (including catch parameters), non-exported function/class, type alias/interface, or type parameter. The offset is zero-based UTF-16, inside the identifier in either its declaration or a reference. `oldName` must match that binding. For example, the `count` parameter starts at offset 22 in `export function total(count: number) { return count + 1; }`:

```bash
resect rename src/total.ts count amount --position 22 --dry-run --json
resect rename src/total.ts count amount --position 22 --journal
```

Position mode preserves unrelated shadows, comments, strings, labels and property names: `{ count }` becomes `{ count: amount }`, and destructuring keys are preserved in the same way. TypeScript JSDoc stays unchanged; JavaScript targets that require JSDoc edits are refused to protect their type annotations. Preview contains the exact edits used by apply. An unchanged name produces no edits or history. Successful applied renames can be undone with the existing opt-in journal; failed verification restores the source, including outside Git repositories, unless forced-dirty recovery is disabled by the worktree policy.

The file must belong to the selected project and be TS/TSX or configured JS/JSX (including their module extensions). Position mode refuses `--workspace`, imported/exported bindings, members, parameter properties, ambient/namespace/enum declarations, merged/overloaded declarations, and top-level global-script bindings. It conservatively refuses files containing direct `eval` calls (including locally bound evaluators), `with`, catch/`var` binding aliases, or script block functions with ambiguous runtime bindings. Other nested script bindings are supported. Invalid identifiers, captures, duplicate bindings and stale plans return structured refusal codes before writes; `--force` cannot override them.

The library exposes `executeRename(options, project, context?)`, returning the shared mutation outcome; pass a loaded `ProjectConfig` and either `position` or `propagate: true` in `RenameOptions`. MCP accepts the same options and defaults to preview. Existing `renameSymbol` callers retain exported-name behavior.

### `convert-export <file> <oldName> <newName>`

Convert a local export between named and default forms, preserving its private declaration name and every consumer's local binding. Exactly one name must be `default`; the other must be an explicit identifier export name.

```bash
resect convert-export src/Button.ts Button default --dry-run --json
resect convert-export src/Button.ts Button default --journal
resect convert-export src/Button.ts default Button --journal
```

Supported roots are named functions, named classes, and initialized single identifier `const` declarations. Direct exports and local export lists are supported, including aliases such as `export { Local as Public }`. Conversion uses live export aliases, preserving declaration identity, reassignment of function/class bindings, and object identity. It never turns a live binding into an `export default value` snapshot.

A lone `import { Button }` becomes `import Button`. Mixed and type-only imports retain their modifiers and local aliases. Direct re-exports change their source-side name while retaining their public API: `export { Button } from "./Button"` becomes `export { default as Button } from "./Button"`. Downstream consumers keep using the barrel's `Button` export. Comments, strings, module specifiers, import attributes and unrelated exports remain intact.

The whole operation is refused for destination export conflicts, anonymous/default expressions, `export =`, imported or direct re-export roots, mutable or destructured declarations, multiple declarators, type-only roots, and ambient, decorated, merged or overloaded declarations. Affected namespace/star/dynamic/require/mock/import-type usage, semantic JavaScript JSDoc module imports and module augmentations are also refused. Side-effect imports and `require.resolve` paths stay unchanged. Malformed or unreadable selected files, unresolved local/alias modules, required local files outside the selected project, and unresolved static consumer bindings prevent complete coverage. `--workspace` is unsupported; `--force` only relaxes the dirty-worktree guard.

Preview returns the exact edits without writing files or history. Apply rechecks every scanned source, project configuration and module resolution before writing. Before/after type checking is enabled by default; failed writes or verification restore the affected files in clean projects, including outside Git. Forced-dirty failures preserve user work and report that rollback was disabled. Successful journaled conversions can be restored with `resect undo`.

The library exports `convertExportCommand`, `executeConvertExport(options, project, context?)`, `ConvertExportOptions` and `ConvertExportResult`. The result includes `convertedExport`, exact `edits`, `updatedReferences` and structured `errors`. CLI and library calls apply by default; the MCP `convert-export` tool accepts the same selection and options and defaults to preview.

### `move-declaration <file> <target> --position <offset>`

Move one named function, type alias or interface into a new or existing TypeScript module in the same project and package. Select the declaration by a zero-based UTF-16 offset inside its name; private and directly named-exported declarations are supported.

```bash
# The offset must point inside the declaration's name in the current file.
resect move-declaration src/cart.ts src/format-price.ts --position 42 --dry-run --json
resect move-declaration src/cart.ts src/format-price.ts --position 42 --journal
```

The declaration keeps its exact body, documentation, generics and self references. Required imports are rebased, reused or merged while preserving aliases, type-only modifiers, comments and attributes. Unrelated declarations stay in the source, which imports the moved declaration back when needed. Direct static consumers and explicit re-exports follow the destination while retaining their local and public names. The source gains no compatibility re-export.

Function moves require inert initialization throughout the source and destination runtime dependency closures. Static module statements, functions, types and constants with inert literal/array/object/function initializers are supported; top-level execution, mutable declarations, classes, enums, namespaces, assets and external runtime dependencies are refused. Work inside the function body can still run when called. Type aliases and interfaces require explicit type-only dependencies and consumers; unrelated source initialization stays in place.

Local captures, binding conflicts, overloads, merged or ambient declarations, default roots, separately exported root aliases, classes/members, JavaScript/Vue roots, file-context dependencies and newly introduced cycles are refused. Affected namespace/star/dynamic/require/import-type/JSDoc/augmentation consumers and incomplete module coverage also refuse the whole operation. Imported namespace dependencies inside a supported function remain allowed. `--workspace` is unsupported, and `--force` only relaxes the dirty-worktree guard.

The destination must already belong, or qualify as a new file, under the selected tsconfig and nearest package boundary. Configuration and package manifests are never edited. Symlinks, generated/metadata paths, incompatible module formats and ambiguous file identities are refused. Preview creates no files, directories or history. Apply checks the complete source/configuration/resolution and filesystem proof before writing; new-file edits apply to an empty string.

Verification runs before and after by default. Failed writes or verification restore all changed files and remove a created destination when recovery is enabled, including outside Git. Forced-dirty failures report disabled recovery and retain user work. An explicit tsconfig `files` entry naming a nonexistent destination makes the baseline compiler check incomplete; that still prevents verified success even if the created file fixes the diagnostic. `--no-verify` explicitly skips compiler checks, while preserving semantic checks and failed-write recovery. Successful journaled moves support `undo`, including removal of created destinations and later-edit conflict checks.

The library exports `moveDeclarationCommand`, `executeMoveDeclaration(options, project, context?)`, `MoveDeclarationOptions`, `MoveDeclarationResult` and `MoveDeclarationExecutionContext`. Results include `movedDeclaration`, `createdDestination`, exact `edits`, `updatedReferences` and structured `errors`. CLI and library apply by default; MCP `move-declaration` accepts `file`, `target`, `position` and the same options, defaulting to preview.

### `analyze <file>`

Understand a module's place in your codebase.

```bash
resect analyze src/components/Button.tsx --verbose
resect analyze src/core/resolver.ts -p .
resect analyze hooks/dispatch.ts --entrypoint-globs="hooks/**"
resect analyze src/core/resolver.ts --json    # Machine-readable output
```

Shows:
- All exports from the file (name, type, line number)
- All imports used by the file (specifier, bindings, resolved path with `--verbose`)
- All files that reference this module
- Barrel files that re-export this module
- **Unresolvable imports** — specifiers that cannot be resolved, with line numbers and diagnostics
- **Project-wide unresolvable imports** — all broken imports across the entire project, shown at the end

Static imports cannot reveal exports invoked by a framework or manifest. `analyze` therefore treats recognized Next.js App Router files (for example `page`, `layout`, `route`, and metadata code files under `app/`) as externally consumed instead of recommending that their exports be deleted. Use repeatable `--entrypoint-globs` for custom filename-dispatched entrypoints such as hooks or scripts; the library and MCP surfaces accept the equivalent `entrypointGlobs` option and report `externalUsageAssumed: true`.

### `analyze-impact <source> <target>`

Scout the blast radius of a proposed move/rename **before** mutating anything. Read-only — safe to call speculatively.

```bash
resect analyze-impact src/utils/foo.ts packages/shared/src/foo.ts
resect analyze-impact src/old.ts src/new.ts --verbose
resect analyze-impact src/old.ts src/new.ts --json    # Machine-readable output
```

Reports:
- **Impacted files** — direct importers plus indirect ones reached through barrel chains
- **Workspace boundaries crossed** — source and target package when the move spans packages
- **Missing dependencies** — external imports of the source absent from the target package (for cross-package moves)
- **Breaking-risk band** — `low` / `medium` / `high`

Use this instead of running `move` and reading the fallout.

### `affected <files...>`

List every file affected by changes to the given files — their transitive importers. Read-only; useful for scoping test or lint blast radius in git hooks.

```bash
resect affected src/core/graph.ts
resect affected src/a.ts src/b.ts --workspace
resect affected src/core/graph.ts --json
```

### `find <query>`

Search for files and exports by name.

```bash
resect find User -p /path/to/project
resect find Button --type export
resect find helpers --type file
resect find User -p . --json                          # Machine-readable output
```

- Case-insensitive partial matching
- Searches filenames and export names simultaneously
- Smart sorting: exact matches first
- Use `--type file|export|all` to narrow results

### `alias <target>`

Normalize import paths using tsconfig aliases, relative paths, or the shortest option.

```bash
resect alias src/components --prefer=alias    # Convert to tsconfig path aliases
resect alias src --prefer=relative            # Convert to relative paths
resect alias . --prefer=shortest              # Pick whichever is shorter
resect alias src --prefer=alias --dry-run     # Preview changes
resect alias src --rename-specifier="@utils/Foo=@utils/foo"
```

- Processes both relative (`./foo`) and alias (`@/foo`) imports — normalizes in either direction
- Rewrites exact specifier strings with repeatable `--rename-specifier <from>=<to>` for case-only alias moves
- Handles all TypeScript/JavaScript/Vue extensions: `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs`, `.vue`
- Detects and skips changes that would create duplicate bindings
- Verification enabled by default; use `--no-verify` to skip

### `inline <barrel-file>`

Inline a pure re-export barrel: rewrite all importers to import directly from the canonical source(s), removing the barrel indirection at call sites.

```bash
resect inline src/shared/index.ts          # Rewrite all importers
resect inline src/utils/barrel.ts --dry-run  # Preview changes
resect inline src/api/index.ts --no-verify   # Skip type checking
```

- The barrel must be a **pure re-export barrel** — every statement must be `export … from "…"`. Any local declarations or `import` statements cause the command to abort with an error.
- Barrel file is **left in place** after inlining; use `unused` to identify it for later removal.
- Namespace imports (`import * as x`), dynamic imports, and multi-source barrels (re-exports from >1 canonical source per import statement) are skipped with a warning.
- Verification enabled by default; use `--no-verify` to skip.
- Supports `--force` to bypass the dirty-worktree guard and proceed past already-canonical import conflicts.

### `discover <directory>`

Map all tsconfig.json files in a project.

```bash
resect discover /path/to/monorepo --verbose
resect discover /path/to/monorepo --json    # Machine-readable output
```

Shows tsconfig inheritance, project references, file ownership, and path aliases.

### `workspace <directory>`

Discover monorepo workspace packages and their structure.

```bash
resect workspace /path/to/monorepo
resect workspace /path/to/monorepo --json
resect workspace /path/to/monorepo --verbose
```

Supports pnpm, yarn, and npm workspaces. Shows packages, entrypoints, barrel files, exports map, and internal dependencies.

### `deps <directory>`

Check — and optionally repair — dependency contracts declared by workspace packages. Packages opt in with `package.json#resect.consumerDependencies`. Analysis is read-only by default.

```bash
resect deps .                    # Report drift, conflicts, and policy issues
resect deps . --strict           # Exit non-zero when drift is found (CI mode)
resect deps . --fix --dry-run    # Preview manifest and Turbo repairs
resect deps . --fix              # Repair manifest and Turbo dependency drift
resect deps . --json             # Structured report and planned edits
```

Conflicts and malformed policies block all writes. Lockfiles refresh through the detected package manager, and a failed refresh or non-idempotent repair restores every touched file.

### `package-audit <directory>`

Trace the packages listed in `package.json#restrictedDependencies` from each public export through authored workspace modules. The report preserves subpaths and export conditions, shows the shortest eager, lazy, and type-only import chains with file and line numbers, and flags gaps in static coverage. It covers declared branches, including fallbacks. Use `--strict` to fail on restricted runtime imports or incomplete analysis.

```bash
resect package-audit packages/ui --strict
resect package-audit packages/ui --move-source apps/web/widget.ts --move-target packages/ui/src/widget.ts
resect package-audit packages/ui --node --json
```

Pass both move paths to preview the existing move planner's edits in memory. The report compares the current and proposed dependency paths. It records a planner refusal when the proposed move is blocked.

Build the package before passing `--node`. This option executes trusted package code in fresh Node processes through the applicable public `import` and `require` entrypoints. The report identifies checked, failed, and skipped targets. It checks the current build if you also request a move preview.

### `similar <directory>`

Find similar or duplicate functions across your codebase for consolidation.

```bash
resect similar src                                    # Scan for duplicates
resect similar src --threshold=0.9                    # Higher similarity required
resect similar src --strict                           # Exit code 1 if found (for CI)
resect similar src --json                             # Machine-readable output
resect similar src --name-threshold=0.5               # Require similar names too
resect similar src --same-name-only                   # Only identical names
resect similar src --skip-same-file                   # Skip same-file groups
resect similar src --skip-directives                  # Skip functions with "use server" etc.
resect similar src --min-lines=3                      # Skip thin one-liners
resect similar src --only-related-to=src/utils/foo.ts # Scope to a file/folder
resect similar src --workspace                        # Scan across all packages
```

Uses bigram Jaccard similarity on normalized function bodies. Groups are classified as `exact`, `high`, or `medium` similarity. Supports camelCase token comparison for name filtering.

### `extract-function <file> <name> --start <offset> --end <offset>`

Turn complete, contiguous statements inside a synchronous TypeScript function
into a private helper in the same file. `start` and `end` are zero-based UTF-16
offsets; `end` is exclusive. Select whole `const`/`let` declarations or expression
statements in one block. Nested blocks and shadowed bindings are supported.

```bash
resect extract-function src/cart.ts calculateTotal --start 130 --end 197 --dry-run --json
resect extract-function src/cart.ts calculateTotal --start 130 --end 197 --journal
```

Stable local reads become typed parameters. Module bindings keep their live
module access. With no escaping value, the replacement is a plain call. With
one selected value used afterward, the helper returns it and the replacement
preserves its `const` or `let` declaration. Representable generic and narrow
literal types are retained. The selected file needs a valid type context.

Extraction refuses partial ranges, name capture, multiple escaping values,
outer-binding writes, reassigned inputs, unsafe closures, unavailable types,
directives, `var`/resource declarations and control-flow statements. Async and
generator functions, nested function/class declarations, `this`, `super`,
`arguments` and dynamic evaluation are outside this slice. `--force` permits
the usual dirty-worktree policy; it cannot override semantic refusals. Source,
configuration and type dependencies are rechecked before writing.

The library exports `extractFunctionCommand`,
`executeExtractFunction(options, project, context?)`, `ExtractFunctionOptions`,
`ExtractFunctionResult` and `ExtractFunctionExecutionContext`. Results contain
`extractedFunction` selection/type metadata, exact `edits`, `updatedReferences`
and structured `errors`. CLI and library apply by default; MCP
`extract-function` accepts the same fields and defaults to preview. Apply uses
the shared verification/recovery policy and supports opt-in journal and undo.

### `change-signature <file> --position <offset> --parameters <json>`

Change one named TypeScript function declaration and its resolved direct calls
within one selected project. `position` is a zero-based UTF-16 offset inside the
function name. `parameters` describes the complete final parameter list in order;
`from` is a zero-based original parameter index. Omitted original parameters are
removed only when unused by both the body and types.

```bash
resect change-signature src/format.ts --position 16 --parameters '[{"from":1,"name":"label"},{"from":0}]' --dry-run --json
resect change-signature src/format.ts --position 16 --parameters '[{"from":1,"name":"label"},{"from":0}]' --journal
```

To append a parameter, add an entry such as
`{"name":"flag","type":"boolean","arguments":[{"file":"src/caller.ts","position":120,"value":"false"}]}`
after all retained entries. Supply exactly one primitive literal for every
original direct call, including recursive calls. Each call position points to
the original callee identifier; files resolve relative to the selected project.
The preview's `calls` list exposes these identities. An identity mapping leaves
the source unchanged.

Local/nested functions, named imports and explicit named re-export aliases are
supported. Reordering requires harmless initialized argument reads; removed
arguments must not discard effects or exceptions. Required identifier parameters
are supported; overloads, optional/default/rest/destructured parameters, methods,
constructors, escaping function values, indirect/spread/optional calls and
namespace/default/star/dynamic consumer forms refuse before writes.

Every affected context must typecheck before and after the virtual change.
TypeScript suppression comments prevent that proof; project `noCheck` does not
disable it. `--no-verify` skips only the additional project-wide verification,
and `--force` cannot override semantic refusals. Source, membership, configuration
and compiler inputs are rechecked before applying the complete plan.

The library exports `changeSignatureCommand`, `executeChangeSignature`,
`ChangeSignatureOptions`, `ChangeSignatureResult`, `ChangeSignatureExecutionContext`,
`SignatureParameter`, `SignatureCallArgument` and `SignatureCall`. Reports include
the original/final parameter mapping, `calls`, `callCount`, exact `edits`,
`updatedReferences` and structured `errors`. CLI and library apply by default;
MCP `change-signature` accepts the parameter array directly and defaults to
preview. Apply supports shared verification/recovery and opt-in journal/undo.

### `extract-common <directory>`

Consolidate duplicate functions found by `similar` into shared modules.

```bash
resect extract-common src --dry-run                         # Preview changes
resect extract-common src --group=1                         # Target specific group
resect extract-common src --output=src/shared/utils.ts      # Write to new file
resect extract-common src --output=src/shared/utils.ts --journal
resect extract-common src --threshold=1.0                   # Only exact duplicates
resect extract-common src --skip-same-file --skip-directives
```

Without `--output`, keeps one canonical copy in place and replaces all others with imports. With `--output`, writes the function to the specified destination file and rewrites all source locations to import from it.

Use `--dry-run --json` to review the complete planned `writes`, including each
file's `create`/`modify` kind and final contents. Apply with `--journal` to record
successful extraction for `resect undo`; the result includes `journalEntryId`.

### `extract-component <file> <selector> <new-file>`

Split a JSX/TSX subtree out of a component into its own typed sub-component, wiring up the props automatically.

```bash
resect extract-component src/App.tsx Card src/Card.tsx              # By JSX element name
resect extract-component src/App.tsx L12-40 src/Panel.tsx --dry-run # By line range, previewed
resect extract-component src/App.tsx Card src/Card.tsx --json
```

The selector targets the subtree to lift — either a JSX element name (`Card`) or a `Lstart-end` line range (`L12-40`). resect:
- Generates the new component file with a `PascalCase` name and a typed props interface inferred from the free variables the subtree closes over.
- Replaces the original subtree with a call to the new component, threading the captured values through as props.
- Runs `tsc --noEmit` before and after, and rolls back on regression.

Parent hook values, including state, setters, memoized results and callbacks,
become typed props when referenced. Their hook declarations stay in the parent
in their original order. A hook invocation inside the selected JSX blocks
extraction, including with `--force`, because moving the call changes its
execution context. Blocked plans write nothing. CLI writes by default
(`--dry-run` previews); the MCP tool defaults to `dryRun: true`.

The preview includes complete `writes` for both the generated module and the
rewritten source. Add `--journal` when applying to make a successful extraction
undoable. Previews, blocked plans and rolled-back extractions create no entry.

### `unused <directory>`

Find exports and files that no other file in the project imports.

```bash
resect unused src                            # Scan for unused exports
resect unused src --json                     # JSON output for tooling
resect unused src --ignore="*.test.ts"       # Exclude test files
resect unused . --entrypoint-globs="hooks/**" # Add custom entrypoints
resect unused src --verbose                  # Detailed output
```

A per-export hit is a **de-export** signal, not automatically a **delete** signal. Each result carries `internalUsage` / `internalRefCount`: when `internalUsage` is `false` the symbol is referenced nowhere and is safe to delete; when `true`, it is still called within its own file, so only the `export` keyword is redundant — deleting the symbol would break its own module. The report also returns aggregate `deadCount` and `internalOnlyCount`.

The report also includes `orphanFiles`: exported files with `noExternalUsage:true`, meaning no external file imports the module or a barrel that re-exports it. Package entrypoints from `package.json` `main`, `module`, or `exports` are excluded from this list because they are public API by definition. Recognized Next.js App Router code entrypoints and files matched by `--entrypoint-globs` are excluded from both unused-export and orphan-file verdicts; structured output records them as `excludedEntrypointFiles` / `excludedEntrypointFileCount`. This top-level JSON schema is experimental during the 1.x series and is marked with `schemaVersion: "1-experimental"`.

This built-in handling is deliberately location-aware: an `app/api/example/route.ts` handler is framework-consumed, while an ordinary `lib/route.ts` remains analyzable. For frameworks, manifests, or dispatchers outside the built-in App Router conventions, configure one or more entrypoint globs rather than trusting static-import-only delete advice.

Usage is counted across **every tsconfig discovered in the project**, not just the one that resolves for the scan directory — so an export consumed only by a sibling config (e.g. `scripts/` on a `tsconfig.scripts.json`) is not falsely reported dead. The scanned set is returned as `scannedConfigs` / `scannedFileCount`. The `--ignore` glob excludes files only as reported *candidates*; ignored files (e.g. tests) still count as *usage* sources, so a test-only export is not reported dead.

Correctly handles aliased imports, namespace imports, dynamic imports, re-exports, and type-only imports.

### `mock-cleanup <directory>`

Find stale keys in mock factory objects after an export has been removed from the mocked module.

```bash
resect mock-cleanup src
resect mock-cleanup src --json
resect mock-cleanup src --fix
```

The audit scans `jest.mock`, `vi.mock`, `vitest.mock`, and Bun `mock.module` calls whose factory returns an object literal. Keys that no longer match exports on the mocked module are reported with `file:line` and the mocked specifier. Spread, computed, async, and non-object-literal factories are reported as skipped because cleanup cannot prove their semantics.

`--fix` removes only orphan keys, leaves the mock call in place even when the factory becomes empty, runs `tsc --noEmit`, and rolls back if type checking regresses.

### `test-relocation <directory>`

Find stranded or misnamed test files from their project imports.

```bash
resect test-relocation src
resect test-relocation src --json
resect test-relocation src --fix
resect test-relocation src --convention-threshold=0.8
```

The report detects tests that import one subject directory but live elsewhere, and tests whose basename does not match the subject module they import most. Suggestions follow the local test-placement convention: `__tests__/` when that pattern is the majority, otherwise alongside the subject. `--fix` uses the normal move pipeline and runs one closing typecheck.

### `naming <directory>`

Audit per-directory filename casing conventions and report outliers.

```bash
resect naming src
resect naming src --json
resect naming src --majority-threshold=0.8
resect naming src --include-tests
resect naming src --fix --dry-run
resect naming src --fix
```

The report groups files by directory, finds the local majority casing (`camelCase`, `PascalCase`, `kebab-case`, or `snake_case`), and flags files whose basename does not match that convention unless the primary export kind justifies the current casing. For example, a `PascalCase` class file can sit in a mostly `camelCase` directory without being reported, while a `PascalCase` function file is suggested as `camelCase`.

`--fix` renames the flagged files to their suggested names through the move pipeline — case-only renames use the two-step rename, and relative and alias importers are rewritten. It refuses a dirty worktree unless `--force`, runs a single closing `tsc --noEmit` gate, and rolls back every rename on new type errors or incomplete verification. Preview with `--fix --dry-run`. The MCP `naming` tool exposes `fix`/`dryRun`/`force` and defaults `dryRun` to `true`.

### `organise <directory>`

Audit folder organisation and basename collisions (read-only).

```bash
resect organise src
resect organise src --json
resect organise src --ignore="*.generated.ts"
```

Reports **misplaced files** (a non-test file whose only importers live in a single subdirectory it sits outside of) and **basename collisions** (files sharing a basename that export same-named symbols with structurally different signatures).

### `audit <directory>`

Analyze module health metrics: fan-out, fan-in, instability, large export surfaces, and circular dependencies (read-only).

```bash
resect audit src
resect audit . --json
resect audit . --workspace
resect audit src --fan-out-threshold=8 --export-threshold=5
```

Fan-out is the number of distinct modules a file imports; fan-in is the number of distinct files importing it; instability is `fanOut / (fanIn + fanOut)` (0 = stable, 1 = unstable). Tune `--fan-out-threshold`, `--fan-in-threshold`, and `--export-threshold` to widen or narrow what gets flagged.

### `barrel <directory>`

Analyze barrel files (index.ts re-export hubs) and surface consumer-facing problem cases (read-only).

```bash
resect barrel src
resect barrel . --json
resect barrel . --workspace
```

The headline finding is **sub-path export shadowing**: a file reachable through a barrel that ALSO has a dedicated package `exports` sub-path entry (e.g. `"./cn"`). Consumers should import via the sub-path specifier (`@scope/utils/cn`), not the package root barrel, and a cross-package `move` should target that sub-path rather than collapsing to the root (see [#93](https://github.com/mherod/resect/issues/93)). It also reports **wildcard re-exports** (`export * from`) that obscure a package's public surface, **barrel chains** (barrels re-exporting other barrels), and **unused barrels** (no importers). Per barrel it returns entry counts by kind, distinct source-module count, and consumer count.

### `tidy <directory>`

Compose structural findings into one tidyup report, with guarded fix mode.

```bash
resect tidy src --experimental
resect tidy src --experimental --json
resect tidy src --experimental --fix
resect tidy src --experimental --fix --dry-run
resect tidy src --experimental --fix=dead-exports
resect tidy src --experimental --fix=alias-normalisation --alias-prefer=relative
resect tidy src --experimental --scope src/core
resect tidy src --experimental --json --out tidy-report.json
```

In the 1.x series, `--experimental` is required. The JSON schema is versioned as `1-experimental` and may change before 2.0. By default it runs `unused`, `similar`, and `audit` as one read-only pipeline, emits grouped findings plus a summary, and supports `--scope` filtering. `--fix` applies safe categories only: currently `dead-exports` de-exports internally-used unused symbols, while `alias-normalisation` is reserved for the alias cleanup slice. Pass `--fix=<comma-separated-categories>` to opt into an explicit category list. `--fix --dry-run` runs the planners and returns aggregated `edits` without writing. Fix mode refuses dirty worktrees unless `--force`, aborts when planned writes exceed `--max-changes`, runs a closing typecheck, and rolls back if verification regresses or is incomplete.

## Codex and Claude Code plugin

The shared plugin in [`plugins/resect`](plugins/resect) packages Resect's MCP
connection and five skills covering all 24 commands. It supports
Codex's portable Agent Plugins format, its compatibility manifest, and Claude
Code's plugin format. Both marketplace catalogs point to this same directory.

| Skill | Capabilities |
| --- | --- |
| [`analyze`](plugins/resect/skills/analyze/SKILL.md) | Symbol lookup, dependency/impact analysis, affected files, coupling, unused code, similarity, and barrels |
| [`refactor`](plugins/resect/skills/refactor/SKILL.md) | Single/batch moves, export renames, barrel inlining, shared-code and JSX extraction, transforms, and library integration |
| [`cleanup`](plugins/resect/skills/cleanup/SKILL.md) | Import normalization/redirects, filename casing, test relocation, mock cleanup, layout suggestions, and every tidy category |
| [`workspace`](plugins/resect/skills/workspace/SKILL.md) | Tsconfig/default discovery, package maps, consumer dependency repairs, and restricted public-export audits |
| [`undo`](plugins/resect/skills/undo/SKILL.md) | Journal setup, entry selection, guarded recovery, and verification |

### Prerequisites

Install Bun and Resect on the machine running the agent, and make both `bun`
and `resect-mcp` available on that application's `PATH`:

```bash
pnpm add --global @mherod/resect
resect --version
```

These skills target Resect 1.9.0 or later. The plugin uses the installed
`resect-mcp` executable; it does not bundle dependencies, install packages on
startup, or depend on the location of a source checkout. It requires a local
execution environment. Restart the host after changing its PATH.

### Install from a checkout

From this repository's root, register its local marketplace and install the
plugin in the client you use:

```bash
# Codex
codex plugin marketplace add .
codex plugin add resect@resect

# Claude Code
claude plugin marketplace add .
claude plugin install resect@resect
```

After these files are available on the remote repository, the marketplace
source can instead be `mherod/resect` for either client. Refresh/restart the
client after installation. Claude Code can also load the bundle for a single
session with `claude --plugin-dir ./plugins/resect`.

Ask the agent to use Resect to analyze a module, move or rename an export, repair
workspace contracts, clean up imports, or undo a journaled change. In Claude Code
the skills are `/resect:analyze`, `/resect:refactor`, `/resect:cleanup`,
`/resect:workspace`, and `/resect:undo`. They preview authorized changes, preserve
scope, and retain Resect's verification and worktree guards. Focused references
explain advanced modes and differences between MCP, CLI, and library calls.

All 24 commands expose their functional CLI options through MCP, including
workspace scans, related-path filters, similarity exclusions and strict mode,
explicit component-extraction projects, and report-only cleanup. MCP uses
camelCase arguments (`onlyRelatedTo`, `dryRun`) and structured results; CLI
presentation flags remain in the shell. Mutating MCP tools retain safe preview
defaults. The library exports shared data-returning query and refactoring APIs.

If you already registered Resect directly with `claude mcp add` or
`codex mcp add`, use either that registration or the plugin's server to avoid
duplicate tool listings. Installing the plugin does not remove an existing
registration.

### Package layout and validation

```text
.agents/plugins/marketplace.json       Codex catalog
.claude-plugin/marketplace.json        Claude Code catalog
plugins/resect/
├── plugin.json                       Portable manifest
├── mcp.json                          Portable stdio configuration
├── .codex-plugin/plugin.json         Codex compatibility manifest
├── .claude-plugin/plugin.json        Claude Code manifest
├── .mcp.json                         Shared compatibility stdio configuration
├── assets/logo.png                   Shared plugin and README logo
└── skills/{analyze,refactor,cleanup,workspace,undo}/
    ├── SKILL.md
    └── references/                   Advanced guidance where needed
```

The npm tarball includes the plugin bundle and both catalogs. The plugin version
advances independently of the CLI package so skill-only updates can be delivered;
keep all three plugin manifests in sync. Each skill declares its primary commands
in `metadata.resect-commands`; the coverage test requires every public command
to have exactly one primary skill. Validate the package with:

```bash
bun test scripts/plugin-package.test.ts scripts/plugin-skills.test.ts --parallel=4
pnpm run verify:size
claude plugin validate ./plugins/resect
claude plugin validate ./.claude-plugin/marketplace.json
```

The tests check manifest/catalog agreement, command coverage, bundled references,
and MCP examples against registered schemas. They also exercise an MCP handshake,
complete tool discovery, and a refactoring preview through the configured
executable. The size guard checks that the tarball contains the plugin files.
A missing executable or an empty MCP response is a setup failure, not a successful
connection.

Use a `json mcp-call` code fence for skill examples containing MCP `name` and
`arguments`; the schema check rejects unknown tools and unsupported inputs.

See the [OpenAI packaging guide](https://developers.openai.com/plugins/build/plugins)
and [Claude Code manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)
for the host formats.

## MCP Server (Claude Code)

resect ships a stdio [Model Context Protocol](https://modelcontextprotocol.io) server, `resect-mcp`, that exposes both its analysis and refactoring capabilities as MCP tools. Point Claude Code (or any MCP client) at it and let the agent explore — and safely refactor — your codebase directly.

**Read-only tools:**

| Tool | Description |
|------|-------------|
| `find` | Find files and exports by name |
| `analyze` | A module's exports, imports, referencing files, barrel re-exports, unresolvable + unused exports |
| `analyze-impact` | Blast radius of a proposed move/rename: impacted files, boundaries crossed, missing deps, breaking-risk band |
| `discover` | tsconfig files, extends chains, project references, path aliases, file ownership |
| `workspace` | Monorepo packages, entrypoints, exports maps, barrel files |
| `audit` | Module health: fan-out, fan-in, instability, large export surfaces, cycles |
| `barrel` | Barrel-file health: sub-path export shadowing (#93), wildcard re-exports, chains, unused barrels |
| `unused` | Exports and files no other file imports, flagged as de-export vs delete plus `orphanFiles` |
| `similar` | Similar/duplicate functions, type aliases, and interfaces |
| `test-relocation` | Stranded or misnamed tests with suggested colocated moves; dry-run by default |
| `naming` | Per-directory filename casing outliers with suggested filenames |
| `organise` | Misplaced files and basename collisions across a source tree |

**Mutating tools** (default to `dryRun: true` — callers preview before applying):

| Tool | Description |
|------|-------------|
| `move` | Move a file and rewrite every import (relative, alias, cross-package barrel) |
| `move-declaration` | Move one selected function, type alias or interface within a project/package |
| `rename` | Rename an export, propagate through unaliased consumers, or select a local binding by `position` |
| `convert-export` | Convert named/default exports while preserving local bindings and explicit barrel APIs |
| `undo` | Preview or restore the latest or a named journaled operation |
| `alias` | Normalize import specifiers to `alias`, `relative`, or `shortest` style |
| `inline` | Inline a pure re-export barrel, retargeting all importers to the canonical source |
| `mock-cleanup` | Remove orphan mock factory keys with typecheck rollback |
| `tidy` | Apply safe grouped tidy fixes with typecheck rollback |
| `extract-common` | Consolidate duplicate functions into one canonical copy and rewrite callers |
| `extract-function` | Turn selected statements into a typed same-file helper with zero or one returned value |
| `change-signature` | Change required parameters and every resolved direct call with evaluation and type checks |
| `extract-component` | Split a JSX subtree into a typed sub-component, threading captured values as props |

Each mutating tool:

- Defaults to `dryRun: true`; pass `dryRun: false` to apply.
- `move`, `move-declaration`, `rename`, `convert-export`, `extract-function`, `change-signature`, `alias`, and `tidy` return exact `edits` (`file`, `start`, `end`, `oldText`, `newText`) alongside their command-specific metadata.
- `move`, `move-declaration`, `rename`, `convert-export`, `extract-function`, `change-signature`, `alias`, `inline`, `extract-component`, `extract-common`, and `tidy` accept `journal: true`; `undo` accepts the returned entry ID and defaults to a non-mutating preview.
- When `dryRun: false` and `verify: true` (the default), runs `tsc --noEmit` before AND after and returns the diagnostic delta as `typecheck: { success, errorsBefore, errorsAfter, newErrors, fixedErrors, verificationIncomplete }` — the caller sees exactly which type errors the refactor introduced or fixed and whether both checks completed.
- Refuses to mutate a dirty worktree unless `force: true` (returned as a structured error, never as a process exit).

`extract-common` defaults to `dryRun: true` like the other mutating tools and returns the extraction plan (canonical copy, removed duplicates, complete planned `writes`, modified files, and the typecheck delta when applied). All extraction tools accept opt-in `journal: true` and report the recorded `journalEntryId` after successful application. `extract-common` skips any group whose consolidation would create a circular import.

### Setup

The `resect-mcp` binary is installed alongside the `resect` CLI, so a global install gives you both:

```bash
npm install -g @mherod/resect
```

Register it with Claude Code (user scope makes it available in all your projects):

```bash
claude mcp add -s user resect -- resect-mcp
```

Verify the connection:

```bash
claude mcp get resect
# resect:
#   Scope: User config (available in all your projects)
#   Status: ✓ Connected
```

Claude can now call the resect tools (`find`, `analyze`, `audit`, …) directly. To scope the server to a single repo instead, drop `-s user` (local scope) or commit a `.mcp.json` at the repo root:

```json
{
  "mcpServers": {
    "resect": {
      "command": "resect-mcp"
    }
  }
}
```

To remove it: `claude mcp remove resect -s user`.

### Codex CLI

Register the same `resect-mcp` binary with [Codex](https://github.com/openai/codex) as a global stdio server:

```bash
codex mcp add resect -- resect-mcp
```

Verify it's registered:

```bash
codex mcp get resect
# resect
#   enabled: true
#   transport: stdio
#   command: resect-mcp
```

To remove it: `codex mcp remove resect`.

> **Tip:** every tool accepts an absolute `directory`/`project`/`file` path, so the server's working directory doesn't matter — point it at any project on disk.

## Programmatic API

`scanExports(sourceFile)` returns visible export names. Its optional
`ExportInfo.from` field contains the literal module specifier for explicit named
and namespace re-exports (`export { x as y } from "./source"` and
`export * as ns from "./source"`). Local declarations and local export lists omit
the property, including an imported binding exported by a later local list.
This field describes syntax; it does not resolve the ultimate declaration owner.
Bare `export *` statements still produce no named entries. `analyze` and `find`
preserve this metadata in their structured CLI, MCP and library reports; human
output and export membership remain unchanged.

Use `entry.from !== undefined` to recognize an explicit re-export (including an
empty literal). Complete alias and origin traversal still requires barrel and
dependency-graph information.

resect is also an importable library — the third entry point alongside the `resect` CLI and the `resect-mcp` server. Every command is exported as a `<name>Command` function plus the underlying pure compute seams (`analyze`, `findUnusedExports`, `analyzeBarrels`, `moveModule`, `executeUndo`, `buildAuditReport`, …) and their option/report types.

```ts
import { analyze, findUnusedExports, setRuntime, nodeRuntime } from "@mherod/resect";

// On Node (not Bun), select the Node runtime before any filesystem-touching call.
setRuntime(nodeRuntime);

const result = await analyze("src/core/graph.ts");
const { unused } = await findUnusedExports("src");
```

Under Bun the default runtime works out of the box; subpath entry points `@mherod/resect/bun`, `@mherod/resect/node`, and `@mherod/resect/runtime` expose the runtime adapters directly.

## Features

- **AST-level precision** — Uses TypeScript Compiler API, not regex (see [AST Node Coverage](./CLAUDE.md#ast-node-coverage) for the full node-kind support matrix)
- **Type-safe refactoring** — Runs `tsc --noEmit` before and after changes
- **Full import coverage** — Named, default, namespace, dynamic, require, require.resolve
- **Test mock support** — jest.mock(), vi.mock(), vitest.mock(), mock.module()
- **Path alias preservation** — Respects your tsconfig paths
- **Barrel file intelligence** — Recursively resolves re-export chains to find deep dependencies
- **Monorepo-native** — First-class support for pnpm, yarn, and npm workspaces
- **Cross-package moves** — The hard problem, solved
- **Import splitting** — Handles mixed imports from barrels correctly
- **CLI move builds** — Attempts available source and destination package builds on cross-package moves
- **Dry-run mode** — Preview everything before committing
- **Operation journal and undo** — Opt in to a bounded local history and safely reverse the latest or a named mutation
- **Unresolvable import detection** — Surfaces broken imports with file, line, and specifier
- **Modern extension support** — Handles `.mts`, `.cts`, `.mjs`, `.cjs` in addition to classic extensions
- **Similarity detection** — Find duplicate/similar functions using bigram Jaccard on normalized ASTs
- **Automated extraction** — Consolidate duplicates by extracting to shared modules with import rewriting
- **Smart filtering** — Name similarity, body line count, directive detection, same-file exclusion, path scoping
- **MCP server** — Exposes analysis (`find`, `analyze`, `audit`, `unused`, …) and refactoring (`move`, `rename`, `alias`, `tidy`) to AI agents over the Model Context Protocol, with `dryRun` defaults and typecheck gates on every mutation

## Options

| Option | Short | Description |
|--------|-------|-------------|
| `--help` | `-h` | Show help message |
| `--version` | `-v` | Show version |
| `--dry-run` | `-n` | Preview changes without modifying files |
| `--project` | `-p` | Path to project directory or tsconfig.json |
| `--verbose` | | Enable detailed output |
| `--verify` | | Enable type checking verification, overriding project config |
| `--no-verify` | | Skip type checking verification (not recommended) |
| `--force` | | Proceed past the dirty-worktree guard and similarity/conflict blocks (mutating commands) |
| `--journal` | | Record a successful mutation or a plain move retained after failed verification for later undo |
| `--fix` | | Apply suggested fixes (deps, mock-cleanup, test-relocation, naming, tidy) |
| `--transform` | | Apply AST rewrites from a config during a move; takes a value: `--transform=.resect/transforms.js` |
| `--batch` | | Apply move pairs from a JSON manifest using one shared project context |
| `--position` | | Select a local rename target or top-level declaration to move by zero-based UTF-16 source offset |
| `--propagate` | | Rename unaliased consumers and named re-export chains in one project |
| `--extensions` | | File-extension policy for rewritten specifiers: `preserve` or `explicit` |
| `--type` | `-t` | Filter find results by type: `file`, `export`, or `all` |
| `--prefer` | | Import-specifier strategy: `alias`, `relative`, or `shortest`. Required by `alias`; optional on `move`, where omitting it preserves each importer's existing style |
| `--rename-specifier` | | Exact alias rewrite pair `<from>=<to>`; repeat for batch rewrites |
| `--json` | | Output in JSON format (workspace/similar) |
| `--threshold` | | Similarity threshold 0.0–1.0 (similar/extract-common) |
| `--strict` | | Exit with error if similar functions found (CI mode) |
| `--name-threshold` | | Name similarity threshold (similar/extract-common) |
| `--same-name-only` | | Only group functions with identical names |
| `--skip-same-file` | | Skip groups where all functions are in the same file |
| `--skip-directives` | | Skip functions with compile-time directives |
| `--min-lines` | | Minimum function body lines to include |
| `--only-related-to` | | Scope results to a file, folder, or glob pattern |
| `--max-groups` | | Maximum groups to display (similar) |
| `--group` | | Target a specific group number (extract-common) |
| `--start` / `--end` | | Required UTF-16 half-open statement range (extract-function) |
| `--parameters` | | Ordered JSON parameter mapping (change-signature) |
| `--output` | `-o` | Write extracted functions to this file (extract-common) |
| `--workspace` | | Scan across all workspace packages |
| `--skip-wrappers` | | Skip thin wrapper functions (similar/extract-common) |
| `--kinds` | | Restrict similar scan to `function`, `type`, `interface` (comma-separated) |
| `--bucket` | | Restrict similar output to `exact`, `high`, or `medium` |
| `--format` | | Output format for `similar`: `compact` |
| `--ignore` | | Glob of files to exclude as reported candidates (unused/organise) |
| `--entrypoint-globs` | | Extra globs treated as public entrypoints (analyze/unused); repeatable |
| `--fan-out-threshold` | | Flag files importing more than N modules (audit/tidy) |
| `--fan-in-threshold` | | Flag files imported by more than N files (audit/tidy) |
| `--export-threshold` | | Flag files exporting more than N symbols (audit/tidy) |
| `--majority-threshold` | | Fraction of a directory that sets the majority casing (naming) |
| `--min-siblings` | | Minimum sibling files before a directory's casing is judged (naming) |
| `--include-tests` | | Include test files in the naming audit |
| `--convention-threshold` | | Confidence threshold for test-placement convention (test-relocation) |
| `--experimental` | | Opt into experimental output (required by `tidy` in 1.x) |
| `--fix-category` | | Explicit tidy fix categories, e.g. `dead-exports` (repeatable) |
| `--alias-prefer` | | Alias strategy used by `tidy --fix=alias-normalisation` |
| `--scope` | | Restrict `tidy` findings to a sub-path |
| `--out` | | Write the `tidy` JSON report to this file |
| `--max-changes` | | Ceiling on writes a `tidy --fix` run may apply before aborting |

## How It Works

1. **Load project** — Parse tsconfig.json, extract compiler options and path aliases
2. **Discover workspace** — Find all packages, barrel files, and tsconfigs
3. **Build dependency graph** — Scan all files, create import/importedBy maps with recursive barrel resolution
4. **Find references** — Query graph for files importing target module (direct and through barrels)
5. **Calculate changes** — Determine new specifiers, split imports if needed, identify removals
6. **Apply updates** — Modify source text at precise AST node positions
7. **Update barrels** — Add exports to destination, remove from source
8. **Rebuild packages** — The CLI move attempts the source and destination builds
9. **Verify types** — Run tsc to ensure no breaking changes

## Development

```bash
pnpm install         # Install dependencies
pnpm test            # Run tests
pnpm run lint        # Lint and format with Biome
pnpm run typecheck   # Type check with tsc
pnpm run build       # Compile to standalone binary
```

## License

PolyForm Noncommercial 1.0.0.

Commercial use, resale, or repurposing for commercial gain requires prior
written permission from Matthew Herod. Commercial licensing inquiries:
matthew.herod@gmail.com.
