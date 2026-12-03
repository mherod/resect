# Requirements Coverage Report

> Requirements: REQUIREMENTS.md
> Requirements SHA-256: 1eeb2a32590b5dc189ed36f5ceb678153198aeebd0b1384d542985d060a21641
> Source commit: 21b77bec25392ef6dfb629a782eb697ce8bb21aa
> Audited: 2026-12-03T16:02:00Z
> Validator: generate-requirements validate-bdd.js v2.0.0

Focus: EXPC-001 through EXPC-010, ten scenarios and 42 clauses. This report audits
committed implementation. It does not edit REQUIREMENTS.md, its paired status artifact,
or historical migration artifacts. The paired status still describes implementation
at d6c041c and leaves whole-document implementation validation NOT RUN. This focused
report is a reconciliation handoff, not a new whole-document implementation receipt.

Validator SHA-256: 8d3ebb400c5f64f5c6a0b3a03ccbac715b25591af82f8d7f7dc2eee548844128.
Document-contract SHA-256: 265e8c43e275391358d7211958bde55f731ec3679c96a476535068268e797c63.
Baseline status SHA-256: c83d71648fad96bc96863db95b09df7b94f8f4a41a5256074d7b2d5c8918e5dc.

## Validation Results

| Layer | Result | Receipt | Notes |
|---|---|---|---|
| Structure | PASS | STRUCT-20261203-287-FOCUS | Canonical assertion and paired strict validator pass: 129 valid records, 491 clauses, zero structural errors, unchanged four-ID critical path. This focus contains 42 clauses. |
| Document quality | PASS | QUALITY-20261203-287-FOCUS | Independent manual review of ten scenarios and applicable registers finds one action and one operation boundary per scenario, explicit actors and source-backed supported/refused forms. No atomicity waiver required. |
| Implementation | PASS | IMPL-20261203-287-FOCUS | Reachable production paths and behavioral evidence cover all 42 focused clauses at 21b77be: ten VERIFIED, zero regressions. Other scenarios are outside this implementation audit. |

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

Delivery, Decision, Priority and ordered Sources are unchanged. Every focused scenario
uses SRC-045. The freshly read issue #287 and DR-017 agree on supported local roots,
consumer and barrel identity, live bindings, complete refusal, exact preview, MCP
defaults and stale-input behavior. The issue has no comments. Implementation evidence
does not create product authority.

The whole-document metadata remains 126 V1 and three LATER scenarios; 129 DECIDED;
four P0, 82 P1 and 43 P2; 117 historical VERIFIED and twelve historical MISSING.
This report does not reclassify unrelated scenarios or silently rewrite that artifact.

## V1 Launch Readiness

The exact whole-document critical set remains BATCH-004, MOVE-002, TIDY-001 and
TIDY-002. None belongs to this focused implementation audit. The structural count of
V1 OPEN P0 blockers is zero. No focused implementation or decision blocker exists.
This finding is not a whole-product launch assessment.

## Structure Findings

None. Canonical sections, stable IDs, exact metadata ordering, source and actor
references, line lengths, status pairing and computed critical membership pass.
The first scenario begins on line 178; all fourteen historical migration artifacts
retain their preserved hashes. The full registry has 45 sources and 17 decisions.

## Document-Quality Findings

None in this focus. EXPC-001 and EXPC-002 separately specify the two directions.
EXPC-003's identity and untouched-text outcomes are invariants of one conversion.
EXPC-004 and EXPC-005 independently define preserved public barrel and live-binding
behavior. EXPC-006 and EXPC-007 separate coverage from semantic refusal. EXPC-008 and
EXPC-009 distinguish explicit preview from the MCP default. EXPC-010 covers stale
re-entry. All outcomes are observable in source, runtime bindings or history.
SRC-045 and DR-017 bound the supported forms; force cannot bypass semantic refusal.

Both Operator and API Consumer participate through the Refactor Consumer group;
the MCP-default scenario uses API Consumer explicitly. The host filesystem remains
the trust boundary. Existing journal, undo and exception-recovery policies apply.
No account, tenant, graphical UI, notification, telemetry or new concurrency policy
is inferred from the implementation. Applicable lifecycle and cross-cutting rows
link selection, preview, success, refusal, freshness, history and recovery.

