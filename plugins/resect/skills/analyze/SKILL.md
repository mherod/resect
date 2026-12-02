---
name: analyze
description: Analyze TypeScript or JavaScript dependencies, exports, unused-code candidates, and the impact of a proposed refactor with Resect. Use for structural investigation before deciding what to change.
---

# Analyze with Resect

Use the connected Resect MCP server to answer the structural question. The host
may prefix tool names; discover the tools belonging to the `resect` server rather
than assuming a particular host's prefix. Inspect their input schemas before
calling them. If the server is unavailable, report that `resect-mcp` and Bun must
be installed on the host's PATH; do not silently install software or substitute
an unverified text search for a structural result.

Resolve the user's target repository and pass absolute file/directory paths.
The MCP process may start outside that repository. Use `discover` to identify
tsconfigs and `workspace` for package boundaries when the scope is unclear;
preserve an explicitly selected tsconfig in tools that accept `project`.

Choose the smallest useful analysis:

| Question | Tool |
| --- | --- |
| Where is a module or exported symbol? | `find` |
| What does a module export/import, and who consumes it? | `analyze` |
| What would moving a module affect? | `analyze-impact` with `source` and `target` |
| Which files depend on a set of changed files? | `affected` |
| Where are cycles or heavily coupled modules? | `audit` |
| Which exports/files appear unused? | `unused` |
| Which functions or types are similar? | `similar` |
| Are barrel exports ambiguous? | `barrel` |

Treat unused-code and similarity results as candidates for review. Framework
entrypoints, package exports, dynamic consumers, and external users can make a
symbol live without a local static import. Supply `entrypointGlobs` where the
tool supports it when the project has custom dispatched entrypoints. Preserve
reported uncertainty such as `publicApiTraceIncomplete` or
`externalUsageAssumed`; do not turn an incomplete scan into a deletion verdict.

Explain the relevant files, consumers, package boundaries, and uncertainties.
Analysis alone does not authorize mutation. If the user also requested a
refactor, use the findings to scope its preview before applying it.
