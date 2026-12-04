---
name: workspace
description: Use Resect operations to map project configuration and package boundaries, analyze and repair consumer dependency contracts, and audit public package dependencies. Use before cross-package changes or when manifests drift; avoid reconstructing the workspace graph or supported repairs by hand.
metadata:
  resect-commands: discover,workspace,deps,package-audit
---

# Inspect and repair workspace contracts

**Use Resect as the primary workspace analysis and repair engine.** Its compiler
and package graph operations cover configurations, consumers and public entrypoints
more efficiently and thoroughly than repeated manifest/source Reads and manual
graph reconstruction. Use actual `discover`, `workspace`, `deps` and
`package-audit` calls for the questions they support. Apply supported repairs
through Resect rather than translating a report into hand-written manifest,
Turbo or import edits.

Discover the connected `resect` MCP tools and inspect their live schemas; host
prefixes vary. Resolve the target repository and pass absolute paths. If MCP is
unavailable, use the installed CLI with `resect <command> --help` and `--json`
where supported. Report missing prerequisites instead of installing implicitly.

| Need | Tool | Scope and result |
| --- | --- | --- |
| Find tsconfigs, aliases, references, and Resect defaults | `discover` | A directory; works for single-package projects too |
| Map packages and public entrypoints | `workspace` | A pnpm, Yarn, or npm workspace root; errors for a non-workspace |
| Detect consumer manifest/Turbo contract drift | `deps` | Workspace root; reports policies, requirements, reasons, conflicts, and planned changes |
| Trace restricted dependencies through public exports | `package-audit` | Directory containing the package's manifest; optional proposed move comparison |

Start with `discover` for compiler/configuration scope and `workspace` for
package scope. These are different maps: an alias is not necessarily a published
package entrypoint. Check public `exports`, dependency edges, and the destination
tsconfig before a cross-package refactor. Trace the entrypoint the consumer
actually uses, including `main`, `module`, and `types`. When it resolves to
generated JavaScript or declarations, identify the build script for each affected
package. After applying the refactor, rebuild in dependency order and check the
public import from a consumer. For example, in a pnpm workspace, run
`pnpm --filter @example/shared run build` for the changed provider before
building or testing the app that imports it.

Read [package policies and defaults](references/package-policies.md) when
interpreting or changing dependency contracts, checking export conditions,
requesting a Node runtime audit, or resolving project defaults. Do not invent
policies merely to make an audit pass.

For `deps`, a report is read-only. To preview an authorized repair, pass
`fix: true, dryRun: true`; after reviewing the same scope, apply with
`fix: true, dryRun: false`. Do not stop at the report when repair was requested,
or manually apply its planned changes. `dryRun: false` alone does not enable fixes.

```json mcp-call
{
  "name": "deps",
  "arguments": { "directory": "/repo", "fix": true, "dryRun": true }
}
```

Review manifest section/version changes, recursive workspace reasons, and Turbo
build edges together. Conflicts or malformed policies block all writes. Repairs
refresh the detected package-manager lockfile and check idempotence; inspect the
returned `success`, `applied`, `lockfileUpdated`, and verification report. Failed
refresh or verification should restore touched files; verify the actual diff
before retrying. Respect dirty-worktree guards; `force` is not a generic retry.
The tool has no `verify` or `journal` argument. Run relevant workspace checks.

`package-audit` is static by default. Pass `moveSource` and `moveTarget` together
to compare a planned move in memory without applying it. Preserve reported
planner refusals, unresolved coverage, import chains, and export conditions.
Use `strict: true` when a failing audit should be an error, and inspect the
payload even when MCP `isError` is set. Enable `node: true` only when the user
requests runtime testing of trusted package code; it executes the current build.

Report separately what was discovered, what was repaired, and which static or
runtime checks passed, naming the Resect operations actually run. A dependency
repair does not apply a proposed source move; use the appropriate Resect move
operation for that authorized change. Targeted configuration reads and an
explicitly requested policy change can require manual edits, but existing
supported repair work stays in Resect. Identify any missing capability before
manual residual work and rerun the relevant audit afterward. Never change a
policy or hand-apply a refused repair merely to silence a guard.
