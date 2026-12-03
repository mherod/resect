# Requirements Coverage Report

> Requirements: REQUIREMENTS.md (candidate reviewed under .requirements-migration/candidate/)
> Requirements SHA-256: 6e2239093d3f7cb485c5cbead3c6ff1f3e9ac30e342e605fa24457f934edf63e
> Source commit: 722a2e0b28bf03303ca1576cf18b1fc55e9d7f37
> Audited: 2026-12-03T08:45:16Z
> Validator: validate-bdd 2.0.0; verify-requirements document-quality and static-clause audit 2.0.0

## Validation Results

| Layer | Result | Receipt | Notes |
|---|---|---|---|
| Structure | PASS | STRUCT-20261203-004 | Unmodified canonical validator; 110 valid scenarios; zero errors |
| Document quality | PASS | QUALITY-20261203-004 | Full review; one accepted priority-skew warning |
| Implementation | PASS | IMPL-20261203-004 | All 412 clauses audited; four critical scenarios verified; seven explicit noncritical gaps remain |

Implementation PASS means the complete audit and launch-critical set pass. It does not mean every planned behavior exists. Full clause evidence is in [implementation-audit.json](implementation-audit.json), and reviewer judgments are in [document-quality.md](document-quality.md).

## Four-Axis Summary

| Axis | Value | Count |
|---|---|---:|
| Delivery | V1 | 107 |
| Delivery | V2 | 0 |
| Delivery | LATER | 3 |
| Delivery | UNSLICED | 0 |
| Decision | DECIDED | 110 |
| Decision | OPEN | 0 |
| Priority | P0 | 4 |
| Priority | P1 | 63 |
| Priority | P2 | 43 |
| Priority | P3 | 0 |
| Fidelity | VERIFIED | 103 |
| Fidelity | DRIFTED | 0 |
| Fidelity | MISSING | 7 |
| Fidelity | UNTESTABLE | 0 |

V1 DECIDED coverage: 102/107 (95.3%). Launch-critical coverage: 4/4 (100%). Every axis subtotal is 110.

## V1 Launch Readiness

Exact critical path: BATCH-004, MOVE-002, TIDY-001, TIDY-002. VERIFIED: 4/4 (100%). V1 + OPEN + P0 decision blockers: zero.

### Implementation blockers

None in the exact launch-critical set.

### Decision blockers

None in the V1 P0 set. DR-010 remains a separately tracked future workspace decision, linked to issue 267.

## Structure Findings

No invalid IDs, duplicate IDs, metadata errors, unresolved sources, axis violations, orphan anchors or critical-path mismatches.

## Document-Quality Findings

No semantic, actor, atomicity or lifecycle corrections remain. The original 104 scenario contracts and source/decision rows are preserved. Six new SRC-043 scenarios extend the accepted lexical rename scope.

### Readability Warnings

| Warning | Measured value | Reviewer disposition |
|---|---:|---|
| Priority skew | LATER/P2: 3/3 (100%) | Accepted: one optional additive provenance request; preserve source-backed priority |

Preamble: 169 lines / 14.1%; maximum physical line length: 200 Unicode code points. No atomicity waiver is needed.

## Feature: Lexical Binding Rename

| Scenario ID | Actor | Delivery | Decision | Priority | Fidelity | Sources | Eligibility | Expected | Observed evidence | Enforcement | Regression |
|---|---|---|---|---|---|---|---|---|---|---|---|
| REN-002 | Refactor Consumer | V1 | DECIDED | P1 | MISSING | SRC-043 | CONDITIONALLY ELIGIBLE — DELIVERY V1 | the binding and its resolved references use the new name; distinct or shadowed bindings retain their names | No public position selector or lexical-binding planner exists. The planner requires findExport(oldName), so the specified lexical trigger and its outcomes are unavailable. Evidence: `src/commands/rename.ts:46`, `src/commands/rename.ts:435`, `src/commands/registry.ts:183`, `src/mcp-tools/register-mutation.ts:197`, `src/commands/rename.test.ts` | Required capability absent; no soft-only guard claimed | No |
| REN-003 | Refactor Consumer | V1 | DECIDED | P1 | MISSING | SRC-043 | CONDITIONALLY ELIGIBLE — DELIVERY V1 | the existing property keys are preserved through explicit binding names where needed; unrelated properties, labels, comments, and strings remain unchanged | No public position selector or lexical-binding planner exists. The planner requires findExport(oldName), so the specified lexical trigger and its outcomes are unavailable. Evidence: `src/commands/rename.ts:46`, `src/commands/rename.ts:435`, `src/commands/registry.ts:183`, `src/mcp-tools/register-mutation.ts:197`, `src/commands/rename.test.ts` | Required capability absent; no soft-only guard claimed | No |
| REN-004 | Refactor Consumer | V1 | DECIDED | P1 | MISSING | SRC-043 | CONDITIONALLY ELIGIBLE — DELIVERY V1 | the result returns a specific structured refusal; project files and applied operation history remain unchanged | No public position selector or lexical-binding planner exists. The planner requires findExport(oldName), so the specified lexical trigger and its outcomes are unavailable. Evidence: `src/commands/rename.ts:46`, `src/commands/rename.ts:435`, `src/commands/registry.ts:183`, `src/mcp-tools/register-mutation.ts:197`, `src/commands/rename.test.ts` | Required capability absent; no soft-only guard claimed | No |
| REN-005 | Refactor Consumer | V1 | DECIDED | P1 | MISSING | SRC-043 | CONDITIONALLY ELIGIBLE — DELIVERY V1 | the result contains the exact planned edits for that binding and its references; project files and operation history remain unchanged | No public position selector or lexical-binding planner exists. The planner requires findExport(oldName), so the specified lexical trigger and its outcomes are unavailable. Evidence: `src/commands/rename.ts:46`, `src/commands/rename.ts:435`, `src/commands/registry.ts:183`, `src/mcp-tools/register-mutation.ts:197`, `src/commands/rename.test.ts` | Required capability absent; no soft-only guard claimed | No |
| REN-006 | Refactor Consumer | V1 | DECIDED | P1 | MISSING | SRC-043 | CONDITIONALLY ELIGIBLE — DELIVERY V1 | the result succeeds with no edits; project files and operation history remain unchanged | No public position selector or lexical-binding planner exists. The planner requires findExport(oldName), so the specified lexical trigger and its outcomes are unavailable. Evidence: `src/commands/rename.ts:46`, `src/commands/rename.ts:435`, `src/commands/registry.ts:183`, `src/mcp-tools/register-mutation.ts:197`, `src/commands/rename.test.ts` | Required capability absent; no soft-only guard claimed | No |

