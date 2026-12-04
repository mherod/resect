---
name: refactor
description: Move or rename TypeScript and JavaScript modules and exports, change named function signatures, introduce parameters, relocate or safely delete explicit declarations, convert exports, inline barrels, or extract constants, types, statements, shared code and JSX components with Resect. Use for requested structural code changes.
metadata:
  resect-commands: move,move-directory,move-declaration,delete-declaration,rename,convert-export,inline,inline-constant,extract-common,extract-component,extract-function,change-signature,introduce-parameter,extract-type,extract-constant,extract-interface
---

# Refactor with Resect

Use the connected `resect` MCP tools and inspect their schemas; host-specific
tool prefixes vary. Work with absolute paths in the user's target repository,
not paths relative to the plugin installation or MCP process. If the server is
unavailable, use the installed `resect` CLI with command-specific `--help`, an
explicit `--dry-run` preview, and `--verify` where supported. CLI mutations can
apply by default; do not copy MCP's preview defaults to the CLI. If neither
surface is available, report the missing Bun/Resect prerequisite.

Use `analyze` to inspect the source and its consumers. For a cross-package move,
use `analyze-impact` and, when needed, `workspace` to check package boundaries
and destination resolution before choosing a target.

| Requested change | Tool and distinguishing inputs |
| --- | --- |
| Move a module | `move`: `source`, `target`, and the relevant `project` |
| Move one declaration | `move-declaration`: `file`, `target`, and UTF-16 `position` inside its name; same project/package |
| Move a source directory | `move-directory`: `source` and `target`; review the complete file map, final edits, empty directories and refused boundaries |
| Delete one unused private declaration | `delete-declaration`: `file`, UTF-16 name `position`, and optional `entrypointGlobs`; review references, protection and exact removed text |
| Move several modules | `move`: ordered `batch` entries containing `source`/`target`; do not also supply top-level `source`/`target` |
| Rename an exported symbol | `rename`: `file`, `oldName`, `newName`; use `move` for a filename change |
| Rename a private class member | `rename`: `file`, exact `oldName`/`newName` and UTF-16 `position`; retain `#` for hash-private members |
| Convert a named/default export | `convert-export`: `file`, `oldName`, `newName`; exactly one name must be `default` |
| Bypass a re-export-only barrel in consumers | `inline`: `barrelFile`; leaves the barrel in place |
| Inline one local constant | `inline-constant`: `file` and UTF-16 declaration/read `position`; one closed primitive initializer and one adjacent pure consumer |
| Consolidate duplicate implementations | `extract-common`: select the reviewed group/canonical destination using the schema |
| Extract JSX into a component | `extract-component`: `file`, `selector`, `newFile` |
| Extract statements into a typed helper | `extract-function`: `file`, `name`, and UTF-16 half-open `start`/`end` offsets |
| Change function parameters and direct calls | `change-signature`: `file`, UTF-16 declaration-name `position`, and explicit ordered `parameters` mapping |
| Turn one constant into a parameter | `introduce-parameter`: `file`, available `name`, and exact UTF-16 half-open expression `start`/`end` offsets |
| Name one inline type | `extract-type`: `file`, available alias `name`, and exact UTF-16 half-open type `start`/`end` offsets |
| Extract a class interface | `extract-interface`: `file`, available interface `name`, UTF-16 class-name `position`, and explicit `members` array |
| Name one whole expression locally | `extract-constant`: `file`, available constant `name`, and exact UTF-16 half-open expression `start`/`end` offsets |

Read [advanced refactors](references/advanced-refactors.md) for batch ordering,
cross-package policies, import style/extensions, declaration movement, export conversion, AST transforms, statement extraction,
selectors and filters, unsupported barrel forms, or library integration.

Preview the chosen operation with explicit `dryRun: true`. Check the reported
edits, affected importers, barrel changes, conflicts, and skipped cases against
the requested scope. For extraction, also review captured values, generated
props, exports, and potential cycles. A preview is not proof that type checking
or an applied operation succeeded.

When the user has requested the change and the preview fits that scope, apply
the same operation with `dryRun: false`. Set `verify: true` on tools that expose
it, since project defaults can disable verification. Do not invent a `verify`
argument for tools such as `extract-component` that do not expose one; run the
target project's relevant checks after those operations. Do not both apply the
returned `edits` manually and call the mutating tool.

Respect dirty-worktree and conflict refusals. Do not add `force: true`, disable
verification, discard edits, or commit unrelated work just to make a refused
operation run. Resolve the actual conflict within the authorized scope, or
report the specific blocker. A user-requested preview remains a preview.

Inspect both MCP `isError` and the result payload. Check `success`, conflicts,
skipped operations, `typecheck.newErrors`, and `verificationIncomplete` when
present. Do not claim complete success for partial results or assume every tool
has identical rollback behavior: a plain move can remain applied after failed
verification. Inspect `rolledBack`, `worktreeDirtyRollbackDisabled`, and the
actual filesystem before retrying or recovering. Review the resulting Git diff
and run the target project's proportionate tests/build checks.

After applying a cross-package refactor, check where consumers load the changed
exports. If `exports`, `main`, `module`, or `types` points into `dist/` or another
build directory, use the workspace build scripts to rebuild each package that gained, lost, or
re-exported the API. Build providers before dependent packages that emit their
own output. Count an automatic build if it succeeded after the last relevant
edit. Resect's `tsc --noEmit` check leaves generated JavaScript and `.d.ts` files
untouched. Typecheck the public import from an affected consumer. For runtime
changes, exercise that import or the affected app route. For source-only
entrypoints, run the consumer checks directly. If a build still fails, report
the failing package and which consumers remain unverified.

`move`, `move-directory`, `move-declaration`, `delete-declaration`, `rename`, `convert-export`, `inline`, `extract-component`, `extract-function`, `extract-type`, `extract-constant`, `extract-interface`, `change-signature`, `introduce-parameter`, and `extract-common` support
`journal: true`; `alias` and `tidy` also support it. Use journaling when requested
and the clean, committed Git baseline requirement is met; it is not a substitute
for Git. For extraction, review every planned `writes` entry. All destinations
must be recoverable within the same repository; ignored untracked files,
symlink write targets and nested repositories are refused before mutation.
Record the returned entry ID and use the `undo` skill for recovery. Report what
changed and the actual verification outcome; applying a refactor does not
authorize a push or release.
