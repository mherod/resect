# Requirements Coverage Report

> Requirements: REQUIREMENTS.md
> Requirements SHA-256: e4bf25f663eb97863dd377a38de604f26753d71c6b1db12531f9102fe57013a8
> Source commit: d6c041cc3d6f6a16e6054184712a8fdba3289d00
> Audited: 2026-12-03T13:16:00Z
> Validator: generate-requirements validate-bdd.js v2.0.0

Focus: REN-007 through REN-016, ten scenarios and 41 clauses. This report audits
committed implementation. It does not edit REQUIREMENTS.md, its paired status artifact,
or the historical migration artifacts. The paired status still describes implementation
at a0b350c and leaves whole-document implementation validation NOT RUN. This focused
report is a reconciliation handoff, not a new whole-document implementation receipt.

Validator SHA-256: 8d3ebb400c5f64f5c6a0b3a03ccbac715b25591af82f8d7f7dc2eee548844128.
Document-contract SHA-256: 265e8c43e275391358d7211958bde55f731ec3679c96a476535068268e797c63.
Baseline status SHA-256: d9155f69e33d023e511b7e542c5225f7525ce1c0934a871810edd255b5ba092c.

## Validation Results

| Layer | Result | Receipt | Notes |
|---|---|---|---|
| Structure | PASS | STRUCT-20261203-286-FOCUS | Installed canonical assertion reports CANONICAL; paired strict validator reports 119 valid records, zero errors and the unchanged four-ID critical path. Parsed inventory contains 449 clauses; this focus contains 41. |
| Document quality | PASS | QUALITY-20261203-286-FOCUS | Independent manual review of the ten scenarios: one observable action each, bounded actor/source, distinct compatibility, propagation, alias, refusal, preview, no-op and stale-input outcomes. No atomicity waiver required. |
| Implementation | PASS | IMPL-20261203-286-FOCUS | Every focused clause has reachable production and behavioral evidence at d6c041c. Ten VERIFIED, zero regressions. Other scenarios are outside this implementation audit. |

## Four-Axis Summary

| Axis | Value | Count |
|---|---|---:|
| Delivery | V1 | 10 |
| Delivery | V2 / LATER / UNSLICED | 0 |
| Decision | DECIDED | 10 |
| Decision | OPEN | 0 |
| Priority | P1 | 10 |
| Priority | P0 / P2 / P3 | 0 |
| Fidelity | VERIFIED | 10 |
| Fidelity | DRIFTED / MISSING / UNTESTABLE | 0 |

Delivery, Decision, Priority and ordered Sources are unchanged. REN-007 uses SRC-043
then SRC-044; REN-008 through REN-016 use SRC-044. The freshly read issue #286 and
DR-016 agree on the selected-project boundary, alias stopping, whole-operation refusal
and preview/no-op/freshness behavior. The issue had zero comments when audited.
Implementation evidence does not create product authority.

## V1 Launch Readiness

The exact whole-document critical set remains BATCH-004, MOVE-002, TIDY-001 and
TIDY-002. None is in this focused audit, and none is reclassified here. The structural
count of V1 OPEN P0 decision blockers is zero. No focused implementation or decision
blocker exists. This finding is not a whole-product launch assessment.

## Structure Findings

None. Canonical sections, stable IDs, exact metadata ordering, source and actor
references, line lengths and computed critical membership pass the installed tools.
The first scenario begins on line 174; no historical migration artifact changes.

## Document-Quality Findings

None in this focus. REN-008's type/value and untouched-text clauses are invariants of
one propagation action. REN-009 and REN-010 distinguish consumer aliases from the root's
private binding. REN-011 and REN-012 separate coverage from semantic safety. REN-013
and REN-014 distinguish explicit preview from the MCP default. REN-015 and REN-016
separately define unchanged-name and stale-input outcomes. SRC-044 and DR-016 bound
the supported forms; force is not an exception to semantic or coverage refusal.

