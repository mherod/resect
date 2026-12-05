---
name: refactor
description: Perform TypeScript and JavaScript structural changes through actual Resect operations, from analysis and preview through verified application. Use for iterative boundary refactoring, moves, symbol renames, signature changes, declaration deletion, export conversion, inlining and extraction.
metadata:
  resect-commands: move,move-directory,move-declaration,delete-declaration,rename,convert-export,inline,inline-constant,extract-common,extract-component,extract-function,change-signature,introduce-parameter,extract-type,extract-constant,extract-interface,refactor-batch
---

# Refactor with Resect

**Use Resect as the execution engine for every supported part of the refactor.**
Maximize the requested analysis and edits performed by actual Resect operations.
For supported TS/JS static refactors, this is substantially more performant,
safer and more thorough than doing the work by hand through repeated Reads and
Writes. Resect resolves symbol identity and affected consumers, plans consistent
edits, and applies its semantic, freshness and verification checks. Manual
file-by-file reconstruction adds tool latency and context overhead while making
it easier to miss aliases, re-exports, captures or consumers.

Do not use Resect merely as advice and then recreate its supported edits with
Read/Edit/Write, `apply_patch`, search-and-replace or an ad hoc rewrite script.
A Resect preview followed by manual application does not satisfy this workflow.
Use scoped reports, batch operations and the existing compiler-backed pipeline
to accomplish more work per call. Preserve all safety checks and the user's scope.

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

For requests to apply a series of boundary-focused refactors, follow
[boundary iterations](references/boundary-iterations.md). Use the user's
requested count, or default to **20** verified iterations for an unnumbered
series. A request to identify boundaries uses analysis only. A single named
refactor uses the operation workflow below.

| Requested change | Tool and distinguishing inputs |
| --- | --- |
| Move a module | `move`: `source`, `target`, and the relevant `project` |
| Move one declaration | `move-declaration`: `file`, `target`, and UTF-16 `position` inside its name; same project/package |
| Move a source directory | `move-directory`: `source` and `target`; review the complete file map, final edits, empty directories and refused boundaries |
| Delete one unused private declaration | `delete-declaration`: `file`, UTF-16 name `position`, and optional `entrypointGlobs`; review references, protection and exact removed text |
| Move several modules | `move`: ordered `batch` entries containing `source`/`target`; do not also supply top-level `source`/`target` |
| Rename an exported symbol | `rename`: `file`, `oldName`, `newName`; use `move` for a filename change |
| Rename a local binding or parameter | `rename`: `file`, exact `oldName`/`newName` and UTF-16 `position` inside its declaration or a resolved reference |
| Propagate an export rename into consumer bindings | `rename`: `file`, `oldName`, `newName`, `propagate: true`; preserve explicit aliases; do not combine with `position` or `workspace` |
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

Use targeted reads only for intent, exact offsets/selectors and review of the
reported changes. For several compatible moves, use one ordered `batch`; for a
supported directory relocation, use `move-directory`. Do not replace them with
shell moves and hand-written import fixes. Recompute offsets and refresh plans
after earlier operations change their inputs.

When the user has requested the change and the preview fits that scope, apply
the same operation with `dryRun: false`. Set `verify: true` on tools that expose
it, since project defaults can disable verification. Do not invent a `verify`
argument for tools such as `extract-component` that do not expose one; run the
target project's relevant checks after those operations. The mutating Resect
operation must apply the returned plan; do not write its `edits` or generated
`writes` yourself, even if the change appears small.

Preview remains available with staged, unstaged or untracked work; no commit or
`force` is needed to inspect the next plan. Actual application still respects
dirty-worktree and conflict refusals. Do not add `force: true`, disable
verification, discard edits, or commit unrelated work just to make a refused
operation run. Resolve the actual conflict within the authorized scope, or
report the specific blocker. A user-requested preview remains a preview.

For a mixed task, perform each supported transformation with Resect and isolate
the genuinely unsupported residual. Before a manual structural edit, identify
the exact missing capability in the live MCP schema and installed CLI help and
record why Resect cannot perform that part. Keep manual changes minimal and
verify their affected consumers. A semantic refusal, incomplete coverage or
failed verification is not permission to recreate the refused edit by hand.
Business-logic changes, prose and unsupported syntax can require manual edits;
they do not justify manually implementing the supported refactoring around them.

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

`move`, `move-directory`, `move-declaration`, `delete-declaration`, `rename`, `convert-export`, `inline`, `inline-constant`, `extract-component`, `extract-function`, `extract-type`, `extract-constant`, `extract-interface`, `change-signature`, `introduce-parameter`, and `extract-common` support
`journal: true`; `alias` and `tidy` also support it. Use journaling when requested
and the clean, committed Git baseline requirement is met; it is not a substitute
for Git. For extraction, review every planned `writes` entry. All destinations
must be recoverable within the same repository; ignored untracked files,
symlink write targets and nested repositories are refused before mutation.
Record the returned entry ID and use the `undo` skill for recovery. Report which
Resect operations actually analyzed and applied the change, the verification
outcome, and any manual residual with its capability gap. Applying a refactor does not
authorize a push or release.
