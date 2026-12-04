# Advanced refactoring modes

Use the live MCP schema or installed CLI help for exact arguments. Examples use
absolute placeholder paths and explicit previews; replace paths with the user's
repository. Reuse the reviewed inputs when applying an authorized change.
Every supported mode below must run through the actual Resect operation for
both preview and application. Do not copy generated text into files or write
an equivalent refactoring script. Use source reads for exact selections and
review; retain the operation's complete consumer, semantic and freshness checks.

## Moves, batches, and package boundaries

`move` accepts either `source` plus `target`, or a nonempty ordered `batch` of
those pairs. A batch reuses the project graph and runs a shared before/after
verification gate. Use this batch form for compatible requested moves instead
of repeated single-file scans or manual moves/import rewrites. This amortizes
graph loading and verification while preserving consumer coverage. It applies
moves sequentially; do not assume atomicity or
retry the entire batch after a partial result without inspecting actual paths.

```json mcp-call
{
  "name": "move",
  "arguments": {
    "batch": [
      { "source": "/repo/src/a.ts", "target": "/repo/src/shared/a.ts" },
      { "source": "/repo/src/b.ts", "target": "/repo/src/shared/b.ts" }
    ],
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

The CLI reads the array from `--batch=<moves.json>`. Include case-only renames,
destination collisions, aliases, barrels, dynamic imports, `require`, and mock
specifier rewrites in the preview review when they occur. `rename` changes an
exported symbol and its consumers; `move` changes the file path.

For cross-package moves, use `workspace`, `analyze-impact`, and `package-audit`
as appropriate. Review destination public subpaths, source barrel changes,
dependency additions, and `restrictedDependencies` refusals. Set `workspace`
when the tool exposes it and consumer coverage spans packages. A guessed root
package import can be wrong when the manifest exposes a dedicated subpath.

Same-package moves preserve each importer's existing style unless `prefer` is
explicitly `alias`, `relative`, or `shortest`. `extensions: "explicit"` adds the
target's real extension to rewritten relative specifiers; `preserve` is the
default. Explicit does not mean synthesizing `.js` for a `.ts` target. Check the
actual loader: Node's type stripping does not resolve tsconfig path aliases.

## Private class member rename

Use `rename` with `file`, exact `oldName`/`newName` and a zero-based UTF-16
`position` inside the declaration name or a resolved access. Hash-private names
retain `#` on both sides. Fields and implemented methods support instance/static
accesses and nested closures; unrelated classes, object keys and strings stay
unchanged. MCP previews by default; CLI/library apply unless a preview is explicit.

