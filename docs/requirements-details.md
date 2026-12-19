# Requirements register details

These fields are part of the product contract in [REQUIREMENTS.md](../REQUIREMENTS.md).
They retain the full text of linked register cells; scenario IDs and metadata remain in the main document.

## SRC-011

**Scope**

Opt-in operation journal, guarded user-initiated undo, retention cap, and public-surface parity

## DR-001

**Decision**

This baseline covers the twenty-two accepted issue scopes registered above.

**Sources**

SRC-001, SRC-002, SRC-003, SRC-004, SRC-005, SRC-006, SRC-008, SRC-009, SRC-010, SRC-011, SRC-012,
SRC-013, SRC-014, SRC-015, SRC-016, SRC-017, SRC-018, SRC-019, SRC-020, SRC-021, SRC-022, SRC-023

## DR-002

**Decision**

Resect is a local developer tool without accounts, tenants, sessions, notifications, analytics, or
media.

## DR-003

**Decision**

Filesystem and process permissions remain host concerns; resect must expose executable-config trust
boundaries, report failures, and protect the workspace it mutates.

## DR-004

**Decision**

Batch moves are sequential within one process and use one setup, worktree guard, and verification
boundary.

## DR-005

**Decision**

Explicit invocation values override command defaults, which override global defaults, which override
built-in behavior.

## DR-006

**Decision**

Operation journaling is explicit, local to the project, capped at 20 retained entries, and intended
to reverse one recorded operation rather than provide a transaction log; later work blocks undo
unless the consumer explicitly forces it.

## DR-007

**Decision**

A successful move in a Git worktree unconditionally stages only its source and destination as a
rename; previews and non-Git moves do not stage.

## DR-008

**Decision**

Extend the original baseline with the owner-reported inline safety, exceptional recovery,
MCP source-scope, and declared-package-subpath outcomes. Existing scenarios remain unchanged.
The broader destination-project verification suggestion in SRC-036 remains a follow-up proposal;
MOVE-007 requires valid rewritten imports without deciding a new workspace verification policy.
Recovery clauses apply only when checkpoint recovery is enabled; deliberate leave-applied modes
must still report failure truthfully and are not silently converted into rollback modes.

**Sources**

SRC-030, SRC-031, SRC-032, SRC-033, SRC-034, SRC-035, SRC-036, SRC-037

## DR-010

**Decision**