### Readability Warnings

| Warning | Measured value | Reviewer disposition |
|---|---:|---|
| Priority skew in V1 | P1 = 82/126, 65.1% | Accepted: ten source-backed P1 scenarios define one high-priority conversion capability. Artificially lowering priorities would distort the accepted roadmap. |
| Priority skew in LATER | P2 = 3/3, 100% | Accepted: three deferred scenarios describe one optional additive metadata request. Preserve their source-backed priority. |

The preamble occupies 177 of 1,395 lines (12.7%); neither preamble threshold is
exceeded. The validator reports no overlong physical lines.

## Focused Implementation Evidence

Every production and test locator below refers to 21b77be. Unqualified command files
are in `src/commands/`. Named tests, including their `[BDD:...]` labels, are durable
execution locators, not proof by themselves. The assertions and reachable owners
were inspected and the complete committed suite passed. Each row maps Given, When,
Then and every And separately. EXPC-001 and EXPC-003 each have two And clauses; the
other eight scenarios each have one, giving exactly 42 clauses.

| Scenario | Given evidence | When evidence | Then evidence | And evidence | Additional And evidence | Fidelity |
|---|---|---|---|---|---|---|
| EXPC-001 | `src/core/export-conversion.ts#selectExportConversion` validates a unique configured local root; `rootEdits` accepts named functions/classes and initialized single identifier const statements. `convert-export-plan.test.ts` covers each root and local aliases. | CLI registry, public `executeConvertExport` and MCP route to `planConvertExport`, then shared mutation execution. | `convert-export.test.ts` test `named conversion preserves local bindings and barrel APIs` compares exact source/import/export bytes; the live function/class/object round-trip tests execute the converted consumer. | `rootEdits` changes only export tokens or a local export-list name; private declaration and local references remain. Exact-byte and Unicode tests retain unrelated exports and same-text unrelated modules. | Single-source declaration fixtures and the registered MCP fixture succeed without consumers. | VERIFIED |
| EXPC-002 | `rootEdits` supports named default declarations and local default aliases; declaration/reverse-consumer matrices cover both. | The same public executor accepts oldName default plus a valid explicit newName; selector validation rejects invalid directions/names. | Test `reverse conversion keeps a named default declaration and import locals` and round trips assert removal of default and the requested live named export. | Private declaration names, references and other aliases are retained by exact source assertions, including a requested public name different from the private name and Unicode names. | N/A | VERIFIED |
| EXPC-003 | `consumerEdits` selects resolved static statements and validates all imported names before editing; fixtures contain aliased, mixed and type-only consumers. | `namedImportEdits` and `defaultImportEdits` perform token-selected import-form edits through the complete plan. | Public-surface and declaration/consumer matrices compare exact local names and references in both directions; real compiler and runtime fixtures retain value/type identity. | Mixed and inline type-only imports, attributes and original module spelling are checked in `convert-export-plan.test.ts` consumer matrices and the eight-extension matrix. | Exact text/Unicode tests retain comments, strings, unrelated bindings and property keys; full-source application assertions cover unchanged spans. | VERIFIED |
| EXPC-004 | The inventory resolves direct explicit re-exports and imported locals; named/reverse fixtures include direct and chained barrels plus local export lists. | `consumerEdits` changes only a re-export's source-side name; imported local names are preserved. | Test `named conversion preserves local bindings and barrel APIs` asserts explicit public names remain; reverse conversion retains named/default barrel aliases. | Test `aliases, cycles and downstream namespaces retain their public APIs` compares unchanged downstream namespace and side-effect paths, and exact direct barrel output. No wildcard is introduced. | N/A | VERIFIED |
| EXPC-005 | The live function/class/object fixtures expose observable identity and later function/class rebinding or object mutation. | `rootEdits` retains declarations and emits live export aliases rather than export-assignment snapshots; the library applies both conversion directions. | Test family `library round trip preserves live ... identity and behavior` executes before, after forward and after reverse conversion, requiring same=true, before=1 and after=2. | Export modifiers/list tokens change without moving executable statements or initializers; exact source tests retain modifiers/bodies and the runtime round trips preserve timing and side effects. | N/A | VERIFIED |
| EXPC-006 | `buildModuleMutationInventory`, `outsideModuleInputs`, `selectExportConversion` and `rootEdits` reject unsupported roots, malformed/unreadable/skipped sources, unresolved/computed edges, affected namespace/star/dynamic/require/type-query/JSDoc/augmentation forms and outside inputs. | The safety matrix invokes the actual executor with force, verify and journal enabled; public parity tests exercise invalid workspace scope. | Refused plans contain concrete file/code/message and discard all edits/writes. Safety tests require the expected code and nonempty reason/location. | The force matrix counts zero writes, compares every file and requires no history; recovery tests independently prove refusal creates no journal or verification work. | N/A | VERIFIED |
| EXPC-007 | `selectExportConversion` checks exactly-one-default, identifier names, unique selected export and destination collision; `consumerEdits` rejects pre-existing unresolved bindings; `planExportConversionEdits` rejects overlapping edits and virtual syntax errors. | Direct CLI/MCP/library parity and forced safety matrices exercise invalid selectors, missing/duplicate roots, destination conflicts and binding capture through the same planner. | `refusedExportConversion` and `composeModuleMutationPlan` discard all partial edits/writes, returning structured refusal before the execution gate. | Negative fixtures require byte-identical files, no history and zero writes even with force; `executeConvertExport` disables journaling when the plan is unsuccessful. | N/A | VERIFIED |
| EXPC-008 | `planConvertExport` and `composeModuleMutationPlan` produce a complete safe plan with full source proof and exact structured edits. | Test `CLI, MCP and public library share exact preview and apply behavior` invokes all three previews; worker parity exercises the isolated planner. | Serialized arrays and selected-export identity match. Applied edits equal preview edits and independent expected bytes. Installed/compiled/built-library large-project previews agree on all 261 edited files. | The parity and immutable-value tests compare original files and require absent history; runtime smoke hashes all 2,304 sources before/after preview. | N/A | VERIFIED |
| EXPC-009 | `src/mcp-schema-parity.test.ts` invokes the actual registered convert-export handler without dryRun, with journaling requested. | `src/mcp-tools/register-mutation.ts#registerMutationTools` defaults dryRun to true before calling the conversion tool. | Test `registered export conversion validates its inputs and defaults to preview` requires success, dryRun=true and the exact expected edit. Real initialized installed/compiled MCP calls confirm full preview parity. | The registered test requires unchanged source and no history file; runtime smoke confirms every source hash remains unchanged. | N/A | VERIFIED |
| EXPC-010 | Plan inputs retain every source hash plus project membership/options/resolution. Execution tests change source, consumer, untouched coverage input, deletion, addition, configuration and package/self-reference resolution. | `applyModuleMutationPlan` calls `validateModuleMutationInputs` before entering the write loop; the verification-boundary test changes input between planning and apply. | Each stale case returns StaleSource with the affected file and no earlier write; the full scope and resolution proofs are rechecked. | Tests compare all target bytes and preserve later edits/deletions. The stale-during-verification test independently requires empty operation history. | N/A | VERIFIED |

