---
name: analyze
description: Investigate TypeScript and JavaScript structure with Resect. Use to locate symbols, trace consumers or affected files, assess a proposed move, and find cycles, unused exports, duplicate declarations, or barrel problems before choosing a change.
metadata:
  resect-commands: find,analyze,analyze-impact,affected,audit,unused,similar,barrel
---

# Analyze with Resect

Use the connected Resect MCP server to answer the structural question. The host
may prefix tool names; discover the tools belonging to the `resect` server rather
than assuming a particular host's prefix. Inspect their input schemas before
calling them. If MCP is unavailable but the installed `resect` CLI is available,
use `resect <command> --help` and its structured output options. Otherwise report
the missing Bun/Resect prerequisite; do not silently install software or present
text-search results as a completed structural analysis.

Resolve the user's target repository and pass absolute file/directory paths.
The MCP process may start outside that repository. Use `discover` to identify
tsconfigs and `workspace` for package boundaries when the scope is unclear;
preserve an explicitly selected tsconfig in tools that accept `project`.

Choose the smallest useful analysis:

| Question | Tool |
| --- | --- |
| Where is a module or exported symbol? | `find` with `query`; filter `type` to `file`, `export`, or `all` |
| What does a module export/import, and who consumes it? | `analyze` with `file` |
| What would moving a module affect? | `analyze-impact` with `source` and `target` |
| Which files depend on a set of changed files? | `affected` with the changed `files` array |
| Where are cycles or heavily coupled modules? | `audit`; tune fan-in, fan-out, and export thresholds |
| Which exports/files appear unused? | `unused` |
| Which functions or types are similar? | `similar` |
| Do barrels hide package subpaths or add indirection? | `barrel` |

Use `find` before guessing a path from a symbol name. `analyze-impact` describes
the proposed source/target move. Its `breakingRisk` band is a heuristic based on
affected consumers, package boundaries, missing dependencies, and instability;
support it with those concrete findings and unresolved cases. `affected` gives
the reverse dependency closure for changed files; it does not run tests or prove
runtime coverage.

For monorepos, use `workspace: true` on `find`, `analyze`, `analyze-impact`,
`affected`, `audit`, `unused`, or `similar` when the question spans packages.
Review `discover` results before narrowing to one
tsconfig. Preserve `includeIgnored` and other source filters in the findings;
an empty result from a restricted scan does not establish repository-wide absence.
`find` accepts a project directory or an explicit named tsconfig. Its
`onlyRelatedTo` limits searched files; on `analyze`, that option filters reported
references while export-usage analysis still considers the complete selected graph.

```json mcp-call
{
  "name": "analyze",
  "arguments": {
    "file": "/repo/packages/core/src/model.ts",
    "project": "/repo/packages/core/tsconfig.json",
    "workspace": true,
    "onlyRelatedTo": "/repo/packages/app"
  }
}
```

Treat unused-code and similarity results as candidates for review. Framework
entrypoints, package exports, dynamic consumers, and external users can make a
symbol live without a local static import. Supply `entrypointGlobs` where the
tool supports it when the project has custom dispatched entrypoints. Preserve
reported uncertainty such as `publicApiTraceIncomplete` or
`externalUsageAssumed`; do not turn an incomplete scan into a deletion verdict.

For `unused`, inspect `scannedConfigs` and `scannedFileCount` when returned.
Its `ignore` filter removes reported candidates while ignored files still count
as consumers. Distinguish `internalOnlyCount` (de-export candidates) from
`deadCount`, `transitivelyDeadExports`, and `orphanFiles`; none alone establishes
that deleting a whole file is safe. Preserve `coverageIncomplete`, skipped
files, public API exports, and unknown external usage. For machine reports use
the CLI's `--json`.

For `similar`, choose `kinds` from `function`, `type`, and `interface`; use
`bucket` (`exact`, `high`, `medium`), `threshold`, `nameThreshold`,
`sameNameOnly`, `skipSameFile`, `minLines`, and `maxGroups` to reduce noise.
Use `onlyRelatedTo` for groups containing a matching file/folder/glob, `workspace`
for package coverage, and `skipDirectives`/`skipWrappers` for exclusions. These
options are available in MCP and CLI. `strict: true` returns an MCP error result
when matching groups remain, preserving the report for inspection; the CLI exits
nonzero. Similarity is a candidate signal, not semantic equivalence. Re-preview the selected group
with `extract-common` before consolidation: group numbering depends on filters.

For `barrel`, distinguish wildcard exports, barrel chains, unused barrels, and
subpath shadowing. A package's dedicated export subpath can be the correct
consumer path even when a root barrel also exposes the symbol. `barrel` only
reports; `inline` rewrites eligible consumers and leaves the barrel file in place.

Explain the relevant files, consumers, package boundaries, and uncertainties.
Analysis alone does not authorize mutation. If the user also requested a
refactor, use the findings to scope its preview before applying it.
