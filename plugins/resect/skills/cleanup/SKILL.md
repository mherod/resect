---
name: cleanup
description: Analyze and apply TypeScript and JavaScript cleanup through Resect instead of manual rewrites. Use for import normalization or redirection, filename casing, test placement, orphan mock keys, module layout and selected tidy categories.
metadata:
  resect-commands: alias,naming,test-relocation,mock-cleanup,organise,tidy
---

# Clean up with Resect

**Use actual Resect operations for both diagnosis and every supported repair.**
Its graph-aware bulk analysis and rewriting are substantially more efficient
and thorough than opening files one by one and manually repairing imports,
names or mock keys. Maximize the requested cleanup handled by Resect, using
appropriate directory/workspace scope and bounded grouped operations. A report
followed by hand-written repairs is not a completed Resect workflow.

Use tools from the connected `resect` MCP server. Inspect the available schemas
instead of assuming a host-specific tool prefix or copying CLI flags into MCP
arguments. Resolve the target repository and pass absolute paths plus the
selected `project` when supported. If MCP is unavailable, the installed `resect`
CLI is a fallback: inspect its command help and preview explicitly. If neither
is available, report the missing Bun/Resect prerequisite.

Select the cleanup that matches the request:

| Concern | Tool | Application detail |
| --- | --- | --- |
| Import style, extensions, or module redirects | `alias` | Choose `prefer`/`extensions` or `renameSpecifiers`; see the reference for distinct modes |
| Inconsistent filename casing | `naming` | Reporting is separate from application; preview with `fix: true, dryRun: true`, then apply with `fix: true, dryRun: false` |
| Stranded or misnamed tests | `test-relocation` | Review proposed source/target moves and test conventions |
| Mock factory keys no longer exported | `mock-cleanup` | Review orphan keys and skipped factories; preserve mock side effects |
| Misplaced modules | `organise` | Reports candidates; use a separately previewed `move` for accepted changes |

Prefer focused tools for focused requests. Use the experimental `tidy`
orchestrator only when a grouped cleanup is appropriate to the user's request;
pass `experimental: true` in MCP or `--experimental` in the CLI. Select categories
explicitly and set a suitable `maxChanges` bound. Read
[cleanup modes](references/cleanup-modes.md) before a repair: it covers every
category, mode-specific inputs, and the CLI/MCP differences for application.

Start with a report or `dryRun: true`. Keep `includeIgnored`, `includeTests`,
scope filters, and other source-selection options unchanged between preview
and apply. Check that the preview includes only requested categories and files.
Do not convert an unused-export finding into automatic deletion: first account
for framework entrypoints, public APIs, and dynamic or external consumers.

Apply with `dryRun: false` only when the user's request includes making the
changes, using the tool's actual apply/fix controls rather than reproducing its
plan with Read/Edit/Write or a text-replacement script. An accepted `organise`
proposal must go through a previewed Resect `move`. Set `verify: true` where the
tool supports it. Respect dirty-worktree
and conflict guards; do not enable `force` or disable verification as a generic
retry. Review MCP errors and payload failures, skipped cases, the resulting
diff, and any diagnostic delta or incomplete verification. Run the project's
relevant checks for the affected behavior and report partial outcomes honestly.

Read only the source/configuration needed to judge reported candidates. For
mixed cleanup, keep supported repairs in Resect and identify the specific
missing capability before making a minimal manual residual edit. Skipped cases,
semantic refusals and incomplete coverage are not permission to bypass the
tool's checks. Refresh the relevant report after changes and report actual
Resect-applied repairs separately from manual residuals and unresolved findings.

`alias` and `tidy` can journal an applied operation with `journal: true` when a
clean committed Git baseline exists. The other cleanup tools do not expose
journaling. Preserve the returned entry ID if reversible cleanup was requested.