```json mcp-call
{
  "name": "rename",
  "arguments": {
    "file": "/repo/src/box.ts",
    "oldName": "#cache",
    "newName": "#value",
    "position": 19,
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

The example offset matches `export class Box { #cache = 1; }`; calculate the
actual source offset before invoking it. Review collisions and conservative
refusals for public/protected members, parameter properties, accessors,
decorated/ambient/abstract/merged/overloaded/inherited shapes and ambiguous
TypeScript-private runtime access. Computed keys, reflection, casts, spreads and
calls receiving possible instances can make coverage incomplete. Force and
disabled additional verification cannot override these proofs. One project only;
do not combine position with propagation or workspace. Applied changes support
the established opt-in journal and later-edit-safe undo.

## Named and default exports

`convert-export` changes one selected module's public export form within one
configured project. Supply `file`, `oldName`, and `newName`; exactly one name
must be `default`, and the other must be an explicit valid identifier export
name. It rejects `workspace: true`. Use `rename` for a named-to-named change.

```json mcp-call
{
  "name": "convert-export",
  "arguments": {
    "file": "/repo/src/Button.ts",
    "oldName": "Button",
    "newName": "default",
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

For the reverse direction, use `oldName: "default"` and an explicit named
destination such as `newName: "Button"`. Supported roots are unambiguous local
named functions/classes and initialized single-identifier `const` declarations,
including local export-list aliases. Private declaration names and consumer-local
bindings remain unchanged. Live export aliases preserve identity; direct explicit
barrels retain their public names, so downstream consumers keep their existing API.

Review `convertedExport`, exact `edits`, affected references and structured
`errors`. Anonymous/default expressions, mutable or destructured bindings,
type-only roots, imported/re-exported roots, destination collisions and ambiguous
or incomplete consumer coverage refuse before any write. Affected namespace/star,
dynamic import, `require`, mock and import-type forms are also refused when
identity cannot be proven. `force` cannot override these semantic refusals.
Use the shared preview, verification and recovery workflow; `journal: true`
records every changed path after a successful apply with a clean tracked baseline.

## Selected declarations and dependency groups

`move-declaration` takes `file`, `target` and a zero-based UTF-16 `position`
inside one top-level declaration's name. It supports a private or directly
named-exported function with a body, type alias or interface in a TypeScript
ESM module. The target can be new or existing, within the selected project and
nearest package boundary. It must match the unchanged tsconfig.

```json mcp-call
{
  "name": "move-declaration",
  "arguments": {
    "file": "/repo/src/cart.ts",
    "target": "/repo/src/format-price.ts",
    "position": 42,
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

Compute the offset from the current source; 42 is only a placeholder. Review
`movedDeclaration`, `createdDestination`, exact `edits`, references and errors.
Required imports move with their aliases and type-only semantics. Existing
source uses import the declaration back; direct imports and explicit re-exports
follow the destination without changing downstream public aliases. Unrelated
declarations remain in place, and no compatibility re-export is added.

For a declaration that uses source-local helpers or types, use `additionalPositions`
(repeatable CLI `--with-position`) to select the complete group explicitly. A missing
dependency returns its declaration-name position in `dependencyGroup.declarations`
with `selected: false`. Review that closure and select only the intended members;
Resect never silently moves additional declarations. Use the actual group operation
for preview and application instead of moving the declarations with reads/writes.

```json mcp-call
{
  "name": "move-declaration",
  "arguments": {
    "file": "/repo/src/cart.ts",
    "target": "/repo/src/format-price.ts",
    "position": 120,
    "additionalPositions": [6, 42],
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

Offsets above are placeholders; compute them from the current source. Groups also
support initialized `const` helpers with one identifier binding per statement and
inert initializers. They preserve source order, comments, mutual recursion, imported
aliases and shared runtime values. Review `dependencyGroup` for dependencies,
remaining source references, transferred/retained imports and export/import-back
effects. Additional private helpers stay private unless source references require
an export and import-back. Unrelated declarations remain untouched. One plan,
verification transaction and optional journal entry cover the entire group.

Literal dynamic imports and inline `import("module").Type` / `typeof import("module")`
references move with their exact resolved identities. Relative paths are rebased;
lazy imports remain inside the declaration and type references introduce no runtime
load. Literal JSON import options and import-type `resolution-mode` attributes
(`import` or `require`) are supported when their targets are proven. Computed
specifiers/options, unknown attributes and unproven targets identify the exact
source location and refuse. Use this operation for those supported references
instead of manually moving the declaration or rewriting its module strings.

Value moves require inert source/destination eager runtime dependency closures. Active
initialization and external eager runtime dependencies refuse the move independently
of typechecking. Type declarations require explicit type-only dependencies and
consumers. Unselected local captures, mutable/eager helpers, default/merged/overloaded/ambient roots, file-context
dependencies, conflicts, new cycles and incomplete consumer coverage refuse
before writes. Affected namespace/star/dynamic/require/import-type/JSDoc consumer edges
are unsupported; `force` cannot broaden these forms. Workspace expansion and
cross-package movement are unsupported.

Previews create no files, directories or history. Apply rechecks source,
configuration, resolution, path ancestry and destination absence. With enabled
recovery, failed writes or verification restore prior contents and new-file
absence. An explicit `files` entry for a missing destination makes baseline
verification incomplete, even if creating it removes the diagnostic. Follow the
shared verification policy; do not silently disable checks to proceed.
Successful journaled moves can be undone, removing a newly created destination.

## AST transforms during a move

`transform` names a trusted config that exports `{ transforms: [{ from, to }] }`
or the rule array. Rules match normalized property/element-access AST expressions
in the moved file, for example `import.meta.env.MODE` to `process.env.NODE_ENV`.
They are not arbitrary substring replacements across the repository.

```json mcp-call
{
  "name": "move",
  "arguments": {
    "source": "/repo/src/config.ts",
    "target": "/repo/packages/shared/src/config.ts",
    "transform": "/repo/.resect/transforms.js",
    "dryRun": true,
    "verify": true
  }
}
```

Loading JavaScript configs executes them, including during preview; use only
trusted configs. Inspect project defaults too: `transformConfigPath` can supply
a transform when the argument is omitted. Review `transformRewrites`, import
normalization, and diagnostic deltas. Transformed moves support verification
rollback; plain moves can remain applied after failed verification. Check the
reported rollback outcome and on-disk state, especially after an explicitly
authorized dirty-worktree operation disables whole-file Git rollback.

## Shared code and JSX extraction

Use `similar` to inspect candidates, then preview `extract-common` with matching
selection criteria. Its `group` is one-based and depends on the current scan;
different thresholds or filters can change the numbering. It supports
`threshold`, `nameThreshold`, `sameNameOnly`, `skipSameFile`, `minLines`,
`skipDirectives`, `skipWrappers`, `onlyRelatedTo`, and `workspace`. Review every selected member
and the extraction preview instead of treating similarity as semantic proof.
Without `output`, a canonical implementation remains in place; with `output`,
inspect the new shared module and rewired consumers. Preserve directives and
check dependency cycles. `onlyRelatedTo` selects groups containing a matching
member; other members in that group can lie outside the matching path.
`strict` is a failing-result policy, not permission to apply.

For `extract-component`, use a JSX tag/component name or a one-based inclusive
range such as `L12-40`/`12-40`. A selector must resolve to exactly one JSX node;
use reported candidates to narrow ambiguous tags. Review `classification`,
prop types, captured values, generated imports, and `generatedModule`.
Parent state, setters, memoized results and callbacks can become typed props;
their hook declarations remain in the parent. `classificationError` or `blocked`
hook invocations inside the selection are not a valid extraction plan. Resolve
the specific limitation within scope before applying; `force` cannot move those
calls into a child. This tool accepts `file`, `selector`, `newFile`, `project`,
`dryRun`, `force`, and `journal`; use `project` for an explicit tsconfig, including
nonstandard filenames. It has no `verify` argument. It performs its own
before/after typecheck and rollback. Opt into `journal` for undo of a successful
extraction; inspect the nested `result` and run the target project's relevant
checks.

For a JSX subtree moving into another package, use a new file covered by an
existing, unambiguous source barrel in the destination package's `exports`.
The caller must resolve that public import already. Preview the barrel export,
generated component and caller together. Resect refuses dependencies that point
back into the source package or the selected barrel, and checks both tsconfigs
on apply. A failed or incomplete check rolls back all three files. Cross-package
apply requires a clean worktree even with `force`. Use `move` for relocating an
entire component file.

## Selected statement extraction

`extract-function` takes `file`, an available helper `name`, and zero-based
UTF-16 half-open `start`/`end` offsets computed from the current source. Select
complete contiguous variable or expression statements in one block inside an
ordinary synchronous function in a TypeScript module. The helper remains private
in the same file; no destination path is accepted.

```json mcp-call
{
  "name": "extract-function",
  "arguments": {
    "file": "/repo/src/cart.ts",
    "name": "calculateTotal",
    "start": 80,
    "end": 145,
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

The example offsets are placeholders. Review `extractedFunction`, its typed
parameters and optional returned value, exact `edits`, and structured `errors`.
Stable enclosing local reads become parameters; existing module bindings stay
live. No escaping value produces a plain call; one escaping `const` or `let`
value initializes the original binding from the helper result.

Multiple outputs, outer writes, reassigned inputs, unsafe capture or type context,
partial selections, control-flow statements, directives, methods, async/generator
contexts and `this`/`super`/`arguments` dependencies refuse before writes. Force
cannot override these refusals. Required source/type/configuration/resolution
inputs are rechecked before apply. Use the shared verification and recovery flow;
opt-in history records a successful extraction for guarded undo. MCP previews by
default; CLI and library apply by default.

## Direct-call signature changes

`change-signature` takes a `file`, a zero-based UTF-16 `position` inside a named
function declaration, and an ordered `parameters` array describing its complete
final signature. Retained entries use zero-based original `from` indices and an
optional replacement `name`. Omitted parameters must be unused.

```json mcp-call
{
  "name": "change-signature",
  "arguments": {
    "file": "/repo/src/format.ts",
    "position": 16,
    "parameters": [{ "from": 1, "name": "label" }, { "from": 0 }],
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

Compute offsets from current source. Review `changedSignature`, every original
callee identity in `calls`, `callCount`, exact edits and errors. To discover calls
before appending, preview the identity mapping. Appended entries follow retained
ones and supply `name`, explicit `type`, and `arguments`: one `{file, position,
value}` per original call, including recursion. `value` must be a primitive
literal; no argument is inferred or fabricated. CLI accepts this array as JSON
in `--parameters`; MCP accepts the structured array directly.

Only required identifier parameters and resolved direct calls through named
imports/explicit named re-exports are covered. Effects and initialization failures
must survive argument reordering/removal. Escapes, incomplete consumer coverage,
overloads, optional/default/rest/destructured parameters, indirect/spread calls
and unsupported module forms refuse atomically. TypeScript suppression comments
prevent mandatory virtual type proof; `noCheck`, `verify:false` and force cannot
disable that proof. Shared stale-input, verification/recovery and journal/undo
policies apply. MCP previews by default; CLI and library apply by default.

## Introduce a parameter from a constant

`introduce-parameter` takes `file`, an available parameter `name`, and UTF-16
half-open `start`/`end` offsets covering exactly one expression in a named
function body. Review the inferred primitive `type` and original `value` in
`introducedParameter`, every original call identity, exact edits and refusals.
Only the selected occurrence changes; direct callers receive its original value.

```json mcp-call
{
  "name": "introduce-parameter",
  "arguments": {
    "file": "/repo/src/discount.ts",
    "name": "rate",
    "start": 67,
    "end": 70,
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

Compute offsets from current source. This slice supports primitive literals and
bounded closed arithmetic/logical constants, including plain templates, negative
zero and bigint literals. It never executes source to obtain a value. Reads,
calls, allocations, unsupported operators/roles, capture and incomplete direct
call coverage refuse. Do not fabricate caller substitutions or bypass a refusal
with force. The signature command's mandatory type proof and shared mutation,
verification/recovery and optional history policies apply. MCP previews by
default; CLI and library apply by default.

## Extract one inline type

`extract-type` takes `file`, an available alias `name`, and exact UTF-16 half-open
`start`/`end` offsets. Select one complete object, union, intersection or function
type. Review `extractedType`, its captured type-parameter names, exact insertion
and replacement, and any refusal before applying.

```json mcp-call
{
  "name": "extract-type",
  "arguments": {
    "file": "/repo/src/state.ts",
    "name": "State",
    "start": 18,
    "end": 50,
    "project": "/repo/tsconfig.json",
    "dryRun": true,
    "verify": true
  }
}
```

These offsets select the object type in
`export let state: { id: string; active?: boolean };`. Recompute them from current
source. The private alias stays in the same file before the enclosing statement;
other occurrences and runtime code remain unchanged. Supported generic bindings,
constraints/defaults, comments and line endings survive. Inaccessible or captured
constraints, partial types, existing references, unsupported ambient/namespace/
this-dependent scopes and decorator metadata refuse. Do not bypass a refusal
with force or disabled verification. MCP previews by default; CLI and library
apply by default with the shared recovery and optional journal/undo policies.

## Extract one local constant

`extract-constant` takes `file`, an available constant `name`, and exact UTF-16
half-open `start`/`end` offsets. Select a whole return value or one identifier-bound
const/let initializer directly in a block. Review the two exact edits and
`extractedConstant` before applying. Other occurrences remain unchanged.

```json mcp-call
{
  "name": "extract-constant",
  "arguments": {
    "file": "/repo/src/total.ts",
    "name": "subtotal",
    "start": 46,
    "end": 55,
    "dryRun": true,
    "verify": true
  }
}
```

These offsets select `price * 2` in
`export function total(price: number) { return price * 2; }`. Recompute them from
current source. The constant stays immediately before the statement in its block;
whole-expression calls preserve receiver, order and frequency. Type and binding
proofs must preserve the expression and its receiving binding/function.
Partial selections, conditional/loop-header subexpressions, assignment/update or
suspended evaluation, anonymous naming changes and unprovable typing refuse.
Do not expand the selection or force past a refusal. CLI/library apply by default;
MCP previews, with the existing recovery and opt-in journal/undo policy.

## Whole-directory relocation

Use `move-directory` with explicit `source` and `target` roots. Preview the
complete `movedFiles` map and consolidated edits before applying. The tree must
contain only supported source files and directories admitted by one tsconfig
and package; empty child directories are preserved. The destination must be
absent, except for a case-only selected basename rename.

```json
{
  "name": "move-directory",
  "arguments": { "source": "src/cart", "target": "src/domain/cart", "dryRun": true }
}
```

Assets/configs, symbolic/hard links, special files, nested roots, target merging, protected
entrypoints and incomplete or stale proof refuse. Workspace expansion and
transforms are unsupported. CLI/library apply by default; MCP previews.
`prefer` and `extensions` retain the existing specifier policies.

Apply uses one verification/recovery transaction. Force only permits dirty
worktrees and keeps their disabled-rollback policy; inspect `retainedPaths` on
failure. Optional history records the whole tree as one operation. Undo restores
casing, empty directories and outside importers, but refuses unrecorded tree
additions even with force. Failed undo verification restores the applied state.

## Explicit private declaration deletion

Use `delete-declaration` only when the user has requested removal of an explicit
private top-level function, type alias or interface. Supply its `file` and
zero-based UTF-16 name `position`; `entrypointGlobs` is an optional array of
additional protected patterns. Inspect `selectedDeclaration.removedText`, exact
edits, `coverage`, `references` and `protection` before applying.

Self references inside the removed declaration disappear. Any remaining value,
type or documentation reference blocks deletion. Exported bindings and package,
binary, framework and custom entrypoints are protected. Out-of-project binary
shims, incomplete source/typing proof, scripts, ambient/merged/nested declarations,
classes, variables and whole-file removal refuse. Keep imports and unrelated
comments. This does not infer bulk targets from `unused` advice.

CLI/library apply by default; MCP previews. Use `journal: true` for optional
history and guarded undo. Neither `force` nor disabled additional verification
bypasses the mandatory proof. Recheck the plan after a source or manifest change.

## Selected class interface extraction

Use `extract-interface` with one top-level class's UTF-16 name position, an
available interface name and explicit public instance member names:

```json
{
  "name": "extract-interface",
  "arguments": {
    "file": "/project/src/repository.ts",
    "name": "RepositoryContract",
    "position": 13,
    "members": ["id", "load"],
    "dryRun": true
  }
}
```

Compute offsets from the actual source. Review the interface's source-ordered
members, optional/readonly markers, parameter and imported types, export status
and appended `implements` clause. The original implementation and consumers
remain unchanged. Only concrete, non-generic classes and supported public
instance properties/implemented methods qualify. Private/protected/static,
accessor, inherited, computed, overloaded, decorated, ambient and this-dependent
contracts refuse; inferred types must be nameable without an `any` fallback.

CLI/library apply by default; MCP previews. Set `dryRun: false` for the reviewed
apply and `journal: true` for optional history and guarded undo. Semantic and
stale-input proof remains mandatory with `force` or disabled extra verification.

## Barrel inlining

`inline` requires a pure re-export barrel and rewrites eligible importers to
canonical sources. It leaves the barrel file in place. Review aliases and
type-only imports, plus namespace/dynamic/mixed-source cases that cannot be
rewritten. An unforced conflicted plan refuses writes; `force` does not make
unsupported forms supported. Report skipped consumers or partial completion.
Use a separate `unused` assessment before any requested barrel deletion.

## Local constant inlining

Use `inline-constant` with a UTF-16 position inside one local const declaration
or its sole read. The initial form requires a closed primitive initializer and
an adjacent pure return or single const/let initializer in the same function
block. Review `inlinedConstant` and exact edits before applying.

```json mcp-call
{
  "name": "inline-constant",
  "arguments": {
    "file": "/workspace/app/src/total.ts",
    "position": 32,
    "dryRun": true,
    "verify": true
  }
}
```

Refuse dependency reads, calls, allocations, effects, multiple or type/documentation
references, writes, exports, module-level constants, destructuring, declaration
lists, loops, closures, conditional evaluation and intervening statements.
Comments, precedence and inferred expression/binding/function types must remain
unchanged. Force and optional verification settings never disable semantic proof.
Use optional journal/guarded undo for successful changes. The barrel `inline`
command keeps its separate arguments and behavior.

## CLI and library integration

Use MCP for connected agent work and CLI help for shell/CI automation. CLI
`--dry-run --json` can expose structured edits on commands that support it;
apply them through the corresponding CLI operation, never by writing the JSON
edits yourself. If a connected MCP version lacks a mode, check the installed
CLI before considering a manual residual. Name the exact unsupported capability;
do not treat a semantic refusal as permission to bypass Resect.

When asked to integrate the library, import public APIs and option/report types
from `@mherod/resect`, not private source paths. Under Node, call
`setRuntime(nodeRuntime)` before filesystem-touching APIs; Bun is the default.
Runtime adapters are also exported from `/node`, `/bun`, and `/runtime` package
subpaths. Inspect the installed declarations for the chosen API: lower-level
planners and mutation wrappers have different responsibilities. Preserve preview,
guards, and verification deliberately; MCP field names/defaults are not a library
contract. For example, library `moveModule` takes parsed transform rules rather
than the MCP transform-config path.
Data-returning entrypoints include `findInProject`, `discoverProjectReport`,
`runExtractCommon`, `previewExtractComponent`, `executeExtractFunction`, `executeConvertExport`, `executeMoveDeclaration`, and
`executeWorkspaceAlias`.
`applyNamingFix` and `applyTidyFixes` expose the corresponding repair paths.