## Validation and Runtime Evidence

The final normal signed commit hook passed 2,190 tests, zero failures and 10,947
assertions across 154 files, using the normal 20-second test limit. Typecheck, Biome,
ESLint, strict duplicate scan, both standalone builds, fresh library/declaration build
and the 1.46 MB package-size check passed. Exact-SHA GitHub Actions run
[47142699188](https://github.com/mherod/resect/actions/runs/47142699188) completed
successfully with every job and step complete; GitHub verifies the commit signature.

The canonical checkout is clean and synchronized with 21b77be. Installed and compiled
CLI/MCP checks use real initialize handshakes and conversion calls against 2,304 source
files, returning 261 identical exact edits without writes. Global registration resolves
to that canonical checkout. The built library also exercises the large-project worker
outside the checkout.

Capacity checks comprise 24 fresh conversion CLI runs and 39 calls through one
initialized MCP server, including 24 conversion cases and fifteen analysis calls.
Independent expected bytes, reverse conversions, refusal and real verified application
pass. Worst native peaks are 384,024,576 bytes for conversion CLI and 1,435,172,864 bytes
for the MCP session including overlapping children, below the unchanged 2,000,000,000
bound. Fifteen complete legacy rename/move reports and fifteen propagation reports
match the published baseline. These are workload measurements, not an OS-enforced
limit or a causal speed claim. Measurements precede extraction of two identical
refusal helpers; 174 affected tests and the final full hook validate that consolidation.

One retained baseline host-load timeout was rerun with unchanged limits after load
fell. The pinned external project lacks seven type packages and reports incomplete
verification; this report does not claim that project fully typechecks. Self-contained
fixtures run real successful compiler checks and observable live-binding execution.

Shared recovery tests additionally cover complete journal scope, undo and later-edit
conflicts, settled write failures in clean Git and non-Git projects, verification
failures/exceptions, and the established forced-dirty preservation policy. These
support lifecycle applicability without reclassifying every journal/rollback scenario.

## Non-VERIFIED Findings by Feature

None within the ten-ID focus. Two pre-existing provenance gaps and every unrelated
scenario remain outside this implementation audit.

## Regressions

Zero. All ten focused scenarios move from historically MISSING at d6c041c to VERIFIED
in this report. No product clause is retired, weakened or silently rewritten. Live
Fidelity annotations remain untouched pending the authorized reconciliation.

## Soft-Only Enforcement

None. Selectors, coverage, semantic safety, freshness and write/history gating are
enforced in reachable planners and execution. Direct library and MCP tests cover those
boundaries; presentation or schema validation is not their sole enforcement.

## Future Delivery View

No V2, LATER or UNSLICED scenario is in this focus. Whole-document future Fidelity is
not recomputed. Unsupported syntax remains outside the accepted conversion boundary.

## Coverage Registers

| Register | Focused result |
|---|---|
| Actor/source | Refactor Consumer expands to Operator and API Consumer; MCP-default uses API Consumer. Ordered SRC-045 references and DR-017 remain unchanged. |
| Lifecycle | Selection, preview, apply, refusal, stale re-entry, journal/undo and recovery have reachable owners and behavioral evidence. |
| Cross-cutting | Project/host boundaries, exact edits, type/value/live identity, worktree policy, history, recovery and bounded resource disposal apply. Existing sourced N/A rows remain coherent. |
| Atomicity | Ten single-action scenarios, 42 clauses; no waiver. |
| Fidelity notes | Ten MISSING notes are stale after delivery; reconcile each only together with its corresponding metadata refresh. |

Final report-only invariance passes. Baseline and final complete non-ignored worktree
fingerprints are byte-identical: main at 21b77be, empty raw status/index/worktree diffs,
no untracked paths, and unchanged requirements/status hashes. Both staged and unstaged
requirements/status word diffs are empty. The 129-scenario/491-clause inventory,
ten-ID/42-clause focus, critical set and fourteen archived artifact hashes match.
Only this report and transient receipts were written outside the audited repository.

## Handoff Queue

### To generate-requirements

- Trigger: committed 21b77be satisfies EXPC-001 through EXPC-010; their historical
  MISSING annotations are stale.
- Owner: @mherod, current priority-order implementation chat.
- Artifact: this focused report, SRC-045, DR-017, requirements/status hashes above,
  ten-ID/42-clause evidence and preserved source/archive fingerprints.
- Next action: during the separately authorized #288 requirements reconciliation,
  change only those ten Fidelity values to VERIFIED and remove their matching stale
  notes. Preserve all behavior, titles, IDs, actors, Delivery/Decision/Priority and
  ordered Sources. Keep this report distinct from historical migration evidence and
  new declaration-moving requirements. Recompute structure and independent quality
  receipts; do not infer a whole-document implementation audit from this subset.

No implementation work is queued by this report; all ten focused scenarios are verified.