### Readability Warnings

| Warning | Measured value | Reviewer disposition |
|---|---:|---|
| Priority skew in V1 | P1 = 72/116, 62.1% | Accepted: priorities are independently source-backed; inventing lower priorities would distort the roadmap. This focus is ten V1 P1 scenarios, outside the four critical P0 scenarios. |
| Priority skew in LATER | P2 = 3/3, 100% | Accepted: three independently sourced deferred scenarios share the same urgency. No artificial reprioritization is warranted. |

## Focused Implementation Evidence

Every production and test locator below refers to d6c041c. Paths beginning with
`rename-` are in `src/commands/` unless otherwise qualified. Test names identify
behavioral assertions; BDD markers alone are not treated as evidence. Each row covers
Given, When, Then and every And clause separately. REN-008 has two And clauses; all
other rows have one, giving 41 clauses in total.

| Scenario | Given evidence | When evidence | Then evidence | And evidence | Additional And evidence | Fidelity |
|---|---|---|---|---|---|---|
| REN-007 | `rename.ts#prepareRenamePlan` returns no opt-in plan when position and propagation are absent; the public nine-argument `renameSymbol` remains available. | CLI registry, `src/mcp-tools/mutating.ts#renameTool` and public library reach `executeRename`; existing surface parity and legacy rename tests exercise those routes. | `executeRename` dispatches the unchanged default path to `renameSymbol`; `rename-propagation.test.ts` tests omitted propagation and `--propagate=false`. Complete legacy reports also match the pre-change baseline across three rounds. | Those two tests require exact `import { bar as foo }` output and unchanged local `foo()` references; `updateImportReferences` also retains explicit local aliases. | N/A | VERIFIED |
| REN-008 | `src/core/rename-propagation-inventory.ts#buildPropagationInventory` inventories the configured files and resolved edges; `planPropagationRequests` validates the selected local declaration. Inventory and plan fixtures assert the complete supported closure. | `executeRename` selects propagation and passes its complete plan through `runMutation`; CLI multi-hop and shared-execution tests apply the real plan. | `rename-propagation.test.ts` test `CLI propagates through named and local re-exports while preserving aliases and keys` compares exact source, barrel, local export list and consumer bytes. Worker/direct parity and cycle fixtures cover the same graph identity. | `rename-propagation-syntax.test.ts` exact-output fixtures cover mixed type-only/value specifiers, class value/type references and direct type re-exports without changing their modifiers. | The syntax and plan fixtures compare complete bytes for shadows, distinct bindings, shorthand keys, members, comments and strings. `real verification and execution preserve the consumer's observable value` also typechecks and executes the result, retaining `{ foo: 1 }`. | VERIFIED |
| REN-009 | Inventory records `explicitAlias` from specifier syntax, including equal-spelling aliases; plan and syntax fixtures include imports and re-exports with both forms. | `src/core/rename-propagation-plan.ts#propagateBinding` changes the imported-name token for explicit aliases and stops public-name traversal there. | Exact plan output includes `bar as publicFoo` and `bar as foo`; syntax tests preserve an explicitly aliased import's local `foo`. | The full-source assertions retain local references and alias-consumer files. `a namespace beyond a deliberate public alias is unaffected` checks that the preserved boundary does not spuriously expand. | N/A | VERIFIED |
| REN-010 | `selectRoot` resolves a unique local export and identifies its explicit public alias. Plan and syntax fixtures select both distinct and equal-spelling aliases. | `selectRoot` adds a public-name edit instead of a private binding rename, then traverses the selected public surface. | `public root alias preserves its private declaration and other public names` and the syntax matrix assert the changed export token and supported consumer name. | Exact source assertions retain the private declaration, its local references and other public aliases. | N/A | VERIFIED |
| REN-011 | Inventory rejects malformed, unreadable, skipped, unresolved and computed coverage; planning rejects unsupported roots, affected namespace/star/dynamic/require/type-query forms and local edges outside the selected project. | The command refusal matrix invokes `executeRename` with `force: true`; execution tests also reject position/workspace combinations. | Refusals return a concrete file, code and message with empty edits; the forced matrix asserts nonempty file/reason and zero writes. | Complete fixture bytes remain unchanged. Refused plans set `hasChanges=false`, disabling journal preparation; `runMutation` completes history only for successful applies. The recovery refusal test independently asserts empty history. | N/A | VERIFIED |
| REN-012 | `src/core/lexical-rename.ts` validates identifiers, virtual syntax, binding identity/capture/merges and overlapping spans; graph planning checks public collisions. Module-binding, lexical and command matrices cover these cases. | Force-negative tests and cross-surface refusal previews call the same planner; force never bypasses its result. | `refusedPropagationPlan` discards every partial write and edit. `a late consumer capture refuses all earlier planned writes` proves a late failure cannot expose an earlier partial plan. | Forced refusal fixtures assert zero writes and byte equality; `semantic refusal and unchanged name create no journal or verification work` asserts no verification, no enabled journal preparation and empty history. | N/A | VERIFIED |
| REN-013 | `planRenamePropagation` composes complete graph requests and validated per-file compact edits before returning a plan. | `CLI, MCP and public library previews contain the same exact edits` invokes all three preview surfaces; disposable-worker tests exercise isolated planning too. | Serialized edit arrays, renamed-symbol data and updated references match. `shared execution applies the complete preview` requires apply edits equal preview edits and exact resulting source. Large installed/compiled previews independently match all 261 expected edits. | Multi-hop and shared-execution tests retain all original bytes after preview; the journal recovery preview asserts empty history. Installed/compiled smoke receipts verify every fixture source hash remains unchanged. | N/A | VERIFIED |
| REN-014 | `src/mcp-schema-parity.test.ts` test `registered propagation is boolean and defaults to no-write preview` invokes the actual registered handler without execution mode. | `src/mcp-tools/register-mutation.ts` forwards propagation and defaults `dryRun` to true before calling `renameTool`. | The registered test requires successful dry-run mode and the expected two edits; cross-surface parity and actual initialized installed/compiled MCP requests confirm exact preview data. | The registered test compares both source files and requires no history file. Installed/compiled MCP smoke checks retain all fixture bytes. | N/A | VERIFIED |
| REN-015 | `planModuleBindingRename` validates the supported target before producing no changes for an equal name; core test `supported unchanged module name has no edits` covers this state. | The recovery test calls `executeRename` with unchanged `foo`, verification and journaling requested. | The outcome succeeds with an empty edit array. | That test asserts zero verification calls, zero enabled journal preparation, empty history and byte-identical fixture files. | N/A | VERIFIED |
| REN-016 | Every inventoried source, including non-writing coverage inputs, is bound to its full hash. Execution tests modify or delete such a source after planning. | `applyRenamePlan` calls `validatePropagationInputs` before entering its write loop. It also reloads project membership/options and rechecks module resolution. | Changed and disappeared-input tests require `StaleSource` with the exact file and no target write. Further tests cover added members, stale caller project data and changed package/self-reference resolution. | Tests retain all original target bytes and later user edits, or preserve the intended deletion. A failed apply cannot complete history because `executeRename` supplies `result.success` to `runMutation`'s completion gate. | N/A | VERIFIED |