The repository owner selected workspace reporting and verified mock fixes on 2026-12-19.
SRC-038 names both commands. [The workspace proposal](https://github.com/mherod/resect/issues/267)
supplies the reporting boundary. The decision here replaces its proposed blanket refusal of fixes.

On the CLI, MCP and library, workspace mode is opt-in. Resolve the reporting directory once.
Discover from the explicit project directory or the parent of its valid configuration, otherwise
from the report directory. A selected workspace must contain that directory. Include declared
packages and the base project when present. Include non-solution configurations and their
references, using the selected configuration as a fallback where needed. Deduplicate canonical
configuration and source paths. A root configuration is optional. A valid standalone project or
an empty workspace can supply a clearly identified fallback report.

Use the absolute normalized directory as the report root. Identify the workspace separately and
order coverage by normalized path. Identify a package by its root or manifest, with its name
as display information. Give packages and configurations a status, unique scanned-file count and
reason for any omission or failure. Keep failed manifests visible. Preserve existing ignore,
framework and test rules. A usable scan with omissions is partial. Invalid selection, discovery
failure or no usable project is a failure. Return the available evidence on every surface.

Organise provides package-local advice only. Mock cleanup uses sibling exports as evidence,
keeps unknown targets distinct from unsupported factories and edits only proven orphan keys
inside the requested directory and owning package. Require explicit application through CLI
or library fix intent or MCP dryRun=false. Dry runs, fix=false and default MCP calls never write.

Before applying, require complete coverage, a rollback-safe clean worktree, fresh inputs and
a complete diagnostic baseline for every selected configuration. Force cannot waive these
requirements and verification cannot be disabled. Compare each configuration after the writes
against its own baseline. A failed write, incomplete check or new diagnostic fails the whole
operation. Restore the files changed by this invocation across all packages, protect intervening
edits and identify any unrestored paths with the original failure. Leave unrelated files and
the index alone. Single-project fixes retain their existing policy.

## Workspace hygiene lifecycle

- WSH-001 through WSH-006 cover entry, selection and fallback.
- WSH-007 through WSH-014 describe coverage, partial results, advice and target evidence.
- WSH-015 through WSH-020 cover preview, direct refusal, freshness, application and verification.
- WSH-021 through WSH-024 cover failed writes, regression, incomplete checks and recovery failure.

## DR-017

**Decision**

Convert one supported named value export to default or one supported default value to an explicit
named export within a single selected project's declared source set. Preserve the private
declaration, consumer-local names and existing barrel public names. The caller selects exactly one
default side and one valid identifier name. Existing rename defaults remain unchanged.

Supported roots are unambiguous named function/class declarations and initialized simple identifier
const bindings in single-declarator statements, exported directly or through local export lists.
Named default function/class declarations and local default export aliases are supported.
Preserve declaration timing and live binding; never replace a live alias with a snapshot expression.

Static ESM imports retain aliases, local references, type-only semantics, mixed bindings, attributes
and specifier spelling. A lone converted named import uses default-import spelling; mixed lists and
inline type-only specifiers may retain named-list spelling with an explicit default alias.
Explicit re-exports change the source-side name while preserving the barrel's public name, so
downstream consumers and local export lists keep their existing surface. Do not introduce wildcards.

Refuse anonymous/default expressions, export-equals assignments, imported or direct re-export roots,
mutable let/var roots, destructured or multi-declarator const roots, type-only roots, enums,
namespaces, ambient/decorated/merged/overloaded roots, and duplicate or invalid destination names.
Refuse ambiguous star/namespace consumption and unsupported dynamic, require, mock, import-type,
semantic JavaScript JSDoc or augmentation consumers. Side-effect imports and require.resolve paths
stay unchanged. A namespace beyond a preserved barrel surface is unaffected.

Malformed, unreadable or skipped selected files, computed module loads, unresolved local/alias
edges, and required local modules outside the selected set prevent complete coverage. Ordinary
external packages remain outside the local consumer graph. Invalid pre-existing destination-name
consumers must not silently acquire the new export. Refuse stale source, membership, compiler
settings or resolution before writing. Force does not override any semantic or coverage refusal.

Exact previews, MCP default preview, opted-in history, guarded undo and enabled exception recovery
retain the existing mutation contract. No-consumer conversions still change the selected root.
Invalid direction selectors refuse rather than report a no-op.

**Sources**

SRC-045

## Operator

**Limitation and direct-attempt coverage**

Workspace fixes require complete coverage and a clean, verified operation under WSH-016 through WSH-024.
Fatal writes, invalid config, malformed manifests, unprotected dirty mutations, unsafe undo
attempts, no-op or framework-reserved naming moves, false delete advice for convention or package
entrypoints, and unexpected stream failures are refused, excluded, or reported; MOVE-002, CFG-004,
BATCH-005, UNDO-004, NAM-005, ANLY-003, ANLY-005, ANLY-006, CLI-002. Scan progress is suppressed for
JSON and non-interactive stderr; CLI-004, CLI-005.
Unforced inline conflicts precede all writes; INLN-003. Enabled exception recovery reports the
original error and restoration outcome, settling pending writes first; ROLL-002, ROLL-003, ROLL-004.
Propagated rename refuses incomplete coverage, semantic conflicts and stale inputs before writes;
REN-011, REN-012, REN-016. Force does not override those boundaries.
Export conversion has the same direct-attempt refusal boundary; EXPC-006, EXPC-007, EXPC-010.
Declaration movement also rechecks destination absence, ancestry and package scope; MDEC-013.
Statement extraction rejects invalid selections, unsafe data flow and stale inputs;
EFUN-005, EFUN-006, EFUN-009, EFUN-010.

**Passive perspective**

Resolved configuration, previews, staged Git renames, journal identifiers, location-aware
target-casing findings, source-focused metrics, generated-artifact exclusions, framework entrypoint
assumptions, package public API and unknown-usage classifications, framework-aware barrel findings,
quiet expected closed-pipe exits, and interactive scan progress are observable; CFG-005, BATCH-001,
MOVE-005, BATCH-008, JOUR-001, UNDO-003, NAM-001, NAM-004, AUDIT-001, AUDIT-002, AUDIT-003,
ANLY-001, ANLY-002, ANLY-003, ANLY-004, ANLY-005, ANLY-006, ANLY-007, ANLY-008, ANLY-009, ANLY-010,
ANLY-011, ANLY-012, BARL-001, BARL-002, CLI-001, CLI-003, CLI-006, CLI-007.
Declared subpath moves and inline output preserve package and execution semantics; MOVE-006,
MOVE-007, INLN-001, INLN-002.
Propagated rename previews expose every affected file, symbol and exact edit; REN-013.
Export conversion previews identify the selected export and every exact edit; EXPC-008.
Statement extraction exposes the complete helper and replacement; EFUN-007, EFUN-008.
Signature changes expose the complete parameter and resolved-call mapping; SIG-005, SIG-009, SIG-010.
Parameter introduction exposes one selected expression and every affected call; IPAR-003, IPAR-008, IPAR-009.
Type extraction exposes one alias insertion and one selected replacement; ETYP-004, ETYP-007, ETYP-008.
Constant extraction exposes one local insertion and one selected replacement; LCON-004, LCON-007, LCON-008.
Declaration deletion exposes exact removal and reference/protection evidence; DDEL-006, DDEL-007, DDEL-008.

## API Consumer

**Access scope and capabilities**

Invokes MCP or library operations against an explicitly supplied project and receives structured
results.

**Limitation and direct-attempt coverage**

Direct workspace application retains the same checks and recovery as the CLI under WSH-016 through WSH-024.
Invalid or empty batch input and unsafe undo attempts are rejected before mutation; BATCH-007,
UNDO-004.
Inline conflicts and exceptional mutation recovery share the refactor boundary; INLN-003,
ROLL-002, ROLL-003, ROLL-004. Explicit MCP source selection survives execution; NAM-009, FIND-001.
Propagated rename shares coverage, semantic and stale-input refusal across direct API calls;
REN-011, REN-012, REN-016.
Export conversion shares direct API scope, semantic and stale-input refusal; EXPC-006, EXPC-007, EXPC-010.
Statement extraction shares selection, semantic, freshness and recovery outcomes;
EFUN-005, EFUN-006, EFUN-008, EFUN-009, EFUN-011, EFUN-012.
Signature changes share mapping, semantic, coverage, freshness and recovery boundaries;
SIG-006, SIG-007, SIG-008, SIG-011, SIG-013, SIG-014.
Parameter introduction retains unsafe-selection, coverage, freshness and recovery boundaries;
IPAR-005, IPAR-006, IPAR-007, IPAR-010, IPAR-012, IPAR-013.
Type extraction retains invalid-scope, binding, freshness and recovery refusals;
ETYP-005, ETYP-006, ETYP-009, ETYP-011, ETYP-012.
Constant extraction retains invalid selection, evaluation, typing, freshness and recovery refusals;
LCON-005, LCON-006, LCON-009, LCON-011, LCON-012.
Declaration deletion retains explicit selection, reference/protection, coverage and recovery boundaries;
DDEL-003, DDEL-004, DDEL-005, DDEL-009, DDEL-010, DDEL-012, DDEL-013.

**Passive perspective**

MCP mutations and undo default to dry-run, while journal entries, location-aware target-casing
findings, audit exclusions, generated-artifact exclusions, framework entrypoint assumptions and
exclusions, package public API and unknown-usage classifications, and framework-aware barrel
findings are structured; JOUR-001, UNDO-003, BATCH-006, NAM-001, NAM-004, AUDIT-004, ANLY-001,
ANLY-002, ANLY-003, ANLY-004, ANLY-005, ANLY-006, ANLY-007, ANLY-008, ANLY-009, ANLY-010, ANLY-011,
ANLY-012, BARL-001, BARL-002.
Move and inline outcomes preserve binding identity; MOVE-006, MOVE-007, INLN-001.
Literal re-export metadata remains observable without changing membership; EXPT-001 through EXPT-003.
Propagated rename previews are exact across surfaces, and MCP defaults to preview; REN-013, REN-014.
Export conversion has the same exact-preview and MCP-default behavior; EXPC-008, EXPC-009.

## Entry

**Decision or rationale**

Journal, configuration, transform, batch, target-casing, source-analysis, and barrel-analysis entry
points are explicit.

## DR-018

**Decision**

Move one position-selected named function with a body, type alias or interface within
one selected TypeScript ESM project and the same nearest package. The position is a
zero-based UTF-16 offset at the declaration name. Support private and directly named
exports, new destinations admitted by the selected configuration, and compatible
existing destinations. Preserve attached documentation, generic parameters and recursion.
An unreferenced private declaration remains a valid selection.

An optional explicit group adds declaration-name positions from the same source;
SRC-059. Report the exact transitive source-local dependency closure by binding
identity, including required unselected members and remaining source references.
Every required member must be explicitly selected. A group may additionally include
initialized const helpers with one identifier binding per statement and inert
initializers. Mutable, ambient, destructured and multi-binding declarations refuse.
Preserve original source order, attached comments, mutual recursion and mixed types
and values in one plan and transaction. Never infer authorization to move a helper.

Retain original direct exports and the primary declaration's destination export.
An additional private member remains private unless remaining source references
require its destination export and import-back. Show those effects before apply,
keep type-only references type-only, and preserve shared runtime value identity.
Transfer required imported aliases once and retain imports still used at the source.
Apply the same consumer coverage, stale-input, verification, recovery and journal
contracts to the complete group; an unsafe member refuses the entire operation.

Refuse default roots, separately aliased root export lists, overloads, declaration
merging, ambient declarations, JavaScript/Vue roots, classes, members and arbitrary
ranges. Consumer and barrel aliases are supported. Do not create a compatibility
re-export at the source, expose unrelated declarations or move unselected dependencies.

Dependencies may be static imported bindings, literal dynamic imports or inline import
types with proven module identity, unchanged globals or references local to the selected
declaration or explicitly selected group. Refuse unselected source-local captures, writes to the moved
function binding outside its body, direct eval, computed module loads and dependencies
on the original module location or module context. Examples include import.meta,
__dirname, __filename, module, exports and require. New destination bindings must not
capture its existing references to globals.

Embedded literal references retain their evaluation point, type-only meaning and
resolved module identity, including output extensions and package conditions.
Support literal JSON import options and inline import-type resolution-mode attributes
whose value is import or require. Preserve their text and reject unknown attributes,
unproven targets or original-module context with the construct's source location.
No literal dynamic import becomes an eager static import; SRC-058.

Transfer only required imports; preserve imported/local aliases and explicit type-only
semantics. Rebase relative specifiers by resolved module identity. Reuse identical
destination bindings and merge compatible named imports without duplicate bindings.
Preserve unrelated bindings, comments and module attributes; refuse incompatible
aliases, attributes or unresolved imports instead of renaming unrelated code.

For a function move, require source, destination and their complete eager runtime dependency
closures to have inert initialization. Supported top-level forms are static imports
and exports, function/type/interface declarations and const declarations initialized
with recursively inert literals, arrays or objects without computed keys, spreads or
getters, or function/arrow expressions. Refuse top-level execution, mutable declarations,
classes, enums, namespaces, decorators, await, assets and external eager runtime dependencies.
External type-only imports remain supported. Normal work within a function body is
allowed when called, provided its binding and file-context requirements are satisfied.
A passing typecheck alone does not prove preserved initialization.

For a moved type alias or interface, transferred dependencies and affected consumers
must retain explicit type-only edges. Refuse ambiguous type/value or runtime-bearing
consumers in this slice. Unrelated source initialization remains in place, and moving
a type must not introduce a runtime dependency.

Import the moved declaration back under its private name where remaining source uses
require it. Export only the selected declaration at the destination. Redirect resolved
direct static imports and explicit re-exports while preserving local/public aliases,
type-only semantics, unrelated members, comments and attributes. Keep downstream
explicit barrel APIs unchanged. Refuse affected namespace, star, dynamic, require,
import-type, JSDoc or module-augmentation edges when their identity is not proven.

A destination must preserve the selected project's configuration and nearest package
boundary, including nested packages outside workspace lists. Never edit configuration
or manifests to admit a move. Reject same-path or case-identity ambiguity, directory
targets, incompatible formats, unsupported extensions, symlinks and metadata/generated
paths. Missing parent directories may be created only inside the proven boundary.
Refuse destination declaration/import/export conflicts and new transitive or
alias-resolved dependency cycles involving changed edges. Unrelated existing cycles
do not need to change.

Before writing, recheck every required source, membership, configuration, resolution,
package boundary and destination existence/ancestry observation. Any refusal discards
the entire plan; force changes only dirty-worktree policy. Preview creates no files,
directories or history. CLI and library apply by default; MCP previews by default.

Use the established shared mutation, verification, opt-in history and recovery
policies. Successful journaling requires recoverable prior state for every modified
and created path. Guarded undo restores modified contents and removes created files.
Refusal, preview and complete restoration create no applied history. Pending writes
settle before enabled recovery. Preserve deliberate leave-applied and forced-dirty
behavior rather than enabling restoration contrary to the existing policy; report
retained failure and restoration outcomes truthfully.

**Source**

SRC-046 — https://github.com/mherod/resect/issues/288

## DR-019

**Decision**

Extract a complete contiguous range of supported straight-line variable or expression
statements inside an ordinary synchronous function in a TypeScript module into one
non-exported helper in the same file. Require a complete, valid selected-file type context.
Use zero-based UTF-16 half-open source offsets and an explicit collision-free helper name.
Nested block placement and shadowing retain symbol identity. Stable enclosing local reads
become typed parameters; module bindings retain their live module access. Preserve required
representable type parameters or refuse with the concrete unsupported type dependency.

Replace a range with no escaping value by a call. For one selected const/let binding used
afterward, return that value and initialize the original binding from the helper call,
preserving declaration kind. Preserve statement evaluation order, narrow input and const
output types, and observable results.

Refuse empty, malformed, partial, cross-block or out-of-project selections, invalid names,
name capture, multiple outputs, outer-binding writes, reassigned incoming locals, unsafe
closure capture and ambiguous or unrepresentable dependencies. The first slice does not
relocate var declarations, nested function/class declarations, directives, dynamic scope
or control-flow statements. Await, yield, this, super and arguments dependence refuse.
Force never overrides semantic refusals. Automatic duplicate replacement, cross-file
helpers, async/generator helpers and method extraction remain outside this slice.

CLI and library apply by default; MCP previews by default. Exact previews never write or
create applied history. Recheck required source, type context, configuration and resolution
before writing. Retain shared worktree, before/after diagnostics, opt-in history, guarded
undo and exception-recovery policies. Recovery restores original contents only when enabled;
forced dirty-worktree failures retain edits and report disabled rollback truthfully.

**Source**

SRC-047 — https://github.com/mherod/resect/issues/289

## Statement extraction lifecycle

**Scenario IDs**

EFUN-001, EFUN-002, EFUN-003, EFUN-004, EFUN-005, EFUN-006, EFUN-007,
EFUN-008, EFUN-009, EFUN-010, EFUN-011, EFUN-012, EFUN-013, EFUN-014

**Decision or rationale**

Selection, typing and exact preview precede apply. Invalid or unsupported requests and
stale inputs refuse without writes. Successful recorded operations support guarded undo;
failed operations preserve truthful restoration or deliberate leave-applied outcomes.

## DR-020

**Decision**

Change one position-selected named function declaration with a body in a selected
TypeScript module. Support simple required identifier parameters, local or nested
functions, recursion and complete statically resolved direct calls. Named imports
and explicit named re-export chains preserve their original local/public aliases.
The selected project is the coverage boundary; external consumers are not inferred.

An explicit ordered mapping retains parameters by their original index, optionally
renames their binding, removes only unused parameters, and appends parameters with
explicit valid types. Each appended parameter supplies exactly one primitive literal
argument for every original resolved call. Identify calls by source and original
callee position. Never invent a missing argument, undefined value or any type.
An empty final mapping is valid only when all original parameters can be removed.
Identity mappings are successful no-ops with no writes or applied history.

Preserve retained parameter types, binding identity and observable argument evaluation.
Unchanged argument order may retain effects. Removing an argument requires proof that
omission has no effect or initialization failure; reordering requires proof that the
affected evaluations remain safe. Refuse referenced removals, capture, ambiguous or
invalid mappings, unsupported effects and incomplete per-call value coverage.

The initial slice refuses scripts, JavaScript, overloads, optional/defaulted/rest or
destructured parameters, constructors, methods, escaping function values, spreads,
indirect calls, default/namespace surfaces and export-star or dynamic consumers.
Do not silently apply a discovered subset. Report resolved original calls and their
count alongside any unsupported references before apply.

Preview and apply share exact plans. Recheck required sources, type context,
configuration, project membership, resolution and affected physical paths before the
first write. Force affects only the established dirty-worktree policy. CLI and
library apply by default; MCP previews by default. Existing verification, recovery,
journal and conflict-safe undo policies apply. No dependency, remote service,
workspace expansion, parameter object or arbitrary retained-type migration is added.

**Rationale**

The explicit mapping removes manual synchronization of declaration and direct calls
while making incomplete coverage and evaluation risk observable before mutation.
Source: SRC-048. Revisit only when accepted requirements expand syntax or coverage
with equivalent binding, evaluation and recovery evidence.

## Signature change lifecycle

**Scenario IDs**

SIG-001, SIG-002, SIG-003, SIG-004, SIG-005, SIG-006, SIG-007, SIG-008,
SIG-009, SIG-010, SIG-011, SIG-012, SIG-013, SIG-014, SIG-015, SIG-016

**Decision or rationale**

The mapping and complete resolved-call inventory precede an exact preview or guarded
apply. Invalid, unsupported and stale plans produce no source writes or applied
history. Successful apply may record one reversible operation. Enabled recovery
restores original sources; forced-dirty failure truthfully retains its writes.

## DR-021

**Decision**

Introduce one explicitly named typed parameter from exactly one selected literal or
supported pure constant expression inside a named TypeScript function body. Use
zero-based UTF-16 half-open start/end offsets. Append the parameter after existing
required parameters, replace only the selected expression by its binding, and supply
the original primitive value at every resolved original direct call. Preserve existing
parameter and argument order, lexical identity and observable evaluation.

The first slice covers primitive numeric, string, boolean, null and bigint literals,
no-substitution templates and parentheses. Operators are numeric unary plus/minus,
bigint unary minus, primitive logical not, finite numeric arithmetic, string-to-string
addition, and logical/nullish operators whose operands are both supported constants.
Binary bigint arithmetic, comparisons, bitwise and conditional operators are refused.
Limit selections to 65,536 UTF-16 units, 256 evaluated nodes and 64 evaluator levels.
Evaluate only validated AST constants; never execute supplied source text. Refuse scope-dependent
identifiers, mutable reads, calls, property access, allocation, assignments, throwing
or unrepresentable results, contextual typing conflicts and unsupported syntax.
No default parameter, guessed any type, caller-parameter substitution or automatic
replacement of duplicate expressions is introduced.

Reuse direct-call signature coverage through static named imports and explicit named
re-export aliases, including local/nested functions and recursion. Inherit all unsupported
target/reference and incomplete-coverage refusals. Require an available name with no
capture of existing bindings or references. Mandatory virtual type proof remains active
with force or additional project verification disabled; suppressed diagnostics cannot
authorize the transformation. A refused operation exposes no applicable subset.

CLI and library apply by default; MCP previews by default. Exact previews create no
source writes or applied history. Recheck selected source, callers, type context,
configuration, membership, resolution and physical paths before the first write.
Preserve shared worktree, diagnostics, exception recovery, opt-in journal and guarded
undo policies. Enabled recovery restores every changed file; forced dirty-worktree
failures retain edits and report disabled rollback truthfully. No workspace expansion,
dependency, remote service, telemetry or package release is introduced.

**Source**

SRC-049 — https://github.com/mherod/resect/issues/291

## Parameter introduction lifecycle

**Scenario IDs**

IPAR-001, IPAR-002, IPAR-003, IPAR-004, IPAR-005, IPAR-006, IPAR-007,
IPAR-008, IPAR-009, IPAR-010, IPAR-011, IPAR-012, IPAR-013, IPAR-014, IPAR-015

**Reason or decision**

Exact selection and typed preview precede complete application. Invalid expressions,
unsupported coverage, capture and stale inputs refuse before writes. Opt-in successful
history, guarded undo and the existing clean/forced-dirty recovery policies remain
explicit; DR-021.

## DR-022

**Decision**

Extract exactly one inline TypeScript object, union, intersection or function
type into one caller-named private type alias in the same file and a legal
enclosing lexical or module scope. Accept zero-based UTF-16 half-open start/end
offsets; parentheses around a supported type may remain part of the selection.
Replace only the selected occurrence and preserve its exact type text, comments,
optional/readonly modifiers, signatures and surrounding source.

Use the installed compiler's type extraction action for legal placement and
generic shape, then validate its proposed edits. Compiler availability alone is
not acceptance. Require one alias insertion and an exact selected replacement,
with no runtime statement changes or additional source files. Preserve imported
and generic binding identities and constraints. Parameterize safely captured
type parameters; refuse inaccessible or ambiguous generic/inferred/conditional
bindings rather than guess names or widen a type. An existing type reference is
outside the inline-type selection and refuses without creating another alias.

Require original and transformed type contexts to be valid, including the
existing noCheck and diagnostic-suppression policy. Keep the new alias private,
reject name capture, and validate assignability with positive and negative
fixtures. Do not introduce any, remove constraints or change runtime values.
Unsupported declaration or decorator-metadata contexts refuse explicitly.
No project-wide type deduplication, interface/class extraction, cross-module
movement or automatic replacement of duplicate types is included.

CLI and library apply by default; MCP previews by default. Exact previews create
no source writes or applied history. Recheck selected source, compiler inputs,
configuration, membership, resolution and physical paths before the first write.
Preserve shared worktree, diagnostics, exception recovery, opt-in journal and
guarded undo policies. Enabled recovery restores changed sources; forced dirty
failures retain edits and report disabled rollback truthfully. No dependency,
remote service, telemetry, workspace expansion or package release is introduced.

**Source**

SRC-050 — https://github.com/mherod/resect/issues/293

## Type extraction lifecycle

**Scenario IDs**

ETYP-001, ETYP-002, ETYP-003, ETYP-004, ETYP-005, ETYP-006, ETYP-007,
ETYP-008, ETYP-009, ETYP-010, ETYP-011, ETYP-012, ETYP-013, ETYP-014

**Reason or decision**

Exact inline selection and typed preview precede one alias insertion and one
replacement. Invalid selection, inaccessible types, capture and stale inputs
refuse before writes. Opt-in history, guarded undo and clean/forced-dirty
recovery remain explicit; DR-022.

## DR-023

Decision: support one caller-named, block-local constant extracted from one exact
complete expression. The accepted issue is SRC-051. The bounded first slice
selects the whole expression of a return statement or the whole initializer of a
single identifier-bound const/let declaration, with the containing statement
directly owned by a block. Insert immediately before that statement, keep the
initializer's original text, and replace only the selected range. A supported
nested block or loop body retains its original execution frequency.

Selections inside call arguments, operands, conditional branches, short-circuit
branches or loop headers do not move ahead of their containing evaluation.
Multiple declarations, destructuring, expression-bodied arrows and unsupported
statement owners refuse. Assignments, updates, await, yield, delete and dynamic
scope hazards refuse. Bare anonymous function/class values refuse where a new
binding could change their inferred runtime name. An entire supported expression
retains its internal evaluation order, conditional branches and receiver calls.

Preserve dependency bindings, type inference and contextual typing. Reuse an
explicit local-variable or return type where it provides the original context;
refuse an unrepresentable or unprovable context, including newly widened types.
A successful compiler check or an offered native refactor alone is insufficient
proof. Name conflicts, unknown coverage and incomplete original typing refuse
even with force or additional project verification disabled.

Preview exposes exact UTF-16 edits without writes. CLI and library apply by
default; MCP previews. Existing selected-project scope, freshness, worktree,
verification, recovery, forced-dirty reporting, optional journal and undo policies
remain unchanged. No module promotion, all-occurrence replacement, new export,
package boundary, remote service or cross-process transaction is introduced.

Rationale: retaining the entire statement expression avoids crossing unselected
runtime evaluations. Minimal source edits keep comments and expression syntax;
strict type/binding checks protect cases that compile but change inference.
Reversal trigger: the owner expands supported selection or execution contexts
with equivalent binding, typing, evaluation and recovery evidence.

## Constant extraction lifecycle

| Phase | Scenarios | Boundary |
|---|---|---|
| Entry and successful apply | LCON-001, LCON-002, LCON-003, LCON-004 | One exact expression becomes one local binding. |
| Passive preview and alternatives | LCON-007, LCON-008 | Exact edits are observable without mutation; no persistent preview transaction exists. |
| Invalid or illegal attempt | LCON-005, LCON-006, LCON-010 | Unsafe, invalid, captured or dirty unforced inputs refuse. |
| Failure and interruption | LCON-009, LCON-011, LCON-012 | Stale plans and failures preserve existing recovery policy. |
| Recorded side effect and re-entry | LCON-013 | Opt-in history records successful changed paths. |
| Reversibility and later-edit conflict | LCON-014 | Undo restores matching output or preserves conflicting later edits. |
| Concurrent input change | LCON-009 | The pre-apply proof rejects changed inputs; no cross-process lock is promised. |
| Time-driven transition | N/A — no scheduled transition | Decision: DR-023 |

## DR-024

Decision: delete exactly one explicitly selected private top-level function, type
alias or interface after proving it has no references remaining outside the
removed declaration. The accepted issue is SRC-052. Select the declaration's name
with a zero-based UTF-16 position in an executable TypeScript module from the
selected project. An unused report never authorizes mutation or supplies an
implicit bulk target.

The first slice requires a single unmerged declaration, a body for a function,
and no export or re-export identity. It excludes scripts, ambient declarations,
overloads, merged declarations, namespaces, nested declarations, classes,
variables, decorators, whole files and unsupported evaluation-bearing forms.
A self-reference wholly inside the selected declaration disappears with it;
a reference from another declaration, including mutually dependent unused code,
blocks deletion. Semantic references include type positions and documentation.
Dynamic scope or otherwise unprovable binding behavior refuses.

Protect package public entrypoints, binary entrypoints, framework convention
entrypoints and explicitly configured entrypoint patterns. Reuse established
entrypoint interpretation; an unresolved or uninspectable relevant package
entrypoint remains unknown and blocks deletion. Complete selected-project
membership, source inspection, local module edges and required typing are
mandatory. Neither force nor disabling additional project verification bypasses
these proofs. External public consumption is excluded by refusing public targets.

Remove only the exact declaration and documentation unambiguously attached to
it. Preserve unrelated leading/trailing comments and all other source bytes.
Keep imports and neighboring unused declarations, even if they become unused.
Preview includes the explicit target, covered scope, reference/protection
evidence and the same exact edits application uses.

CLI and library apply by default; MCP previews. Existing pre-apply freshness,
physical path, dirty-worktree, verification, recovery, forced-dirty reporting,
optional journal and undo policies remain unchanged. No bulk cleanup, de-export
step, dependency removal, file deletion, remote service or cross-process lock is
introduced. A later conflicting source edit prevents undo.

Rationale: explicit selection establishes authorization; complete remaining
reference and entrypoint proof establishes eligibility. Minimal removal preserves
source ownership and avoids evaluation changes from deleting initializers.
Reversal trigger: the owner expands supported declaration forms or coverage with
equivalent semantic, entrypoint and recovery evidence.

## Declaration deletion lifecycle

| Phase | Scenarios | Boundary |
|---|---|---|
| Entry and successful apply | DDEL-001, DDEL-002, DDEL-006 | One explicit declaration is removed without collateral cleanup. |
| Passive preview and alternatives | DDEL-007, DDEL-008 | Exact edits and eligibility evidence are observable without mutation. |
| Invalid or illegal attempt | DDEL-003, DDEL-004, DDEL-005, DDEL-009, DDEL-011 | Referenced, protected, unsupported, incomplete or dirty unforced targets refuse. |
| Failure and interruption | DDEL-010, DDEL-012, DDEL-013 | Stale plans and failures retain established recovery boundaries. |
| Recorded side effect and re-entry | DDEL-014 | Opt-in history records successful source changes. |
| Reversibility and later-edit conflict | DDEL-015, DDEL-016 | Undo restores exact content or preserves conflicting later edits. |
| Concurrent input change | DDEL-010 | Pre-apply proof rejects changed inputs; no cross-process lock is promised. |
| Time-driven transition | N/A — no scheduled transition | Decision: DR-024 |

## DR-025

Source: SRC-053. The current single-file move contract does not support directory inputs.

Expose `move-directory <source> <target>` as the explicit recursive operation.
Keep existing single-file and batch move contracts unchanged. CLI/library apply
by default; MCP previews. Support project, dry-run, force, journal, verification,
import style and extension policy. Refuse workspace expansion and transforms in
this first slice rather than silently interpreting an existing file interface.

Inventory every entry under one nonempty source directory in stable relative
path order. Require regular source files admitted by one selected tsconfig and
one package. Preserve nested directories, including empty child directories.
Refuse symlinks, special files, assets/configuration files, nested package/config
boundaries, unsupported extensions, missing/empty roots, target collisions,
self/descendant/outside-root destinations and incomplete module coverage. A
case-only change of the selected directory basename in the same parent is
allowed when it aliases the source entry; two distinct existing entries still
conflict. Protect declared package/bin entrypoints and uninspectable relevant
entrypoint traces because this slice does not rewrite package manifests.

Reuse MoveSession's sequential overlay and shared graph updater to plan all
files against final locations. Consolidate its final virtual contents into one
path map and exact per-file edits. Reuse the complete module inventory/config/
resolution/physical-path freshness proof; recheck tree membership and destination
state before the first write. Keep compiler/AST state in the disposable planner
on large projects and return plain compact data.

Apply the validated tree as one directory relocation followed by exact planned
content writes, under one shared mutation pipeline guard and one before/after
verification transaction. Reuse safe case renaming, checkpoint and journal owners.
On a recoverable failure restore the original tree spelling, contents, outside
importers and created parent directories; retain the original failure and any
recovery failure. With forced dirty worktrees, preserve the existing disabled
rollback policy and report actual retained paths rather than atomic success.

One optional journal entry records every affected file plus backward-compatible
directory relocation metadata. Undo restores the whole tree and outside imports
as one operation, preserves existing later-edit/worktree guards, and rejects
unrecorded target-tree additions even with force rather than relocate user files.
Undo verification failure must restore the pre-undo tree and leave history active.
Do not weaken existing single-file history or undo behavior.

No cross-package/workspace directory move, target merge, arbitrary asset/config
move, dependency change, remote service, publication or cross-process lock.
Rationale: reuse one established planning engine and one transaction; complete
tree and path proof bounds what the explicit directory authorization can touch.
Expand only with equivalent path, reference, history and recovery evidence.


## Directory relocation lifecycle

| Phase | Scenarios | Boundary |
|---|---|---|
| Entry and successful apply | DIRM-001, DIRM-007, DIRM-008, DIRM-009 | One complete source tree reaches validated final paths. |
| Passive preview and alternatives | DIRM-002, DIRM-018 | Exact path maps and edits are observable without writes. |
| Invalid or illegal attempt | DIRM-003, DIRM-004, DIRM-005, DIRM-006, DIRM-011, DIRM-019 | Unsafe paths, unsupported contents, ownership and coverage refuse. |
| Failure and interruption | DIRM-010, DIRM-012, DIRM-013 | Stale input and failures preserve the established recovery policy. |
| Recorded side effect and re-entry | DIRM-014, DIRM-015 | One successful operation is journaled; previews/refusals/full rollback are not. |
| Reversibility and later-edit conflict | DIRM-016, DIRM-017, DIRM-020 | Undo restores the complete tree or preserves conflicting changes. |
| Concurrent input change | DIRM-010 | Recheck the complete inventory before the first write; no cross-process lock. |
| Time-driven transition | N/A — no scheduled transition | Decision: DR-025 |

## DR-026

Source: SRC-054. Extend the established position-based rename contract to encapsulated class members.

Extend existing `rename <file> <oldName> <newName> --position <offset>` rather than
add another command, option, public/protected property mode or structural rename.
CLI/library apply by default; MCP previews. Keep legacy exported, lexical and
propagation modes compatible. Position can select a supported private declaration
or an access that resolves to it in the selected source. Hash-private names retain
their leading `#`; TypeScript `private` names remain ordinary identifier names.
The old name must match exactly and changing privacy syntax is not a rename.

Support exactly one concrete class field or implemented method, instance or static,
declared in the selected project source, including class expressions, nested classes
and closures. Resolve compiler symbol identity; change every supported direct access
to that symbol and preserve different classes, object keys, lexical bindings,
comments and strings. Reject field/method/accessor collisions and capture by a nested
private name. Do not infer symbol identity from matching text.

Refuse public/protected members, parameter properties, accessors, ambient/abstract
members, overloads/merging, decorators and inherited/override target shapes in this
slice. Refuse computed or string-key access that may address a TypeScript private
member, relevant reflection, unresolved/dynamic ambiguity and incomplete source or
compiler context; unknown receiver types cannot establish disjointness. A hash-private
member remains distinct from string properties because those cannot address it.
Force and disabling optional project verification never bypass mandatory proof.

Reuse the position target/result contract and TypeScript rename locations. The private
planner uses a disposable language-service snapshot over the selected project's roots
to prove complete compiler references; its host/read/probe ownership belongs beside
the existing snapshot language-service factory. Dispose all compiler objects before
returning plain edits/input proofs. Large requests remain in the existing mutation
worker. Keep ordinary lexical mode's selected-file-only cost unchanged.

Reuse complete module inventory, configuration/physical/compiler input freshness and
the shared mutation executor. Validate post-rename identities and diagnostics before
any real write. Track additions/removals and stale source/configuration/consumer state;
return one full refusal instead of accepting a partial compiler rename.

Use existing exact dry-run edits, one worktree/verification transaction, optional journal
and undo, exception/verification recovery and forced-dirty policy. Successful no-ops
create no history. Refusal, preview and full rollback create no applied history. Undo
retains later-edit guards and unrelated bytes. CLI/MCP/library share options/outcomes.

No public structural property renaming, cross-workspace mode, override hierarchy
migration, reflective-string rewriting, React naming conventions, dependencies,
service, account, publication or new cross-process lock.


## Private member rename lifecycle

| Phase | Scenarios | Boundary |
|---|---|---|
| Entry and successful apply | PMEM-001–004 | One selected member and all supported symbol references change together. |
| Passive preview and alternatives | PMEM-009, PMEM-018 | Exact edits are observable without mutation; legacy modes remain available. |
| Invalid or illegal attempt | PMEM-005–008, PMEM-011 | Invalid names, unsupported members, incomplete coverage and unsafe worktrees refuse. |
| Failure and interruption | PMEM-010, PMEM-012, PMEM-013 | Freshness and recovery preserve established user-work boundaries. |
| Recorded side effect and re-entry | PMEM-014, PMEM-015 | One successful changed operation is journaled when opted in. |
| Reversibility and later-edit conflict | PMEM-016, PMEM-017 | Existing undo restores recorded edits or preserves conflicting changes. |
| Concurrent input change | PMEM-010 | Recheck source/configuration/compiler inputs before writes; no lock is promised. |
| Time-driven transition | N/A — no scheduled transition | Decision: DR-026 |

## DR-027

Source: SRC-055. Add bounded single-read local constant inlining.

Expose a distinct `inline-constant <file> --position <offset>` operation, leaving
all barrel-inline positional arguments and effects unchanged. Resolve either a
local const declaration identifier or its sole runtime read to one compiler symbol.
Require a single identifier declaration with an initializer inside a function-owned
block in an executable TypeScript module. Refuse exported or module-level values,
destructuring, multiple declarators, writes, extra runtime or type/documentation
references, and unsupported or suppressed compiler contexts.

The first slice supports closed primitive literals and bounded primitive arithmetic,
string addition and unary expressions, without dependency reads, calls, allocation,
property access, object coercion, await/yield or effects. The consuming statement must
immediately follow the declaration in the same block and be a whole return expression
or single const/let initializer. A selected read may occur inside pure arithmetic;
all sibling expressions must also be closed primitives. Refuse short-circuit,
conditional, loop, closure and intervening-statement timing boundaries. Retain the
source text; never execute it or replace it with an evaluated result.

Use parentheses to preserve syntax and precedence. Remove only the selected
declaration statement while retaining its surrounding and internal comments once.
Rebind the proposed source and require equivalent consumer, binding and function
type state. Refuse inference or diagnostics changes rather than add annotations or
an any fallback. Preserve unrelated same-spelled bindings and all unrelated bytes.

Reuse selected-project inventory, compiler/configuration/physical input freshness,
the shared mutation executor, one worktree guard, one closing verification, exact
preview edits and existing exception recovery. Force and optional verification flags
do not disable mandatory semantic proof. Preserve the established forced-dirty
disabled-rollback behavior. Journal a successful changed application only when
requested, and preserve guarded undo and later-edit conflict rules.

CLI/library apply by default; MCP previews. All surfaces share selection, options,
structured outcomes and exact edits. No function inlining, multi-use substitution,
exported constants, destructuring, barrel deletion, new dependency, service, account,
publication or cross-process lock is included.


## Local constant inlining lifecycle

| Phase | Scenarios | Boundary |
|---|---|---|
| Entry and successful apply | LINL-001–005 | One selected declaration and its resolved read change together. |
| Passive preview and alternatives | LINL-010, LINL-019 | Exact edits are observable without mutation; barrel inlining stays compatible. |
| Invalid or illegal attempt | LINL-006–009, LINL-012 | Unsupported values, evaluation boundaries, incomplete typing and unsafe worktrees refuse. |
| Failure and interruption | LINL-011, LINL-013, LINL-014 | Freshness and recovery preserve established user-work boundaries. |
| Recorded side effect and re-entry | LINL-015, LINL-016 | One successful changed operation is journaled when opted in. |
| Reversibility and later-edit conflict | LINL-017, LINL-018 | Guarded undo restores original contents or preserves later changes. |
| Concurrent input change | LINL-011 | Recheck source/configuration/compiler inputs before writes; no lock is promised. |
| Time-driven transition | N/A — no scheduled transition | Decision: DR-027 |

## DR-028

Source: SRC-056. Add selected public instance class contract extraction.

Expose `extract-interface <file> <name> --position <offset> --members <json-array>`.
The position selects the name of one top-level named, non-generic class in an
executable TypeScript module. The explicit non-empty, duplicate-free member-name
list selects only existing public instance property declarations and implemented
methods on that class. Selection order does not reorder the original class;
the interface follows the selected members' source order.

Create a named interface immediately before the class and append its name to an
existing implements clause, or insert a new implements clause. Preserve the class
implementation, member comments, bodies, initializers and existing implements
entries byte for byte. Keep optional and readonly property modifiers, optional
methods, parameter names, optional/rest parameters, and nameable property/return
types. Existing explicit type text and imports stay intact. Inferred types must
be representable without an any fallback and must rebind to the same contract.
The generated interface is exported when the selected class is exported and
otherwise remains local. Consumers are not rewritten.

Refuse invalid positions/names/member lists, unknown or duplicate members,
collisions, merged or ambient/abstract declarations, generic classes/methods,
extends clauses, decorators, private/protected/static members, accessors,
constructors/parameter properties, overload sets, computed names, unsupported
this-dependent signatures and unnameable inferred types. Unsupported or incomplete
semantic proof refuses before writing. Nonselected members remain untouched and
need not themselves be public, provided they do not invalidate the class proof.

Use matching CLI, MCP and library inputs and structured outcomes. CLI/library
apply by default; MCP previews by default. Exact preview, physical/compiler input
freshness, complete project inventory, worktree policy, verification, recovery,
opt-in journal and guarded undo retain their established meanings. No force flag
bypasses semantic proof or stale-input refusal. This introduces no dependency,
external service, publication, telemetry or cross-process locking.


## Class interface extraction lifecycle

| Phase | Scenarios | Boundary |
|---|---|---|
| Entry and successful apply | CINT-001–005, CINT-010 | One selected class gains a same-file named contract without implementation changes. |
| Passive preview and alternatives | CINT-011, CINT-020 | Exact edits are observable without mutation; surfaces retain their default modes. |
| Invalid or illegal attempt | CINT-006–009, CINT-013 | Invalid selection, unsupported semantics, incomplete types and unsafe worktrees refuse. |
| Failure and interruption | CINT-012, CINT-014, CINT-015 | Freshness and recovery preserve established user-work boundaries. |
| Recorded side effect and re-entry | CINT-016, CINT-017 | One successful changed operation is journaled when opted in. |
| Reversibility and later-edit conflict | CINT-018, CINT-019 | Guarded undo restores original contents or preserves later changes. |
| Concurrent input change | CINT-012 | Recheck source/configuration/compiler inputs before writes; no lock is promised. |
| Time-driven transition | N/A — no scheduled transition | Decision: DR-028 |

## Movement lifecycle

**Scenario IDs**

MDEC-006, MDEC-007, MDEC-008, MDEC-009, MDEC-010, MDEC-013, MDEC-014, MDEC-015, MDEC-016,
JOUR-001, UNDO-004, ROLL-001, ROLL-002, ROLL-003, ROLL-004

**Decision or rationale**

Selection and exact previews precede the single movement transaction. Invalid scope,
unsafe semantics, incomplete coverage and stale inputs refuse before writes. Opt-in
history, guarded undo and enabled failure recovery preserve modified and created paths.

## Passive observation

**Scenario IDs or N/A**

JOUR-001, UNDO-003, CFG-005, TRNS-003, BATCH-001, BATCH-006, NAM-001, NAM-003, NAM-004, AUDIT-001,
AUDIT-002, AUDIT-003, AUDIT-004, ANLY-001, ANLY-002, ANLY-003, ANLY-004, ANLY-005, ANLY-006,
ANLY-007, ANLY-008, ANLY-009, ANLY-010, ANLY-011, ANLY-012, BARL-001, BARL-002, CLI-003, CLI-004,
CLI-005, CLI-006, CLI-007, REN-013, REN-014, EXPC-008, EXPC-009

**Decision or rationale**

Operators and API consumers receive journal identifiers, resolved values, warnings, previews,
analysis output, or intentionally scoped interactive progress.

## Successful exit

**Decision or rationale**

Successful mutations and reversals report the applied operation while excluded naming moves remain
untouched.

## Side effects

**Decision or rationale**

Journal state, Git index entries, and importer updates remain consistent with file mutations and
reversals, while no-op and framework-reserved filenames remain unchanged.

## concern-3

Privacy, consent, and trust boundaries

**Scenario IDs**

WSH-015, WSH-016, WSH-017, WSH-018, WSH-024,
UNDO-004, MOVE-002, MOVE-005, TIDY-001, TRNS-003, BATCH-004, BATCH-008, JOUR-006, REN-011, REN-012,
EXPC-006, EXPC-007, MDEC-006, MDEC-007, MDEC-008, MDEC-009, MDEC-010

**Reason or decision**

Host filesystem failures, dirty-worktree boundaries, path-scoped index mutations, unsafe reversals,
and executable-config trust must be visible; DR-003, DR-006, DR-007.
Opted-in export propagation stays within one selected project and refuses incomplete or unsafe
coverage without a force override; DR-016.
Export conversion preserves that selected-project and refusal boundary; DR-017.
Declaration movement also preserves nearest-package, path and initialization boundaries; DR-018.

## Search and discovery

**Scenario IDs**

WSH-002, WSH-003, WSH-004, WSH-005, WSH-006, WSH-007, WSH-012, WSH-013, WSH-014,
CFG-001, CFG-005, NAM-004, AUDIT-001, ANLY-001, ANLY-003, ANLY-004, ANLY-005, ANLY-006, ANLY-007,
ANLY-008, ANLY-009, ANLY-010, ANLY-011, ANLY-012, BARL-001, FIND-001, EXPT-001, EXPT-002, EXPT-003,
EXPC-001, EXPC-002, MDEC-001, MDEC-002, MDEC-006, MDEC-010

**Reason or decision**

Project configuration and configured source, output, framework-convention, package-entrypoint,
stylesheet-asset, and module-reachability boundaries are discovered and applied.

## Empty and first-run states

**Scenario IDs**

WSH-006, WSH-008, WSH-010,
UNDO-005, CFG-006, BATCH-005, BATCH-007, REN-015, EXPC-001, MDEC-001

**Reason or decision**

Missing undo history and config are handled explicitly, and empty batches are rejected.
An unchanged propagated export name succeeds without edits or applied history.
A supported export conversion still changes its root when no consumers exist; DR-017.
A supported private declaration can move without consumers to a newly created destination; DR-018.
Statement extraction rejects an empty range and supports a range with no escaping value;
EFUN-001, EFUN-005.
Signature changes permit a safe empty final parameter list and identity mappings;
SIG-003, SIG-006 and DR-020.
Parameter introduction rejects empty ranges and can update a supported function with no calls;
IPAR-003, IPAR-006 and DR-021.
Type extraction refuses empty/partial ranges and existing references without creating another alias;
ETYP-005 and DR-022.
Constant extraction refuses empty/partial ranges, unsupported statement owners and unavailable names;
LCON-005, LCON-006 and DR-023.
Declaration deletion refuses absent/ambiguous positions and unsupported targets; DDEL-005 and DR-024.
Class interface extraction refuses invalid selection, unsupported member/class contexts and incomplete type proof; CINT-006–009 and DR-028.
Local constant inlining refuses missing or ambiguous selections, unsafe values, changed evaluation and incomplete typing; LINL-006–009 and DR-027.
Private member rename refuses absent/mismatched selections, unsupported declarations and incomplete references; PMEM-005–008 and DR-026.
Directory relocation refuses unsafe paths, unsupported tree contents and incomplete coverage; DIRM-003–006, DIRM-019 and DR-025.

## concern-10

Errors, degraded states, retry, and recovery

**Scenario IDs**

WSH-009, WSH-010, WSH-011, WSH-016, WSH-017, WSH-020, WSH-021, WSH-022, WSH-023, WSH-024,
UNDO-004, UNDO-005, MOVE-002, TIDY-001, TIDY-002, ROLL-001, BATCH-004, CLI-001, CLI-002,
INLN-003, ROLL-002, ROLL-003, ROLL-004, REN-011, REN-012, REN-016,
EXPC-006, EXPC-007, EXPC-010, MDEC-006, MDEC-007, MDEC-008, MDEC-009, MDEC-010,
MDEC-013, MDEC-016

**Reason or decision**

Mutating and reversal failures report truthfully, while the CLI distinguishes an expected closed
stdout pipe from unexpected stream failures.
Inline conflicts are refused before mutation. Recovery-enabled apply and closing-verifier
exceptions preserve the original failure and actual restoration outcome after pending writes settle.
Propagated rename refuses unknown coverage, semantic conflicts and changed inputs before writing.
Export conversion has the same whole-operation refusal boundary; DR-017.
Declaration movement also refuses unproven initialization and restores created-file absence when recovery is enabled; DR-018.
Statement extraction refuses unsafe selection or data flow and preserves the established
enabled-recovery and forced-dirty outcomes; EFUN-005, EFUN-006, EFUN-011, EFUN-012.
Signature changes preserve complete-coverage, evaluation and recovery boundaries;
SIG-006, SIG-007, SIG-008, SIG-013, SIG-014.
Parameter introduction preserves the same refusal and recovery boundaries;
IPAR-005, IPAR-006, IPAR-007, IPAR-012, IPAR-013.
Type extraction preserves complete refusal and enabled/forced-dirty recovery boundaries;
ETYP-005, ETYP-006, ETYP-011, ETYP-012.
Constant extraction preserves complete refusal and enabled/forced-dirty recovery boundaries;
LCON-005, LCON-006, LCON-011, LCON-012.
Declaration deletion retains eligibility, proof and recovery refusals; DDEL-003, DDEL-004, DDEL-005,
DDEL-009, DDEL-012, DDEL-013.

## concern-11

Persistence, interruption, and re-entry

**Reason or decision**

Journal entries and path-scoped Git index updates persist after successful commands and support
later review or guarded reversal.

## concern-14

Performance, freshness, and stale-data behavior

**Scenario IDs**

WSH-007, WSH-018, WSH-019,
CFG-001, BATCH-002, BATCH-003, NAM-004, AUDIT-001, AUDIT-002, AUDIT-003, ANLY-001, ANLY-003,
ANLY-004, ANLY-005, ANLY-006, ANLY-007, ANLY-010, ANLY-012, BARL-001, BARL-002, CLI-003, REN-016,
EXPC-010, MDEC-013,
EFUN-009

**Reason or decision**

Config and graph state are refreshed at their documented boundaries, read-only analysis
distinguishes authored structure from externally consumed entrypoints, generated artifacts, and
bundler-owned assets, reachability terminates on unreachable cycles, incomplete package-entrypoint
traces remain non-destructive, and interactive progress is throttled to avoid materially slowing
scans.
Every source input required by a propagation plan must still match before its first write.
Export conversion also rejects changed project membership, compiler settings and module resolution;
EXPC-010.
Declaration movement also rechecks destination absence, ancestry and package scope; MDEC-013.
Signature changes recheck source, type, configuration, membership, resolution and
affected physical paths before their first write; SIG-011.
Parameter introduction rechecks the selected expression and the same complete input proof; IPAR-010.
Type extraction rechecks source, compiler inputs, membership, resolution and physical paths; ETYP-009.
Constant extraction rechecks the same complete source and compiler-input proof; LCON-009.
Declaration deletion rechecks complete source, compiler and entrypoint context before removal; DDEL-010.
