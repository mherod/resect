# Cleanup modes

Use the live schema for the connected version. MCP preview/application controls
are not interchangeable with CLI flags.

Use these actual apply modes for every supported requested repair. Resect's
reports are inputs to its mutation operations, not instructions for a manual
Read/Edit/Write loop. Keep matching filters and let Resect update affected
consumers; isolate and explain genuinely unsupported residual work.

| Tool | MCP preview | MCP apply | CLI distinction |
| --- | --- | --- | --- |
| `alias` | `dryRun: true` | `dryRun: false` | Applies unless `--dry-run` |
| `naming` | `fix: true, dryRun: true` | `fix: true, dryRun: false` | Reports without `--fix` |
| `test-relocation` | `fix: true, dryRun: true` | `fix: true, dryRun: false` | Requires `--fix` to apply |
| `mock-cleanup` | `fix: true, dryRun: true` | `fix: true, dryRun: false` | Requires `--fix` to apply |
| `organise` | Report only | No apply mode | Use a separately previewed `move` |
| `tidy` | `experimental: true, dryRun: true` | `experimental: true, dryRun: false` | Requires `--experimental --fix`; category selection uses `--fix=<categories>` |

For `test-relocation`, `mock-cleanup`, and `tidy`, MCP `fix: false` requests an
analysis-only report even if `dryRun: false`. Omitting `fix` preserves their
existing MCP behavior: preview by default, apply with `dryRun: false`.
For `naming`, `fix: true, dryRun: true` includes the planned renames.

Keep every scope/filter and mode input unchanged between preview and apply.
`verify` exists on MCP `alias` and `mock-cleanup`, not on the other tools in this
table. Their internal checks and project checks still matter. `force` bypasses
specific guards and may disable rollback; it is not a remedy for uncertainty.

## Import normalization and redirection (`alias`)

For normalization, pass the file/directory `target` and `prefer` (`alias`,
`relative`, or `shortest`). `extensions` selects `preserve` or `explicit`; explicit
uses the target's real extension. Review tsconfig paths and the actual runtime's
resolution rules before introducing aliases.

For redirects, pass `renameSpecifiers` as `from=to` strings. This mode replaces
normalization; do not combine it with an expectation that `prefer` also runs.
A non-relative `to` specifier can redirect all importers resolving to the same
source module, not only text equal to `from`. Relative `to` specifiers can leave
other spellings in `missedEquivalents`; report those unresolved consumers.

```json mcp-call
{
  "name": "alias",
  "arguments": {
    "target": "/repo/src",
    "renameSpecifiers": ["@old/shared=@new/shared"],
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

Use `workspace: true` to normalize across packages in MCP or `--workspace` in the
CLI. Workspace normalization rejects `renameSpecifiers`; use one mode at a time.
Keep source and target module resolution
distinct from mere spelling changes.

## Casing, tests, mocks, and layout

`naming` can infer a sibling convention using `minSiblings` and
`majorityThreshold`, or enforce an explicit `case`: `kebab-case`, `camelCase`,
`PascalCase`, or `snake_case`. Explicit case overrides majority inference.
Choose `includeTests` and `includeIgnored` intentionally. Review collisions and
case-only renames, especially on case-insensitive filesystems.

`test-relocation` finds stranded/misnamed tests and infers layout using
`conventionThreshold`. `workspace: true` includes sibling-package graphs.
Inspect source/target pairings and prevailing conventions
before applying; a filename resemblance alone is not proof of test ownership.

`mock-cleanup` removes factory keys no longer exported by the mocked module.
Inspect supported object factories and skipped/dynamic factories. Preserve
side-effectful initializers and report keys it could not safely remove.

`organise` reports misplaced modules and candidate destinations based on their
consumers. It accepts `directory`, optional `project`, and `ignore`; it has no
MCP `fix`, `dryRun`, or `workspace` field. Use `move` for selected relocations.

## Grouped cleanup (`tidy`)

Tidy is experimental and requires explicit opt-in on both surfaces. Select only
categories authorized by the user's request:

| `fixCategories` value | Effect to review |
| --- | --- |
| `dead-exports` | Removes eligible unused named export modifiers; does not delete whole files |
| `alias-normalisation` | Normalizes imports; requires `aliasPrefer`, otherwise skips this category |
| `file-moves` | Colocates eligible modules with their single importer |
| `mock-cleanup` | Removes eligible orphan mock factory keys |
| `case-renames` | Repairs inferred filename casing through moves |
| `layout-relocations` | Applies eligible organisation and test-relocation proposals |

Omitting categories (or supplying an empty list) selects `dead-exports` and
`alias-normalisation`, not every category and not an empty plan. Supply explicit
categories for a focused request. For example, preview import normalization:

```json mcp-call
{
  "name": "tidy",
  "arguments": {
    "directory": "/repo",
    "experimental": true,
    "dryRun": true,
    "fixCategories": ["alias-normalisation"],
    "aliasPrefer": "relative",
    "maxChanges": 20
  }
}
```

Use `scope` for a subtree, `workspace` for cross-package coverage where supported,
and fan-in/fan-out/export thresholds for findings. Keep a concrete `maxChanges`
limit (default 50) and inspect the plan if it is exceeded; do not raise it merely
to get past a refusal. Assess entrypoints and external consumers before applying
`dead-exports`. Review selected, skipped, applied, and rolled-back results rather
than treating every reported finding as fixed. Tidy has no MCP `verify` argument;
journaling is available when its clean-baseline requirement is met. An explicit
`out` writes the JSON report to that path, including in preview/report-only mode;
it does not authorize source changes.
