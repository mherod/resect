<img src="plugins/resect/assets/logo.png" alt="Resect logo" width="96" height="96">

# resect

Resect moves modules and renames exports in TypeScript and JavaScript projects. Preview which callers change, including imports through path aliases and barrel files. Run it from the terminal, a coding agent, or your own scripts.

**[Preview your first move](#quick-start)** · [Command reference](#commands) · [Agent setup](#codex-and-claude-code-plugin) · [Library API](#programmatic-api)

## Install

Both `resect` and `resect-mcp` require [Bun](https://bun.com/docs/installation) on `PATH`. With pnpm, install the published package and check the CLI version.

```sh
pnpm add --global @mherod/resect
resect --version
```

With Bun alone, run `bun add --global @mherod/resect`. With npm, run `npm install -g @mherod/resect`. Put the package manager’s global bin directory on `PATH`.

## Quick Start

To try the [published 1.9.0 release](https://github.com/mherod/resect/tree/v1.9.0), run this in a shell where you can create a new folder. It sets up two TypeScript files and previews moving the formatter.

```sh
mkdir resect-demo && cd resect-demo && {
  printf '%s\n' '{"include":["**/*.ts"]}' > tsconfig.json
  printf '%s\n' 'export const format = (n: number) => String(n);' > format.ts
  printf '%s\n' 'import { format } from "./format";' \
    'export const label = format(42);' > report.ts
  resect move format.ts text/format.ts --dry-run
}
```

The preview lists `report.ts` as the one file that imports the formatter and shows the following change.

```diff
-import { format } from "./format";
+import { format } from "./text/format";
```

Both files are still in place. Add `--json` for machine-readable edits. To apply a move in your own project, review the preview, start from a clean Git worktree, and rerun the command without `--dry-run`.

The sections below describe the development checkout. For the commands and options in npm 1.9.0, see the [release README](https://github.com/mherod/resect/blob/v1.9.0/README.md).

### Dry-run diffs and structured edits

`move`, `move-directory`, `move-declaration`, `delete-declaration`, `rename`, `convert-export`, `extract-function`, `extract-type`, `extract-constant`, `inline-constant`, `extract-interface`, `change-signature`, `introduce-parameter`, and `alias` print unified diff hunks during a dry run. Add
`--json` to receive the same plan as an `edits` array. `tidy --fix --dry-run`
aggregates the selected fix categories into this schema. A dry run leaves project sources in place. An explicit `tidy --out <path>` still writes the requested report.

```json
{
  "edits": [
    {
      "file": "report.ts",
      "start": 0,
      "end": 35,
      "oldText": "import { format } from \"./format\";\n",
      "newText": "import { format } from \"./text/format\";\n"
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

For `tidy --fix`, the preview combines text changes and sequential moves into
one edit per changed file. When a file moves, apply its edit at the final path
using the original source content. A move with unchanged contents needs no
text edit. `--max-changes` counts planned fixes, so two fixes can share one edit.

For `move-directory`, relocate the reported `movedDirectory` first, preserving
its relative tree, then apply the edits at their final paths. `movedFiles` lists
every file, including files whose contents do not change.

The MCP `move`, `move-directory`, `move-declaration`, `delete-declaration`, `rename`, `convert-export`, `extract-function`, `extract-type`, `extract-constant`, `inline-constant`, `extract-interface`, `change-signature`, `introduce-parameter`, `alias`, and `tidy` tools return the identical
five-field `edits` schema when `dryRun: true`.

## Why resect?

A move can change more than the import path in the nearest caller. Resect uses the TypeScript Compiler API to follow re-exports, split mixed imports from a barrel, and select a destination package's public import path. Developers and coding agents can review these edits before applying them.

## Operation journal and undo

Add `--journal` to an applied `move`, `move-directory`, `move-declaration`, `delete-declaration`, `rename`, `convert-export`, `extract-function`, `extract-type`, `extract-constant`, `inline-constant`, `extract-interface`, `change-signature`, `introduce-parameter`, `alias`, `inline`,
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
current. Directory undo also rejects unrecorded files or empty directories
inside the moved tree, even with `--force`; move or remove those additions
yourself before undoing the recorded relocation.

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

When moving a module between workspace packages, preview the move from the workspace root. Use your actual source and destination paths.

```sh
resect move apps/web/src/utils/date.ts packages/shared/src/date.ts --dry-run
```

### What happens automatically

Resect discovers pnpm, Yarn, or npm workspaces and uses the destination package's public import path for consumers. It updates supported references and re-exports. A caller that imports two names from a barrel can keep one there while the other follows the moved module.

```diff
-import { formatDate, makeAuthorUrl } from "@/lib/utils";
+import { formatDate } from "@scope/shared";
+import { makeAuthorUrl } from "@/lib/utils";
```

On an applied single-file cross-package move, the CLI attempts the source and destination build scripts when available. It compares TypeScript diagnostics before and after by default. A plain move can leave edits on disk if verification fails or cannot finish. Inspect the reported diagnostics and Git diff.

If package entrypoints load generated JavaScript or declarations, build providers before their dependents, then check the changed import from a consuming package. A single-file MCP move leaves these builds to the caller.

### No more duplicate export errors

When a source barrel contains `export * from "./moved-file"`, Resect removes that re-export as part of the cross-package move. Re-exporting the whole destination package there could introduce unrelated or duplicate names.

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

The equivalent JSON shape works in `.resect/config.json`. Resect resolves `transformConfigPath` relative to the config file's directory. All keys are optional.

| Setting | Values and default when omitted |
| --- | --- |
| `prefer` | `alias`, `relative`, or `shortest`. Same-package moves preserve the existing import style by default. |
| `ignore` | A nonempty glob. Without it, the command uses its usual scan filters. |
| `verify` | Boolean. Verified refactors enable compiler checks by default. |
| `transformConfigPath` | A nonempty path. Moves apply no transform rules unless a config or explicit `--transform` supplies them. |
| `commands` | An object keyed by command name, containing any of these four settings. |

An explicit CLI flag or MCP argument takes priority over a command-specific default, then a global default, then built-in behavior. Settings apply where the command supports them. Use `--verify` or `--no-verify` for a single invocation. `resect discover <directory>` reports the config it found and the resolved defaults.

## Commands

Run `resect --help` to list the commands in your installation and `resect move --help` for command-specific arguments. Since npm 1.9.0, this checkout has added `package-audit`, `convert-export`, `move-directory`, `move-declaration`, `delete-declaration`, `extract-function`, `extract-type`, `extract-constant`, `inline-constant`, `extract-interface`, `change-signature`, and `introduce-parameter`. It also adds local and propagated renames, additional journaling, and expanded MCP options. [Install the development checkout](#install-a-development-checkout-globally) to run the newer commands.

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

**Development checkout.** Add `--propagate` to rename unaliased consumer bindings and their resolved references, following direct named re-exports and imported bindings exposed through local export lists. The default keeps consumer names by introducing aliases. Explicit aliases—including `Old as Old`—retain their local or public names in propagation mode. Renaming an explicitly aliased root export changes only its public name, leaving the private declaration intact.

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

The file must belong to the selected project and be TS/TSX or configured JS/JSX (including their module extensions). Lexical position targets refuse `--workspace`, imported/exported bindings, parameter properties, ambient/namespace/enum declarations, merged/overloaded declarations, and top-level global-script bindings. They conservatively refuse files containing direct `eval` calls (including locally bound evaluators), `with`, catch/`var` binding aliases, or script block functions with ambiguous runtime bindings. Other nested script bindings are supported. Invalid identifiers, captures, duplicate bindings and stale plans return structured refusal codes before writes; `--force` cannot override them.

**Private class members.** Position mode also selects `#private` and TypeScript
`private` fields or implemented methods, including static members and accesses
inside nested closures. Select the declaration or a resolved access. Preserve
the leading `#` in both names for hash-private members. For example, `#cache`
starts at offset 19 in `export class Box { #cache = 1; read() { return this.#cache; } }`:

```bash
resect rename src/box.ts '#cache' '#value' --position 19 --dry-run --json
resect rename src/box.ts '#cache' '#value' --position 19 --journal
```

Private rename binds the complete selected project and preserves unrelated
classes, lexical bindings, object keys, strings and comments. It refuses
public/protected members, accessors, parameter properties, ambient/abstract or
overloaded declarations, decorated/merged classes and classes with an `extends`
clause. Existing or inherited members, runtime prototype keys and nested
private-name capture are conflicts.
TypeScript-private keys accessed through computed expressions, reflection,
casts, spreads, or calls, constructors and tagged templates receiving a possible
instance cannot establish complete coverage and are refused. Widened types and
nested object/array arguments and factories exposing an instance retain that
restriction. An unrelated string key cannot address a hash-private member.
Missing or suppressed diagnostics, uncovered executable dependencies and
unsafe physical aliases also refuse. These semantic and freshness checks still
run with `--no-verify` or `--force`; the flags retain their established additional
verification and dirty-worktree meanings. Private rename shares exact previews,
recovery, opt-in journal and guarded undo with the other rename modes.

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

### `move-directory <source> <target>`

Relocate one nonempty directory of TypeScript/JavaScript sources inside the
same selected project and package. Nested paths and empty child directories
are preserved; imports, re-exports and supported module references follow the
complete final file map.

```bash
resect move-directory src/cart src/domain/cart --dry-run --json
resect move-directory src/cart src/domain/cart --journal
resect move-directory src/cart src/Cart --journal
```

The destination must be absent, except for a case-only change of the selected
directory's basename. Existing-tree merging, nested roots, symbolic/hard links, special
files, assets/configs, package/project crossings, generated output and protected
entrypoints refuse before writes. Every source and destination must belong to
the selected tsconfig. Unknown module coverage or changed sources, consumers,
configuration, entrypoints and filesystem boundaries invalidate the plan.
Import-type expressions requiring a rewrite are currently refused; static
`import type` declarations are supported.
`--workspace` and `--transform` are unsupported; `--prefer` and `--extensions`
retain the existing specifier preferences.

Apply uses one worktree guard and before/after verification transaction.
Failed writes or verification restore the original tree, casing, contents,
outside importers and newly created parents when recovery is enabled. A forced
dirty worktree keeps the established disabled-rollback policy; failures report
actual `retainedPaths`, including a temporary rename path if recovery fails.
This recovery contract does not promise an atomic filesystem operation.

`--journal` records one operation with the complete file map and directory
metadata. Undo preserves the existing later-edit guards and refuses unrecorded
tree additions even with force. Failed undo verification restores the applied
tree and leaves its history entry active.

The library exports `moveDirectoryCommand`, `executeMoveDirectory`,
`serializeMoveDirectoryOutcome`, `MoveDirectoryOptions`, `MoveDirectoryResult`
and `MoveDirectoryExecutionContext`. Results include `movedDirectory`,
`movedFiles`, relative `directories`, `coverage`, exact `edits`,
`updatedReferences` and structured `errors`. CLI/library apply by default;
MCP accepts `source`, `target` and matching options and defaults to preview.

### `move-declaration <file> <target> --position <offset>`

Move one named function, type alias or interface into a new or existing TypeScript module in the same project and package. Select the declaration by a zero-based UTF-16 offset inside its name; private and directly named-exported declarations are supported.

```bash
# The offset must point inside the declaration's name in the current file.
resect move-declaration src/cart.ts src/format-price.ts --position 42 --dry-run --json
resect move-declaration src/cart.ts src/format-price.ts --position 42 --journal
# Include explicitly selected helpers/types in the same atomic move.
resect move-declaration src/cart.ts src/format-price.ts --position 120 --with-position 6 --with-position 42 --dry-run --json
```

The declaration keeps its exact body, documentation, generics and self references. Required imports are rebased, reused or merged while preserving aliases, type-only modifiers, comments and attributes. Unrelated declarations stay in the source, which imports the moved declaration back when needed. Direct static consumers and explicit re-exports follow the destination while retaining their local and public names. The source gains no compatibility re-export.

Use repeatable `--with-position` (MCP/library `additionalPositions`) for an explicit group from the same source. Every required helper or type must be selected; an incomplete selection reports its exact closure without edits. Groups also accept initialized single-binding `const` helpers with inert values. They preserve declaration order, attached comments, mutual recursion and shared object identity. Additional private helpers remain private unless remaining source references require an export and import-back; the preview shows both effects before application.

Value moves require inert initialization throughout the source and destination eager runtime dependency closures. Static module statements, functions, types and constants with inert literal/array/object/function initializers are supported; top-level execution, mutable declarations, classes, enums, namespaces, assets and external eager runtime dependencies are refused. Work inside function bodies can still run when called. Literal dynamic imports stay lazy and inline import types retain their resolved identity without runtime loads. Type aliases and interfaces require explicit type-only dependencies and consumers; unrelated source initialization stays in place.

Unselected local captures, binding conflicts, overloads, merged or ambient declarations, default roots, separately exported root aliases, classes/members, JavaScript/Vue roots, file-context dependencies and newly introduced cycles are refused. Affected namespace/star/dynamic/require/import-type/JSDoc/augmentation consumers and incomplete module coverage also refuse the whole operation. Imported namespace dependencies inside a supported function remain allowed. `--workspace` is unsupported, and `--force` only relaxes the dirty-worktree guard.

The destination must already belong, or qualify as a new file, under the selected tsconfig and nearest package boundary. Configuration and package manifests are never edited. Symlinks, generated/metadata paths, incompatible module formats and ambiguous file identities are refused. Preview creates no files, directories or history. Apply checks the complete source/configuration/resolution and filesystem proof before writing; new-file edits apply to an empty string.

Verification runs before and after by default. Failed writes or verification restore all changed files and remove a created destination when recovery is enabled, including outside Git. Forced-dirty failures report disabled recovery and retain user work. An explicit tsconfig `files` entry naming a nonexistent destination makes the baseline compiler check incomplete; that still prevents verified success even if the created file fixes the diagnostic. `--no-verify` explicitly skips compiler checks, while preserving semantic checks and failed-write recovery. Successful journaled moves support `undo`, including removal of created destinations and later-edit conflict checks.

The library exports `moveDeclarationCommand`, `executeMoveDeclaration(options, project, context?)`, `MoveDeclarationOptions`, `MoveDeclarationResult`, `MoveDeclarationExecutionContext`, `DeclarationDependencyGroup` and `DeclarationGroupMember`. Results include `movedDeclaration`, `createdDestination`, exact `edits`, `updatedReferences` and structured `errors`. Group previews also include `dependencyGroup`: selected/required declarations, source references, transferred/retained imports, import-backs and export effects. CLI and library apply by default; MCP `move-declaration` accepts `file`, `target`, `position`, optional `additionalPositions` and the same options, defaulting to preview. One transaction and optional journal entry cover the entire group.

### `undo [operation-id]`

Use `resect undo --dry-run` to preview restoring the latest journaled change. Supply the recorded ID to select another entry. The [journal guide](#operation-journal-and-undo) covers clean baselines, later edits and verification.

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

### `introduce-parameter <file> <name> --start <offset> --end <offset>`

Replace exactly one constant expression inside a named TypeScript function body
with a new typed required parameter. Every resolved direct call receives the
original constant value. Compute the zero-based UTF-16 half-open range from the
current source; identical expressions elsewhere remain unchanged.

```bash
resect introduce-parameter src/discount.ts rate --start 67 --end 70 --dry-run --json
resect introduce-parameter src/discount.ts rate --start 67 --end 70 --journal
```

For example, selecting `0.9` in `return price * 0.9` adds `rate: number`, replaces
the selected literal with `rate`, and changes `discount(100)` to
`discount(100, 0.9)`. Named import/re-export aliases, local/nested functions and
recursive direct calls use the same complete call coverage as `change-signature`.

Supported values are number, string, boolean, null and bigint literals, plain
templates and parentheses. Closed expressions support numeric unary `+`/`-`,
bigint unary `-`, primitive `!`, finite numeric `+ - * / % **`, string addition,
and `&& || ??` when both operands are supported constants. Evaluation reads the
AST without executing source and preserves negative zero. Limits are 65,536
selected UTF-16 units, 256 evaluated nodes and 64 evaluator levels.

Scope reads, calls, allocations, non-finite/throwing expressions and unsupported
operators refuse. Type/property/directive positions, tagged templates, class and
enum contexts are outside this slice. The new name must not capture a binding.
Existing argument order/effects and selected-expression comments survive.
The original and transformed contexts must typecheck, even with `--no-verify`
or `--force`; the signature command's unsupported target/call forms also refuse.

The library exports `introduceParameterCommand`, `executeIntroduceParameter`,
`serializeIntroduceParameterOutcome`, `IntroduceParameterOptions`,
`IntroduceParameterResult` and `IntroduceParameterExecutionContext`. Reports
contain `introducedParameter` selection/type/value metadata, original `calls`,
`callCount`, exact `edits`, `updatedReferences` and structured errors.
CLI and library apply by default; MCP previews by default. Apply uses the shared
stale-input, worktree, verification/recovery and opt-in journal/undo policies.
Workspace expansion is unsupported.

### `extract-type <file> <name> --start <offset> --end <offset>`

Name one inline object, union, intersection or function type with a private
same-file type alias. The zero-based UTF-16 range is half-open and must cover
exactly one complete type node; parentheses may be included. Identical types
elsewhere remain unchanged.

For a file containing `export let state: { id: string; active?: boolean };`:

```bash
resect extract-type src/state.ts State --start 18 --end 50 --dry-run --json
resect extract-type src/state.ts State --start 18 --end 50 --journal
```

The result inserts `type State = { id: string; active?: boolean };` before the
enclosing statement and replaces only the selected type with `State`. Compute
offsets from the actual file before applying. Runtime expressions, imports,
property names and unselected type annotations remain unchanged.

Supported generic parameters retain their original constraints and defaults.
The command checks the binding identity of moved references and constraints,
as well as original/transformed type and declaration diagnostics. Selected
comments and line endings survive. An unavailable or conflicting alias name,
partial selection, existing type reference, inaccessible/captured constraint,
ambient/namespace/this-dependent context or decorator-metadata configuration
refuses before writes. This slice creates no exported alias, interface, class,
new file or workspace-wide replacement. `--force` and `--no-verify` do not
bypass the semantic proof.

The library exports `extractTypeCommand`, `executeExtractType`,
`serializeExtractTypeOutcome`, `ExtractTypeOptions`, `ExtractTypeResult`,
`ExtractTypeExecutionContext` and `TypeExtractionSelection`. Reports contain
`extractedType` with the file, name, original range and captured type-parameter
names, exact `edits`, `updatedReferences` and structured errors. CLI and library
apply by default; MCP previews by default. Shared stale-input, worktree,
verification/recovery and opt-in journal/undo policies apply.

### `extract-interface <file> <name> --position <offset> --members <json>`

**Development checkout.** Create an interface from explicitly selected public
instance properties and implemented methods of one top-level, non-generic class.
Use a zero-based UTF-16 position inside the class name and a non-empty JSON array
of member names. The interface follows source order even when selection order differs.

```bash
resect extract-interface src/repository.ts RepositoryContract --position 13 --members '["id","load"]' --dry-run --json
resect extract-interface src/repository.ts RepositoryContract --position 13 --members '["id","load"]' --journal
```

Compute the position from the current file. The interface is inserted before
the class and is exported when the class is exported. Its name is appended to
existing `implements` types. Original implementations, initializers, comments,
imports and consumers remain unchanged. Optional/readonly properties, parameter
contracts, imported annotations and nameable inferred types are retained.

Private/protected/static members, accessors, constructors, parameter properties,
computed names, overloads, generic methods/classes, inherited, ambient, merged,
abstract, decorated or this-dependent declarations refuse before writes. Conflicting
names and types that cannot be safely expressed also refuse. `--force` and
`--no-verify` do not bypass the mandatory binding and type proof.

The library exports `extractInterfaceCommand`, `executeExtractInterface`,
`serializeExtractInterfaceOutcome`, `ExtractInterfaceOptions`,
`ExtractInterfaceResult`, `ExtractInterfaceExecutionContext`,
`InterfaceExtractionInput` and `InterfaceExtractionSelection`. Reports contain
`extractedInterface` selection metadata, exact `edits`, `updatedReferences`
and structured errors. CLI/library apply by default; MCP previews by default.
Shared stale-input checks, recovery and optional journal/undo apply. Workspace
expansion and consumer type replacement are outside this command's scope.

### `delete-declaration <file> --position <offset>`

**Development checkout.** Remove one explicitly selected unused private top-level
function with a body, type alias or interface from an executable TypeScript module.
The required position is a zero-based UTF-16 offset inside its declaration name.

```bash
resect delete-declaration src/helpers.ts --position 9 --dry-run --json
resect delete-declaration src/helpers.ts --position 9 --journal
```

Preview reports `selectedDeclaration.removedText`, exact line-aligned edits,
covered files, remaining references and entrypoint protection. Self references
inside the removed declaration disappear; remaining value, type or documentation
references refuse. Imports, neighbors and unrelated leading/trailing comments
remain; only unambiguously attached JSDoc is removed with the declaration.

Exported/aliased declarations, package/bin/framework entrypoints and additional
`--entrypoint-globs` patterns are protected. Incomplete source or compiler proof,
out-of-project binary shims, scripts, ambient/merged/nested declarations, classes,
variables and whole-file removal refuse. `--force` only changes the dirty-worktree
guard; `--no-verify` never disables the mandatory typing/reference proof.

CLI/library apply by default and MCP previews. `executeDeleteDeclaration` and its
public option/result types expose the same outcomes. Applied operations use the
shared worktree, freshness, verification/recovery and opt-in journal/undo policy.
No bulk deletion is inferred from `unused` or `tidy` results.

### `inline-constant <file> --position <offset>`

Replace one local constant's sole resolved read with its exact initializer and
remove that declaration. Select either identifier using a zero-based UTF-16
position. For `export function total() { const value = 2 + 3; return value * 4; }`,
select `value` to produce `return (2 + 3) * 4;` with the same result and types.

```bash
resect inline-constant src/total.ts --position 32 --dry-run --json
resect inline-constant src/total.ts --position 32 --journal
```

The first slice accepts closed primitive literals/arithmetic and an immediately
adjacent pure return expression or single const/let initializer in the same
function-owned block. It preserves exact initializer text, comments, precedence,
unrelated bindings and inferred expression, binding and function types.
Dependency reads, calls, allocations, effects, multiple or type/documentation
references, writes, exports, module-level values, destructuring, declaration lists,
loops, closures, conditional evaluation and intervening statements refuse.
Recompute positions from current source before applying.

CLI/library apply by default; MCP previews. `executeInlineConstant`,
`inlineConstantCommand`, their option/result/context types and
`serializeInlineConstantOutcome` expose matching reports with `inlinedConstant`
and exact edits. Mandatory semantic and freshness proofs remain enabled with
`--force` or `--no-verify`. Worktree guards, recovery, opt-in history and guarded
undo use the shared mutation policy. Existing barrel `inline` is unchanged.

### `extract-constant <file> <name> --start <offset> --end <offset>`

Name one whole expression with a local constant in its original block. Select
exactly a return value or a single identifier-bound `const`/`let` initializer,
using zero-based UTF-16 half-open offsets. The command inserts immediately
before the statement and replaces only that occurrence.

For `export function total(price: number) { return price * 2; }`:

```bash
resect extract-constant src/total.ts subtotal --start 46 --end 55 --dry-run --json
resect extract-constant src/total.ts subtotal --start 46 --end 55 --journal
```

The result is `const subtotal = price * 2; return subtotal;` in the same block.
Recompute offsets from the current source before applying. Complete expression
calls retain their receivers, order and execution frequency, including inside
loop-body blocks. Selected comments and line endings survive. Explicit contextual
annotations and inferred expression, receiving binding and function types must
remain unchanged; binding identity and complete typing are checked before writes.

Partial selections, conditional subexpressions, loop headers, assignments,
updates, `await`/`yield`/`delete`, destructuring, multiple declarations, anonymous
function/class naming changes, capture and unprovable typing refuse. This command
does not replace all occurrences, move code to module scope or create exports.
`--force` and `--no-verify` cannot bypass semantic proofs.

The library exports `extractConstantCommand`, `executeExtractConstant`,
`serializeExtractConstantOutcome`, `ExtractConstantOptions`,
`ExtractConstantResult`, `ExtractConstantExecutionContext` and
`ConstantExtractionSelection`. Reports include `extractedConstant`, exact
`edits`, references and structured refusals. CLI/library apply by default; MCP
previews. Stale/dirty guards, verification, recovery and opt-in journal/undo
follow the shared mutation policy.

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

Each result carries `internalUsage` and `internalRefCount`. If `internalUsage` is `true`, code in the same file still needs the symbol. If it is `false`, Resect found no reference in the scanned code. Check framework entrypoints and consumers outside the project before deleting an export. The report also returns `deadCount` and `internalOnlyCount`.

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
resect mock-cleanup packages/ui --workspace --json
resect mock-cleanup packages/ui --workspace --fix --dry-run
```

The audit scans `jest.mock`, `vi.mock`, `vitest.mock`, and Bun `mock.module` calls whose factory returns an object literal. Keys that no longer match exports on the mocked module are reported with `file:line` and the mocked specifier. Spread, computed, async, and non-object-literal factories are reported as skipped because cleanup cannot prove their semantics.

`--fix` removes only orphan keys, leaves the mock call in place even when the factory becomes empty, runs `tsc --noEmit`, and rolls back if type checking regresses.

In workspace mode, sibling packages supply export information. Findings and edits stay inside the requested directory. `coverage` lists the report root, workspace root, package and configuration outcomes. `unknown` lists uncertain targets separately from unsupported factories in `skipped`. Partial and failed coverage exits nonzero and sets MCP `isError`.

Workspace fixes require complete coverage and target evidence, a clean Git worktree and tracked, unchanged files. `--force` cannot bypass these checks and `--no-verify` refuses the fix. Each selected configuration gets a baseline and closing check. New diagnostics, incomplete checks or write failure trigger recovery of this invocation’s changes. Review `checks`, `rolledBack` and `unrestoredFiles` if a file changed during recovery.

MCP previews by default. Set `workspace: true` and `dryRun: false` to apply. An explicit `fix: false` always previews. In the library, use the same project and directory for both calls. Applying a stale or altered report fails before writing.

```ts
const options = { directory: "packages/ui", workspace: true }
const report = await buildMockCleanupReport(options)
const result = await applyWorkspaceMockCleanup(report, { ...options, fix: true })
```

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
resect organise packages/ui --workspace --json
```

Reports **misplaced files** (a non-test file whose only importers live in a single subdirectory it sits outside of) and **basename collisions** (files sharing a basename that export same-named symbols with structurally different signatures).

Use `--workspace` (MCP and library `workspace: true`) to check sibling consumers while limiting findings to the requested directory. Collision groups and suggested moves stay within one package. Omit the flag for the original single-project report.

Workspace reports include `coverage` with absolute report and workspace roots, package and configuration paths, status, unique file counts and reasons for gaps. `--project` accepts a directory or config in the same workspace. The workspace root can lack a root config. A valid standalone project or empty workspace reports its fallback. On partial coverage, collisions remain visible and move suggestions are withheld. Partial and failed reports exit nonzero on the CLI and set MCP `isError`. JSON output keeps the evidence.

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

In 1.x, `--experimental` opts into the `1-experimental` report schema. By default the CLI runs `unused`, `similar`, and `audit` and groups their findings. Use `--scope` to filter the report.

With `--fix`, the default categories are `dead-exports` and `alias-normalisation`. The latter requires `--alias-prefer`. Use `--fix=<categories>` for an explicit list and add `--dry-run` to review planned edits. Fix mode checks the worktree, enforces `--max-changes` (50 by default), and checks types after applying changes. Recovery depends on the worktree state. The [cleanup reference](plugins/resect/skills/cleanup/references/cleanup-modes.md#grouped-cleanup-tidy) covers all six categories and their MCP arguments.

## Codex and Claude Code plugin

The [Resect plugin](plugins/resect) connects Codex or Claude Code to the local MCP server. Five skills guide the agent through analysis, refactoring, cleanup, workspace checks, and undo. Both marketplace catalogs point to the same bundle.

| Skill | Capabilities |
| --- | --- |
| [`analyze`](plugins/resect/skills/analyze/SKILL.md) | Symbol lookup, dependency/impact analysis, affected files, coupling, unused code, similarity, and barrels |
| [`refactor`](plugins/resect/skills/refactor/SKILL.md) | Single/batch moves, export renames, barrel inlining, shared-code and JSX extraction, transforms, and library integration |
| [`cleanup`](plugins/resect/skills/cleanup/SKILL.md) | Import normalization/redirects, filename casing, test relocation, mock cleanup, layout suggestions, and every tidy category |
| [`workspace`](plugins/resect/skills/workspace/SKILL.md) | Tsconfig/default discovery, package maps, consumer dependency repairs, and restricted public-export audits |
| [`undo`](plugins/resect/skills/undo/SKILL.md) | Journal setup, entry selection, guarded recovery, and verification |

### Prerequisites

Install Bun and put `bun` and `resect-mcp` on the agent application's `PATH`. For all the tools described here, [install the CLI and MCP server from this checkout](#install-a-development-checkout-globally). The published 1.9.0 server exposes the tools shipped with that release. The plugin uses whichever `resect-mcp` the host resolves. Restart the host after changing its `PATH`.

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

Either client can also use `mherod/resect` as the marketplace source. Refresh/restart the
client after installation. Claude Code can also load the bundle for a single
session with `claude --plugin-dir ./plugins/resect`.

Ask the agent to use Resect to analyze a module, move or rename an export, repair
workspace contracts, clean up imports, or undo a journaled change. In Claude Code
the skills are `/resect:analyze`, `/resect:refactor`, `/resect:cleanup`,
`/resect:workspace`, and `/resect:undo`. They preview authorized changes, preserve
scope, and retain Resect's verification and worktree guards. Focused references
explain advanced modes and differences between MCP, CLI, and library calls.

In this checkout, each CLI command has a corresponding MCP tool. Use the connected server's tool list for the installed version. MCP uses camelCase arguments such as `onlyRelatedTo` and `dryRun` and returns structured results. CLI presentation flags stay in the shell.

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

Packing this checkout includes the plugin bundle and both catalogs. The published 1.9.0 tarball predates the plugin. The plugin version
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

The `resect-mcp` executable serves Resect's tools over stdio for Claude Code, Codex, and other [Model Context Protocol clients](https://modelcontextprotocol.io). The client starts the process. Use direct registration below or the plugin above.

| Workflow | Tools in this checkout |
| --- | --- |
| Inspect a project | `find`, `analyze`, `analyze-impact`, `affected`, `discover`, `workspace`, `package-audit`, `audit`, `barrel`, `unused`, `similar`, `organise` |
| Preview a refactor | `move`, `move-directory`, `move-declaration`, `delete-declaration`, `rename`, `convert-export`, `alias`, `inline`, `extract-common`, `extract-component`, `extract-function`, `extract-type`, `extract-constant`, `inline-constant`, `extract-interface`, `change-signature`, `introduce-parameter`, `undo` |
| Report or repair | `deps`, `naming`, `test-relocation`, `mock-cleanup`, `tidy` |

Refactoring tools default to `dryRun: true`. Pass `dryRun: false` to apply the reviewed plan. The tools with a `fix` option distinguish reporting from planning repairs. For example, `naming` needs `fix: true` to plan renames, and `tidy` needs `experimental: true`. See the [cleanup modes](plugins/resect/skills/cleanup/references/cleanup-modes.md) and [workspace policies](plugins/resect/skills/workspace/references/package-policies.md) for each tool's controls.

The [structured edit format](#dry-run-diffs-and-structured-edits) and [operation journal](#operation-journal-and-undo) apply to the commands listed in those sections. On an applied refactor, inspect the tool's diagnostics and recovery status. A forced change on a dirty worktree can disable rollback.

### Setup

[Install Resect](#install) on the machine running your MCP client. Its global bin directory and Bun must be on the client's `PATH`.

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

When the client starts outside your repository, pass absolute paths for the inputs the tool exposes. Include the project or tsconfig path where the tool accepts one.

## Programmatic API

Install `@mherod/resect` as a dependency in the project that imports it (`pnpm add @mherod/resect`). From the [quick-start project](#quick-start), this example prints `format`, the name exported by `format.ts`.

```js
import { resolve } from "node:path";
import { analyze, loadProject, nodeRuntime, setRuntime } from "@mherod/resect";

setRuntime(nodeRuntime);
const project = loadProject(resolve("tsconfig.json"));
const report = await analyze(resolve("format.ts"), project);
console.log(report.exports.map(entry => entry.name).join(", "));
```

Save it as `inspect.mjs` and run `node inspect.mjs`. Under Bun the default runtime is already selected. The package also exports adapters through `@mherod/resect/bun`, `@mherod/resect/node`, and `@mherod/resect/runtime`. The [public entrypoint](src/index.ts) lists command handlers, data-returning functions such as `findUnusedExports` and `moveModule`, and their option and report types.

In this checkout, `scanExports(sourceFile)` returns an optional `from` field for explicit named and namespace re-exports. It contains the literal module specifier, including an empty literal. Local declarations and local export lists omit this field. Bare `export *` produces no named entry. The structured `analyze` and `find` reports preserve the field. Use `entry.from !== undefined` to detect it, and the dependency graph to trace the declaration through barrel chains.

## Features

- **Import coverage.** The scanner recognizes static imports and re-exports, dynamic imports, `require`, `require.resolve`, and supported Jest, Vitest, and Bun mock calls. It handles `.mts`, `.cts`, `.mjs`, and `.cjs` as well as standard TS/JS extensions. [Scanner coverage](src/core/CLAUDE.md#scanner-coverage)
- **Workspace refactors.** Resect resolves aliases and barrel chains, can split mixed imports, and reports unresolved specifiers with their locations. [Cross-package refactoring](#cross-package-refactoring)
- **Duplicate detection and extraction.** Compare normalized function bodies and filter by name, size, scope or directives before consolidating a group. [Similarity and extraction](plugins/resect/skills/refactor/references/advanced-refactors.md#shared-code-and-jsx-extraction)
- **Review and recovery.** Preview changes in the CLI or MCP, inspect compiler diagnostics on verified operations, and opt into local history for supported mutations. [Operation journal and undo](#operation-journal-and-undo)

## Options

Flags are command-specific. Use `resect <command> --help` to see the accepted combinations and defaults for your installed version.

| Option | Short | Description |
|--------|-------|-------------|
| `--help` | `-h` | Show help message |
| `--version` | `-v` | Show version |
| `--dry-run` | `-n` | Preview changes without modifying files |
| `--project` | `-p` | Path to project directory or tsconfig.json |
| `--verbose` | | Enable detailed output |
| `--verify` | | Enable type checking verification, overriding project config |
| `--no-verify` | | Skip type checking verification (not recommended) |
| `--force` | | Allow supported commands to work on a dirty tree. Some operations then disable rollback. Each command documents any additional overrides. |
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
| `--json` | | Return structured output for commands that support it |
| `--threshold` | | Similarity threshold 0.0–1.0 (similar/extract-common) |
| `--strict` | | Exit non-zero for command-specific findings, such as duplicates, dependency drift or restricted package paths |
| `--name-threshold` | | Name similarity threshold (similar/extract-common) |
| `--same-name-only` | | Only group functions with identical names |
| `--skip-same-file` | | Skip groups where all functions are in the same file |
| `--skip-directives` | | Skip functions with compile-time directives |
| `--min-lines` | | Minimum function body lines to include |
| `--only-related-to` | | Scope results to a file, folder, or glob pattern |
| `--max-groups` | | Maximum groups to display (similar) |
| `--group` | | Target a specific group number (extract-common) |
| `--start` / `--end` | | Required UTF-16 half-open statement, type or expression range (extract-function, extract-type, extract-constant, introduce-parameter) |
| `--parameters` | | Ordered JSON parameter mapping (change-signature) |
| `--members` | | Non-empty JSON array of selected class-member names (extract-interface) |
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
| `--case` | | Require a filename convention in `naming` (kebab-case, camelCase, PascalCase, snake_case) |
| `--include-ignored` | | Include Git-ignored files in supported analysis commands |
| `--move-source` / `--move-target` | | Pass both paths to compare a proposed move in `package-audit` |
| `--node` | | Execute trusted built package entrypoints in Node during `package-audit` |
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
9. **Verify types** — Compare compiler diagnostics and report new errors or an incomplete check.

## Development

Clone the repository and use the pnpm version pinned in `package.json`. CI uses Bun 1.3.14.

```sh
git clone https://github.com/mherod/resect.git
cd resect
pnpm install --frozen-lockfile
pnpm run dev --help
```

| Command | What it checks or builds |
| --- | --- |
| `pnpm test` | Run the Bun test suite with the repository's per-test timeout. |
| `pnpm run typecheck` | Check TypeScript with `tsc --noEmit`. |
| `pnpm run lint` | Run Biome with fixes, then ESLint. |
| `pnpm run build` | Compile the standalone CLI and MCP server. |
| `pnpm run build:lib` | Generate JavaScript and declarations for library consumers. |

When changing a command, check its CLI, MCP, and library entrypoints together. The [repository guide](AGENTS.md) covers the local workflow. Use [GitHub issues](https://github.com/mherod/resect/issues) for bug reports and feature requests. See the [changelog](CHANGELOG.md) for release history.

### Install a development checkout globally

From the cloned repository, after installing dependencies, build both executables and register the checkout with pnpm.

```sh
pnpm run build
pnpm add --global .
command -v resect
command -v resect-mcp
resect --version
resect move --help
```

The move help includes `--batch`. To check the installed MCP server, send it an initialization request. A successful handshake prints a JSON-RPC result on stdout with `serverInfo.name` set to `resect`.

```sh
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"readme","version":"1"}}}' | resect-mcp
```

If pnpm cannot find its global bin directory, restore the `PNPM_HOME` and `PATH` values from your shell profile. Use `pnpm setup` for a shell that has never been configured. For a Bun-managed development link, run `bun link` in the checkout and put `~/.bun/bin` on `PATH`. The repository's pre-commit hook rebuilds the standalone binaries and attempts the pnpm registration when that hook is active.

## License

[PolyForm Noncommercial License 1.0.0](LICENSE). The [required notices](NOTICE) accompany redistributions.

Commercial use, resale, or repurposing for commercial gain requires prior
written permission from Matthew Herod. For commercial licensing, contact [Matthew Herod](mailto:matthew.herod@gmail.com).
