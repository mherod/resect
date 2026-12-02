---
name: cleanup
description: Normalize imports, repair file naming or test placement, and remove orphan mock keys with Resect. Use for scoped structural cleanup of TypeScript and JavaScript projects.
---

# Clean up with Resect

Use tools from the connected `resect` MCP server. Inspect the available schemas
instead of assuming a host-specific tool prefix or copying CLI flags into MCP
arguments. Resolve the target repository and pass absolute paths plus the
selected `project` when supported. If the server is unavailable, report the
missing Bun/`resect-mcp` prerequisite rather than installing it implicitly.

Select the cleanup that matches the request:

| Concern | Tool | Application detail |
| --- | --- | --- |
| Relative versus aliased imports | `alias` | Preserve the requested `prefer` style and the project's path mappings |
| Inconsistent filename casing | `naming` | Reporting is separate from application; preview with `fix: true, dryRun: true`, then apply with `fix: true, dryRun: false` |
| Stranded or misnamed tests | `test-relocation` | Review proposed source/target moves and test conventions |
| Mock factory keys no longer exported | `mock-cleanup` | Review orphan keys and skipped factories; preserve mock side effects |
| Misplaced modules | `organise` | Reports candidates; use a separately previewed `move` for accepted changes |

Prefer focused tools for focused requests. Use the experimental `tidy`
orchestrator only when a grouped cleanup is appropriate to the user's request;
inspect its schema and select the relevant categories. Its CLI requires
`--experimental`, while MCP arguments follow the MCP schema.

Start with a report or `dryRun: true`. Keep `includeIgnored`, `includeTests`,
scope filters, and other source-selection options unchanged between preview
and apply. Check that the preview includes only requested categories and files.
Do not convert an unused-export finding into automatic deletion: first account
for framework entrypoints, public APIs, and dynamic or external consumers.

Apply with `dryRun: false` only when the user's request includes making the
changes. Set `verify: true` where the tool supports it. Respect dirty-worktree
and conflict guards; do not enable `force` or disable verification as a generic
retry. Review MCP errors and payload failures, skipped cases, the resulting
diff, and any diagnostic delta or incomplete verification. Run the project's
relevant checks for the affected behavior and report partial outcomes honestly.
