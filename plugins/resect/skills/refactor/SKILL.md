---
name: refactor
description: Move or rename TypeScript and JavaScript modules and exports, inline barrels, or extract shared code and JSX components with Resect while updating imports. Use for requested structural code changes.
---

# Refactor with Resect

Use the connected `resect` MCP tools and inspect their schemas; host-specific
tool prefixes vary. Work with absolute paths in the user's target repository,
not paths relative to the plugin installation or MCP process. If the server is
unavailable, explain that Bun and the installed `resect-mcp` executable must be
on the host's PATH.

Use `analyze` to inspect the source and its consumers. For a cross-package move,
use `analyze-impact` and, when needed, `workspace` to check package boundaries
and destination resolution before choosing a target.

| Requested change | Tool and distinguishing inputs |
| --- | --- |
| Move a module | `move`: `source`, `target`, and the relevant `project` |
| Move several modules | `move`: ordered `batch` entries containing `source`/`target`; do not also supply top-level `source`/`target` |
| Rename an exported symbol | `rename`: inspect its schema for the file and old/new symbol names |
| Remove a re-export-only barrel | `inline`: `barrelFile` |
| Consolidate duplicate implementations | `extract-common`: select the reviewed group/canonical destination using the schema |
| Extract JSX into a component | `extract-component`: `file`, `selector`, `newFile` |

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
has identical rollback behavior. Review the resulting Git diff and run the
target project's proportionate tests/build checks.

For supported operations, `journal: true` records an undo entry when its clean
Git baseline requirement is met. Use it when the user requests reversible
journaling; it is not a substitute for Git. Preview `undo` before restoring an
entry, because later edits may conflict. Report what changed and the actual
verification outcome; applying a refactor does not authorize a push or release.
