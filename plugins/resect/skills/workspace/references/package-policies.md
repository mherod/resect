# Package policies and project defaults

## Consumer dependency contracts (`deps`)

Use `workspace` and `deps` to discover the existing graph and repair supported
drift. Do not reconstruct consumer requirements with repeated file reads or
hand-edit changes already expressible by `deps`. Read the specific policy only
to understand a reported decision; creating or changing policy needs an actual
user requirement. Apply the reviewed repair through `deps` and retain its
package-manager refresh, rollback and idempotence checks.

A provider package declares what its consumers must depend on using
`package.json#resect.consumerDependencies`. Entries are dependency names or
objects with `name`, optional `section`, `specifier`, and
`includeWorkspaceClosure`. For example, in the provider's manifest:

```json
{
  "resect": {
    "consumerDependencies": [
      "zod",
      { "name": "react", "section": "peerDependencies", "specifier": "^19" },
      { "name": "@example/schema", "includeWorkspaceClosure": true }
    ]
  }
}
```

Absent overrides inherit the provider's dependency section and version.
Sections are `dependencies`, `peerDependencies`, `optionalDependencies`, or
`devDependencies`. Workspace closure follows internal workspace packages, not
the arbitrary transitive dependency tree of an external npm package. Inspect
the returned reason chains before accepting propagated requirements.

`deps` can add, align, or move consumer dependency entries and add missing Turbo
build edges. Existing `^build` edges avoid redundant explicit edges. Conflicting
requirements, invalid policies, and missing provider dependencies need a real
policy decision; don't guess a version or delete a contract to silence them.
`strict: true` makes remaining drift/conflicts/issues a failing result; it does
not enable mutation. Keep report, fix preview, and applied repair distinct.

Application refreshes the lockfile through the detected package manager. Allow
for its normal network/process requirements and inspect failure output. Do not
claim success from a manifest diff alone: require the final idempotence report
and check whether rollback restored every touched file after a failure.

## Restricted public dependencies (`package-audit`)

Restrictions are a separate top-level manifest field:

```json
{ "restrictedDependencies": ["next", "react-dom"] }
```

The audit traces each declared public export, preserving subpaths, conditions,
fallback branches, and eager/lazy/type-only import chains. Cite the path and
condition that reaches a restriction. Keep incomplete static coverage visible;
absence of a detected chain is not proof that dynamic loading is safe.
`strict: true` fails on restricted runtime imports or incomplete coverage.

To inspect a proposed cross-package move without writing:

```json mcp-call
{
  "name": "package-audit",
  "arguments": {
    "directory": "/repo/packages/ui",
    "moveSource": "/repo/apps/web/widget.ts",
    "moveTarget": "/repo/packages/ui/src/widget.ts",
    "strict": true
  }
}
```

Both move paths are required together. A planner refusal is evidence the move
was blocked; it is not a completed comparison or permission to force the move.
The audit never applies those source edits.

For explicitly requested runtime testing, build the trusted package first,
then use `node: true`. This executes built public import/require entrypoints in
fresh Node processes. Report checked, failed, and skipped targets. Even alongside
a proposed move, runtime checks test the **current build**, not the in-memory
proposal. Static analysis and successful Node execution establish different facts.

## Configuration and surface differences

`resect.config.ts` or `.resect/config.json` supplies `prefer`, `ignore`, `verify`,
`transformConfigPath`, and command-specific `commands` overrides. At one level,
the TypeScript file wins. Explicit supported arguments override command defaults,
then global defaults, then built-ins. Configured transform paths resolve relative
to the config directory; JavaScript/TypeScript configs execute when loaded.

`discover` reports the located configuration and resolved defaults. MCP command
default loading searches upward from the **server's working directory**; an
absolute `project` argument does not retarget that lookup. Inspect the host
launch configuration and pass explicit supported values when target-repository
defaults matter. For CLI fallback, run from the target repository. Do not assume
that omitted `transform` means no transform when a default is configured.

MCP `discover` accepts `directory`, `workspace`, and `onlyRelatedTo`. Its JSON
report includes file ownership, config references/include/exclude rules, and
resolved Resect defaults. The filter limits reported ownership without changing
config file counts. `workspace` itself accepts only `directory`. CLI presentation
options such as `--json` and `--verbose` remain CLI-specific.
`deps` has no `project` or `workspace` flag:
its directory already selects the workspace. `package-audit` selects one package
and optionally accepts `project` to resolve its compiler context.