## Validation and Runtime Evidence

The normal signed commit hook passed 2,075 tests, zero failures and 10,137 assertions
across 150 files, with normal 20-second test limits. Typecheck, Biome, ESLint, the
strict duplicate scan, both standalone builds, fresh library/declaration build and
the 1.45 MB package-size check passed. The exact committed SHA also passed the complete
GitHub Actions run [47111539177](https://github.com/mherod/resect/actions/runs/47111539177).
Every job and step completed successfully; GitHub verifies the commit signature.

Installed and compiled CLI/MCP checks include real initialize handshakes and a
2,304-source fixture with 261 exact planned edits. The built library runs the same
large-project worker preview outside the checkout. Fifteen fresh CLI propagation
cases cover three repetitions each of preview, conflict, coverage refusal, apply and
verified apply. One initialized MCP server performs 30 mixed analysis/refactoring
requests, including actual and verified writes. Exact report/byte comparisons pass.
The worst native parent-plus-overlapping-worker peak is 1,283,997,696 bytes, below the
unchanged 2,000,000,000-byte limit. Legacy CLI reports match the baseline in all three
rounds. Host load was uncontrolled, so elapsed-time differences are not causal claims.

The pinned external project has no installed dependencies and reports seven missing
type packages; its verification is explicitly incomplete. This report does not claim
that the external project fully typechecks. Self-contained fixtures perform real
successful before/after compilation and runtime execution.

Additional recovery tests cover complete journal scope and undo, later-edit conflicts,
clean-Git/non-Git write exceptions, verification failures and exceptions, and the
existing forced-dirty preservation policy. They support lifecycle applicability;
this focus does not reclassify every journal or rollback requirement.

## Non-VERIFIED Findings by Feature

None within the ten-ID focus. Two pre-existing re-export provenance gaps and all
other scenarios remain outside this implementation audit.

## Regressions

Zero. REN-007 remains VERIFIED. REN-008 through REN-016 move from historically MISSING
at a0b350c to VERIFIED in this report. No product clause is retired, weakened or
silently rewritten. Live Fidelity annotations remain untouched pending reconciliation.

## Soft-Only Enforcement

None. Semantic refusal, complete coverage, freshness and write gating are enforced in
reachable planners and shared execution, with direct library/MCP tests as well as CLI
rendering. A UI or schema check is not the sole enforcement boundary.

## Future Delivery View

No V2, LATER or UNSLICED scenario is included. Whole-document future Fidelity is not
recomputed, and deferred syntax remains outside the accepted propagation boundary.

## Coverage Registers

| Register | Focused result |
|---|---|
| Actor/source | Refactor Consumer and API Consumer; ordered SRC-043/SRC-044 references retained, with DR-016 defining propagation boundaries. |
| Lifecycle | Select, preview, apply, refuse, no-op, stale re-entry, journal/undo and recovery have reachable owners and behavioral evidence. |
| Cross-cutting | Selected-project and host-permission boundaries, exact source edits, type/value identity, worktree policy, history, recovery and bounded resource disposal apply. No account, tenant or UI state is introduced. |
| Atomicity | Ten single-action scenarios, 41 clauses; no waiver required. |
| Fidelity notes | Nine MISSING notes are stale after delivery; reconcile each only with its corresponding metadata refresh. |

Final invariance check: the recomputed source commit, requirements/status hashes,
119/449 inventory, ten-ID/41-clause focus, critical set and all fourteen archived
artifact hashes exactly match the pre-audit JSON baseline. The audited checkout's
index and worktree remain clean. Only this report and transient receipts were written
outside the repository.

## Handoff Queue

### To generate-requirements

- Trigger: committed d6c041c satisfies REN-008 through REN-016; their historical
  MISSING annotations are stale. REN-007 remains verified.
- Owner: @mherod, current priority-order implementation chat.
- Artifact: this focused report, SRC-044, DR-016, the requirements/status hashes above,
  ten-ID/41-clause evidence and unchanged source/archive fingerprints.
- Next action: during the authorized #287 canonical reconciliation, change only those
  nine Fidelity values to VERIFIED and remove their matching stale notes. Preserve all
  existing behavior, titles, IDs, actors, Delivery/Decision/Priority and ordered Sources.
  Keep this report distinct from historical migration evidence and newly proposed
  conversion scenarios. Recompute structure and independent manual-quality receipts;
  do not claim a whole-document implementation audit from this subset.

No implementation work is queued by this report; all ten focused scenarios are verified.