## Feature: Literal Re-export Provenance

| Scenario ID | Actor | Delivery | Decision | Priority | Fidelity | Sources | Eligibility | Expected | Observed evidence | Enforcement | Regression |
|---|---|---|---|---|---|---|---|---|---|---|---|
| EXPT-001 | API Consumer | LATER | DECIDED | P2 | MISSING | SRC-029 | CONDITIONALLY ELIGIBLE — DELIVERY LATER | each corresponding export record includes an optional from field containing the authored module-specifier text; obtaining the provenance requires no module resolution or additional filesystem reads | ExportInfo and scanExports emit name/type/isType/line only; authored module source is not retained in direct re-export records. Separate scanBarrelExports provenance does not satisfy this contract. Evidence: `src/types/analysis.ts:35`, `src/core/scanner.ts:801`, `src/core/scanner.ts:912` | Required capability absent; no soft-only guard claimed | No |
| EXPT-003 | API Consumer | LATER | DECIDED | P2 | MISSING | SRC-029 | CONDITIONALLY ELIGIBLE — DELIVERY LATER | the corresponding result preserves that provenance field; existing human-readable output remains unchanged | Explicit analyze/find projections have no provenance field and upstream exported type lacks it; end-to-end structured provenance remains unavailable. Evidence: `src/commands/analyze.ts:59`, `src/commands/find.ts:70`, `src/types/analysis.ts:35` | Required capability absent; no soft-only guard claimed | No |

## Regressions

None. All previously VERIFIED scenario behavior remains verified. Fourteen historical DRIFTED labels are now verified against delivered fixes; no product clause was relaxed to obtain that result.

## Soft-Only Enforcement

None found. Refusal and recovery evidence was inspected at the mutating CLI/MCP/library paths, not inferred from presentation output.

## Future Delivery View

| Delivery | DECIDED MISSING | DECIDED DRIFTED | VERIFIED early | OPEN |
|---|---:|---:|---:|---:|
| V2 | 0 | 0 | 0 | 0 |
| LATER | 2 | 0 | 1 | 0 |
| UNSLICED | 0 | 0 | 0 | 0 |

## Coverage Registers

| Register | Covered | N/A with decision | Gaps |
|---|---:|---:|---:|
| Actors and limitations | 2 roles; 4 exact groups | 0 | 0 |
| Lifecycle and phases | 18 | 3 | 0 |
| Cross-cutting applicability | 10 | 5 | 0 |
| Atomicity waivers | 0 needed | — | 0 |
| Fidelity-note consistency | 110 | — | 0 |

## Handoff Queue

### To generate-requirements

- Trigger: authorized full migration of the frozen canonical-invalid document.
- Owner: this chat.
- Artifacts: continuation RESECT-MIG-20261203-285, manifest, final candidate, three receipts, zero-loss comparison and full clause audit.
- Next action: run the manifest check and guarded atomic cutover; verify archive hashes and live receipts.

### To implement-requirements

- Trigger and authorization: the user's instruction to implement the prioritized issue backlog; next issue is 285 after 276, 296 and 284.
- Owner: this chat.
- Delivery: V1.
- Selected IDs: REN-002, REN-003, REN-004, REN-005 and REN-006; all DECIDED/P1/MISSING, Sources SRC-043.
- Regression boundary: REN-001 and REN-007, plus existing preview, journal and enabled recovery contracts.
- Artifacts: final canonical hash above, complete clause audit and issue 285 acceptance criteria.
- Next action: finish issue readiness, reproduce the absent position-selected behavior, then implement the bounded rename slice.
- Exclusions: EXPT-001 and EXPT-003 remain the separately prioritized issue 251; this handoff does not queue them.
