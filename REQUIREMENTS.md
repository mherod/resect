# Requirements

## Document Contract

- Contract version: 2.0
- Last updated: 2026-12-19
- Requirements owner: Repository owner
- Canonical artifact: `REQUIREMENTS.md`; derived review evidence: `.requirements-status.json`

## Product Ground Truth

Resect is a local TypeScript and JavaScript refactoring tool exposed through a CLI, an MCP server, and
a programmatic API. This baseline covers safe move failures, staged Git renames for successful
single and batch moves, CommonJS-interop-safe moves and renames, truthful tidy rollback, reusable
rollback behavior, opt-in operation journaling including retained failed moves and successful extractions,
user-initiated undo, project-wide defaults,
transform configuration trust and import preference, shared-context batch moves, explicit
filename-casing enforcement, framework-aware naming safety, source-focused read-only analysis,
framework-dispatched entrypoint safety, package public API protection, framework-aware barrel
findings, quiet CLI termination when a downstream stdout consumer closes normally, and interactive
liveness for long file scans without changing machine-readable or non-interactive output. It also
covers exported-subpath move routing, intact barrel exports, type-only imports, source-only mocks and dynamic imports,
verified sibling imports in workspace moves, test exclusion from automatic barrel publication, inline binding and
execution safety, exception recovery, explicit MCP source selection, component extraction with parent hook values and module-local helpers,
position-selected lexical bindings, opted-in export rename propagation, named/default export conversion, single-declaration movement, and
literal re-export provenance, selected-statement function extraction, direct-call signature changes, expression-to-parameter introduction and
inline type extraction, block-local constant extraction, explicit private declaration deletion and recursive directory relocation, position-selected private member rename and
selected local constant inlining, selected class interface extraction, package-local organisation advice and verified
workspace mock cleanup. Other behaviours remain outside this baseline until they receive source-backed scenarios. The host
operating system controls filesystem and process access; resect adds validation, dirty-worktree
protection, dry-run previews, path-scoped Git staging, pre-execution trust warnings, bounded local
operation history, and verification boundaries but has no account, tenant, or remote session model.

## Source Register

| Source ID | Authority | Version/date | Durable locator | Scope |
|---|---|---|---|---|
| SRC-001 | Repository owner issue | 2026-06-10 | https://github.com/mherod/resect/issues/132 | Fatal importer and barrel write failures |
| SRC-002 | Repository owner issue | 2026-06-10 | https://github.com/mherod/resect/issues/133 | Truthful tidy verification and rollback failures |
| SRC-003 | Repository owner issue | 2026-06-10 | https://github.com/mherod/resect/issues/140 | Shared rollback behavior and non-git restoration |
| SRC-004 | Repository owner issue | 2026-06-10 | https://github.com/mherod/resect/issues/142 | Project config discovery, validation, precedence, and discoverability |
| SRC-005 | Repository owner issue | 2026-06-10 | https://github.com/mherod/resect/issues/148 | Transform import-preference behavior |
| SRC-006 | Repository owner issue | 2026-07-11 | https://github.com/mherod/resect/issues/163 | Shared-context batch move behavior and surface parity |
| SRC-007 | Published package contract | 1.8.0 at source commit 25a5506 | https://github.com/mherod/resect/blob/25a5506/README.md | CLI, MCP, library, configuration, and safety contract |
| SRC-008 | Repository owner issue | 2026-08-04 | https://github.com/mherod/resect/issues/182 | Generated output exclusion, safe source relation mapping, and audit explanation |
| SRC-009 | Repository owner issue | 2026-06-10 | https://github.com/mherod/resect/issues/147 | Transform config execution risk, documentation, and pre-execution warning |
| SRC-010 | Repository owner issue | 2026-07-11 | https://github.com/mherod/resect/issues/162 | Explicit filename-casing audit, surface parity, warning, and fix behavior |
| SRC-011 | Repository owner issue | 2026-08-05 re-grounding | https://github.com/mherod/resect/issues/134 | [Details](docs/requirements-details.md#src-011) |
| SRC-012 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/190 | Framework-generated TypeScript exclusion across audit, naming, and unused analysis |
| SRC-013 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/189 | Framework metadata entrypoint treatment in barrel inventory and unused findings |
| SRC-014 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/179 | No-op and framework-convention filename safety across naming reports and fixes |
| SRC-015 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/150 | Framework convention entrypoint treatment in analyze and unused results |
| SRC-016 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/192 | Expected closed-stdout termination and unexpected stream-error visibility |
| SRC-017 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/136 | CommonJS interop scanning and move, rename, and specifier rewrite behavior |
| SRC-018 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/143 | Throttled interactive scan progress with unchanged JSON and non-TTY output |
| SRC-019 | Repository owner issue | 2026-08-05 re-grounding | https://github.com/mherod/resect/issues/164 | Unconditional path-scoped Git staging for successful single and batch moves |
| SRC-020 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/151 | Package root and subpath public API protection in analyze and unused verdicts |
| SRC-021 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/188 | Existing stylesheet asset imports treated as resolvable assets rather than unresolvable modules |
| SRC-022 | Repository owner issue | 2026-08-08 | https://github.com/mherod/resect/issues/193 | Transitive dead-export chains surfaced from module reachability in unused analysis |
| SRC-023 | Repository owner issue | 2026-08-09 | https://github.com/mherod/resect/issues/141 | Machine-readable output for the find, analyze, analyze-impact, and discover commands |
| SRC-024 | Repository owner issue | 2026-08-09 | https://github.com/mherod/resect/issues/175 | Optional explicit file extensions in rewritten specifiers for move and alias |
| SRC-025 | Repository owner issue | 2026-08-09 | https://github.com/mherod/resect/issues/203 | Filename-convention inference restricted to names that express a convention |
| SRC-026 | Repository owner issue | 2026-08-09 | https://github.com/mherod/resect/issues/202 | Git-ignored files treated as non-source and excluded from architecture analysis |
| SRC-027 | Repository owner issue | 2026-08-10 | https://github.com/mherod/resect/issues/207 | Package `bin` targets rooting module reachability without conferring public API |
| SRC-028 | Repository owner issue | 2026-08-10 | https://github.com/mherod/resect/issues/208 | Duplicate-declaration verdicts distinguishing shared structure from shared identity |
| SRC-029 | Repository owner issue | 2026-12-03 scheduling | https://github.com/mherod/resect/issues/251 | Literal re-export provenance without changing export membership |
| SRC-030 | Repository owner issue | 2026-09-18 | https://github.com/mherod/resect/issues/252 | Inline alias identity and consumer bindings |
| SRC-031 | Repository owner issue | 2026-09-18 | https://github.com/mherod/resect/issues/253 | Checkpoint recovery after apply or verifier exceptions |
| SRC-032 | Repository owner issue | 2026-09-18 | https://github.com/mherod/resect/issues/254 | Inline JSON rendering after the selected execution mode |
| SRC-033 | Repository owner issue | 2026-09-18 | https://github.com/mherod/resect/issues/255 | Unforced inline conflict refusal before writes |
| SRC-034 | Repository owner issue | 2026-09-18 | https://github.com/mherod/resect/issues/256 | Ignored-file inclusion in MCP naming application |
| SRC-035 | Repository owner issue | 2026-09-18 | https://github.com/mherod/resect/issues/257 | Exact named TypeScript configuration scope in MCP find |
| SRC-036 | Repository owner issue | 2026-10-21 | https://github.com/mherod/resect/issues/262 | Valid destination-package self-imports after a move |
| SRC-037 | Repository owner issue | 2026-10-21 | https://github.com/mherod/resect/issues/263 | Declared folder-barrel routing for cross-package moves |
| SRC-038 | Repository owner issue | 2026-08-12 | https://github.com/mherod/resect/issues/222 | Organise and mock-cleanup workspace scope |
| SRC-039 | Repository owner issue | 2026-10-23 acceptance | https://github.com/mherod/resect/issues/273 | Test/spec exclusion from automatic barrel exports during moves |
| SRC-040 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/276 | Undo for retained moves after failed verification and truthful journal failure reporting |
| SRC-041 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/296 | Successful extraction history, recoverable targets, and exact previews |
| SRC-042 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/284 | Typed parent-hook props and refusal to move hook calls |
| SRC-043 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/285 | Position-selected lexical rename with binding and property-key safety |
| SRC-044 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/286 | Opted-in export propagation with preserved aliases and complete safe coverage |
| SRC-045 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/287 | Named/default export conversion with preserved live and local bindings |
| SRC-046 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/288 | Single-declaration movement with binding, initialization and recovery safety |
| SRC-047 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/289 | Typed same-file statement extraction with binding, evaluation-order and recovery safety |
| SRC-048 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/290 | Explicit parameter changes with complete resolved direct-call updates and recovery safety |
| SRC-049 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/291 | Selected constant expression to typed parameter with complete direct-call updates |
| SRC-050 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/293 | Exact inline type extraction with binding and assignability preservation |
| SRC-051 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/292 | Exact local constant extraction preserving evaluation, typing and scope |
| SRC-052 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/294 | Explicit private declaration deletion with reference and entrypoint protection |
| SRC-053 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/295 | Source-only recursive directory relocation as one validated operation |
| SRC-054 | Repository owner issue | 2026-12-03 acceptance | https://github.com/mherod/resect/issues/297 | Position-selected private class member rename with complete symbol identity proof |
| SRC-055 | Repository owner issue | 2026-12-04 scheduling | https://github.com/mherod/resect/issues/298 | Single-read local constant inlining with evaluation and type preservation |
| SRC-056 | Repository owner issue | 2026-12-04 scheduling | https://github.com/mherod/resect/issues/299 | Selected public class contract extraction with type and runtime preservation |
| SRC-057 | Repository owner request | 2026-12-04 | https://github.com/mherod/resect/issues/303 | Read-only previews on dirty worktrees without weakening apply safeguards |
| SRC-058 | Repository owner issue | 2026-12-04 acceptance | https://github.com/mherod/resect/issues/304 | Literal dynamic imports and inline import types in declaration movement |
| SRC-059 | Repository owner issue | 2026-12-04 acceptance | https://github.com/mherod/resect/issues/305 | Explicit declaration dependency groups with atomic movement and reviewed exposure |
| SRC-060 | Repository owner issue | 2026-11-28 | https://github.com/mherod/resect/issues/275 | Separate wildcard publication after a complete multiline re-export |
| SRC-061 | Repository owner issue | 2026-11-28 | https://github.com/mherod/resect/issues/277 | Inline type-only and runtime bindings in split package imports |
| SRC-062 | Repository owner issue | 2026-11-28 | https://github.com/mherod/resect/issues/278 | Source-only mocks and dynamic imports during cross-package moves |
| SRC-063 | Repository owner issue | 2026-11-28 | https://github.com/mherod/resect/issues/280 | Single workspace move preview, sibling resolution and verification failure |
| SRC-064 | Repository owner issue | 2026-11-28 | https://github.com/mherod/resect/issues/282 | Module-local helper calls and rendered output in extracted JSX |
| SRC-065 | Workspace proposal | 2026-12-19 | https://github.com/mherod/resect/issues/267 | Report boundaries and package coverage |
| SRC-066 | Repository owner decision | 2026-12-19 | [Workspace decision](docs/requirements-details.md#dr-010) | Verified workspace mock cleanup and recovery |

## Delivery and Decision Register

| Decision ID | Decision | State | Delivery | Sources | Reversal condition |
|---|---|---|---|---|---|
| DR-001 | [Details](docs/requirements-details.md#dr-001) | DECIDED | V1 | [Details](docs/requirements-details.md#dr-001) | A repository-owner decision expands or retires the baseline. |
| DR-002 | [Details](docs/requirements-details.md#dr-002) | DECIDED | V1 | SRC-007 | A published contract adds one of these product surfaces. |
| DR-003 | [Details](docs/requirements-details.md#dr-003) | DECIDED | V1 | SRC-001, SRC-002, SRC-006, SRC-007, SRC-009, SRC-016, SRC-019 | The execution model moves into a managed remote sandbox. |
| DR-004 | [Details](docs/requirements-details.md#dr-004) | DECIDED | V1 | SRC-006, SRC-019 | A repository-owner decision introduces parallel or cross-process coordination. |
| DR-005 | [Details](docs/requirements-details.md#dr-005) | DECIDED | V1 | SRC-004, SRC-007 | A published configuration contract changes precedence. |
| DR-006 | [Details](docs/requirements-details.md#dr-006) | DECIDED | V1 | SRC-011 | A repository-owner decision introduces transactional history, another retention limit, or automatic journaling. |
| DR-007 | [Details](docs/requirements-details.md#dr-007) | DECIDED | V1 | SRC-019 | A repository-owner decision makes index mutation opt-in or expands staging beyond moved paths. |
| DR-008 | [Details](docs/requirements-details.md#dr-008) | DECIDED | V1 | [Details](docs/requirements-details.md#dr-008) | The owner changes the cited safety or scope outcomes. |
| DR-009 | Literal re-export provenance preserves export membership. | DECIDED | V1 | SRC-029 | The owner changes the metadata contract. |
| DR-010 | [Details](docs/requirements-details.md#dr-010) | DECIDED | V1 | SRC-038, SRC-065, SRC-066 | The owner changes workspace selection, fixes or recovery. |
| DR-011 | Exclude tests from automatic move-barrel exports; retain explicit exports. | DECIDED | V1 | SRC-039 | The owner changes test-publication policy. |
| DR-012 | Journal retained failed plain moves only when opted in. | DECIDED | V1 | SRC-040 | The owner changes move recovery or journaling policy. |
| DR-013 | Journal successful extractions only when every changed path is recoverable. | DECIDED | V1 | SRC-041 | The owner changes extraction recovery or the Git-backed history contract. |
| DR-014 | Pass parent hook results as props; keep hook calls in place. | DECIDED | V1 | SRC-042 | The owner authorizes moving hook calls. |
| DR-015 | Select one lexical binding by position; preserve public keys and reject capture. | DECIDED | V1 | SRC-043 | The owner expands rename target or propagation scope. |
| DR-016 | Propagate within one selected project; preserve explicit aliases and refuse incomplete coverage. | DECIDED | V1 | SRC-044 | The owner expands propagation scope or alias policy. |
| DR-017 | [Details](docs/requirements-details.md#dr-017) | DECIDED | V1 | SRC-045 | The owner expands conversion syntax, scope or naming policy. |
| DR-018 | [Details](docs/requirements-details.md#dr-018) | DECIDED | V1 | SRC-046, SRC-058, SRC-059 | The owner expands declaration, initialization or package scope with equivalent safety proof. |
| DR-019 | [Details](docs/requirements-details.md#dr-019) | DECIDED | V1 | SRC-047 | The owner expands extraction data flow or execution context with equivalent safety proof. |
| DR-020 | [Details](docs/requirements-details.md#dr-020) | DECIDED | V1 | SRC-048 | The owner expands parameter syntax, call coverage or expression evaluation with equivalent safety proof. |
| DR-021 | [Details](docs/requirements-details.md#dr-021) | DECIDED | V1 | SRC-049 | The owner expands expression evaluation, contextual typing or call coverage with equivalent safety proof. |
| DR-022 | [Details](docs/requirements-details.md#dr-022) | DECIDED | V1 | SRC-050 | The owner expands type selection or generic scope with equivalent safety proof. |
| DR-023 | [Details](docs/requirements-details.md#dr-023) | DECIDED | V1 | SRC-051 | The owner expands expression placement or typing with equivalent safety proof. |
| DR-024 | [Details](docs/requirements-details.md#dr-024) | DECIDED | V1 | SRC-052 | The owner expands deletion forms or coverage with equivalent safety proof. |
| DR-025 | [Details](docs/requirements-details.md#dr-025) | DECIDED | V1 | SRC-053 | The owner expands directory contents or ownership boundaries with equivalent path and recovery proof. |
| DR-026 | [Details](docs/requirements-details.md#dr-026) | DECIDED | V1 | SRC-054 | The owner expands member forms or reference boundaries with equivalent identity proof. |
| DR-027 | [Details](docs/requirements-details.md#dr-027) | DECIDED | V1 | SRC-055 | The owner expands values or evaluation boundaries with equivalent semantic proof. |
| DR-028 | [Details](docs/requirements-details.md#dr-028) | DECIDED | V1 | SRC-056 | The owner expands member kinds or inheritance with equivalent semantic proof. |
| DR-029 | Dirty worktrees do not block read-only refactor previews; apply safeguards remain. | DECIDED | V1 | SRC-057 | The owner changes the non-mutating preview contract. |
| DR-030 | Preserve barrel statements, binding kinds and source-only calls across package moves. | DECIDED | V1 | SRC-060, SRC-061, SRC-062 | The owner changes move routing or publication. |
| DR-031 | Include affected sibling imports in a single workspace move and its verification. | DECIDED | V1 | SRC-063 | The owner changes workspace move scope. |
| DR-032 | Preserve module-local helper calls in extracted JSX. | DECIDED | V1 | SRC-064 | The owner changes the extraction boundary. |

## User Roles

| Actor | Access scope and capabilities | Limitation and direct-attempt coverage | Passive perspective |
|---|---|---|---|
| Operator | Invokes the CLI against a local project under host filesystem permissions. | [Details](docs/requirements-details.md#operator) | [Details](docs/requirements-details.md#operator) |
| API Consumer | [Details](docs/requirements-details.md#api-consumer) | [Details](docs/requirements-details.md#api-consumer) | [Details](docs/requirements-details.md#api-consumer) |

## Actor Groups

| Group | Exact members | Exclusions |
|---|---|---|
| Transform Config Consumer | Operator; API Consumer | Callers that do not request a transform config |
| Naming Consumer | Operator; API Consumer | Callers that do not invoke the naming surface |
| Analysis Consumer | Operator; API Consumer | Callers that do not invoke audit, naming, unused, or barrel analysis |
| Refactor Consumer | Operator; API Consumer | Callers that do not invoke the CLI, MCP, or library refactoring surfaces |
| Workspace Consumer | Operator; API Consumer | Callers outside organise and mock cleanup |

## V1 Launch Critical Path

- MOVE-002
- TIDY-001
- TIDY-002
- BATCH-004

## Lifecycle and Phase Coverage

| Coverage row | Scenario IDs or N/A | Decision or rationale |
|---|---|---|
| Entry | JOUR-001, CFG-001, TRNS-003, BATCH-001, BATCH-006, NAM-001, ANLY-003, ANLY-004, ANLY-005, BARL-001 | [Details](docs/requirements-details.md#entry) |
| Passive observation | [Details](docs/requirements-details.md#passive-observation) | [Details](docs/requirements-details.md#passive-observation) |
| Successful exit | UNDO-001, UNDO-002, MOVE-001, MOVE-004, MOVE-005, REN-001, BATCH-002, BATCH-008, NAM-002, NAM-005 | [Details](docs/requirements-details.md#successful-exit) |
| Cancel or alternative exit | UNDO-003, BATCH-001, CLI-001 | Dry-run is the non-mutating alternative, and a downstream consumer may end a successful pipeline after receiving its requested prefix. |
| Dirty refactor preview | PREV-001, PREV-002 | Inspect current plans and semantic refusals without committing, forcing or changing pending work; DR-029. |
| Failure or timeout | UNDO-004, UNDO-005, MOVE-002, TIDY-001, TIDY-002, BATCH-004, BATCH-005, BATCH-007, CLI-002 | Failure paths preserve truthful outcomes. |
| Interruption and re-entry | JOUR-001, UNDO-001, TIDY-002, ROLL-001 | Journal state survives command boundaries, and interrupted verification restores the checkpoint when enabled. |
| Illegal transitions | UNDO-004, UNDO-005, CFG-004, BATCH-005, BATCH-007 | Invalid inputs and unsafe or unavailable reversals fail before mutation. |
| LIFE-NA-001 — System-driven transitions | N/A — commands run only on caller invocation | Decision: DR-002 |
| Side effects | JOUR-001, UNDO-001, MOVE-001, MOVE-004, MOVE-005, REN-001, BATCH-003, BATCH-008, NAM-002, NAM-005 | [Details](docs/requirements-details.md#side-effects) |
| Reversibility | UNDO-001, UNDO-002, TIDY-002, ROLL-001 | User-initiated undo and failure rollback restore the recorded pre-run state. |
| LIFE-NA-002 — Subject and observer perspectives | N/A — no action targets another account or tenant | Decision: DR-002 |
| Journal entry lifecycle | JOUR-001, JOUR-002, UNDO-001, UNDO-002, UNDO-005 | Entries move from recorded to retained, selected, restored, or unavailable. |
| Retained failed moves | JOUR-003, JOUR-004, UNDO-001, UNDO-003, UNDO-004 | Retained changes remain undoable; verification and journal failures stay visible. |
| Extraction recovery | JOUR-005, JOUR-006, EXTR-001, UNDO-001, UNDO-003, UNDO-004, ROLL-001 | Preview and refusal preserve files; recorded successes restore prior contents and created-file absence. |
| Cross-package imports and exports | MOVE-009, MOVE-010, MOVE-011, MOVE-012, MOVE-013 | Preview and publication preserve existing statements and route bindings to their owning packages. |
| Single workspace moves | MOVE-014, MOVE-015, MOVE-016 | Preview identifies sibling edits and verification exposes unresolved imports. |
| Module-local helper extraction | EXTR-001, EXTR-005 | The extracted component keeps the selected helper call and its rendered result. |
| Parent hook extraction | EXTR-002, EXTR-003, EXTR-004 | Extracted children retain parent bindings; hook calls stay in the parent and unsafe selections refuse. |
| Lexical rename | REN-002, REN-003, REN-004, REN-005, REN-006, REN-007, JOUR-001, UNDO-001, ROLL-001 | Selection, preview, apply, refusal, no-op, and recovery retain binding identity. |
| Export propagation | REN-008, REN-009, REN-010, REN-013, REN-014, REN-015 | Opt-in selection, exact preview, apply and no-op preserve binding and alias identity. |
| Propagation refusal and recovery | REN-011, REN-012, REN-016, JOUR-001, UNDO-001, ROLL-001, ROLL-002 | Unsafe or stale plans refuse; history and enabled recovery retain their policies. |
| Export conversion | EXPC-001, EXPC-002, EXPC-003, EXPC-004, EXPC-005, EXPC-008, EXPC-009 | Direction selection, exact preview and apply retain live and local identity. |
| Conversion refusal and recovery | EXPC-006, EXPC-007, EXPC-010, JOUR-001, UNDO-001, ROLL-001, ROLL-002 | Unsafe or stale plans refuse; history and enabled recovery keep their policies. |
| Declaration movement | MDEC-001, MDEC-002, MDEC-003, MDEC-004, MDEC-005, MDEC-011, MDEC-012 | Selection, exact preview and application preserve declaration and consumer identity. |
| Embedded module references | MDEC-017, MDEC-018, MDEC-019, MDEC-013 | Literal references preserve module identity, lazy execution and type-only meaning; unsupported or stale proof refuses. |
| Explicit declaration groups | MDEC-020, MDEC-021, MDEC-022, MDEC-023 | Exact closure, explicit selection, reviewed exposure and atomic movement preserve source access and runtime behavior. |
| Movement refusal and recovery | [Details](docs/requirements-details.md#movement-lifecycle) | Scoped refusal, freshness, history, guarded undo and enabled restoration retain existing policies. |
| LIFE-NA-004 — Concurrency winner and loser outcomes | N/A — batch application is sequential and the journal is not a cross-process transaction log | Decision: DR-004, DR-006 |
| Selected source scope | NAM-009, FIND-001 | Explicit MCP inputs retain the same scope through planning and execution. |
| Inline and subpath exit | MOVE-006, MOVE-007, MOVE-008, INLN-001, INLN-002 | Applied and preview results preserve binding identity and declared package boundaries. |
| Conflict and exception recovery | INLN-003, ROLL-002, ROLL-003, ROLL-004 | Refusal precedes writes; enabled restoration waits for pending writes to settle. |
| Export provenance observation | EXPT-001, EXPT-002, EXPT-003 | Literal metadata describes authored re-exports without changing membership. |
| Statement extraction | [Details](docs/requirements-details.md#statement-extraction-lifecycle) | Selection, preview, apply, refusal and recovery retain existing policies. |
| Signature changes | [Details](docs/requirements-details.md#signature-change-lifecycle) | Mapping, complete call coverage, preview, apply and recovery retain existing policies. |
| Parameter introduction | [Details](docs/requirements-details.md#parameter-introduction-lifecycle) | Exact selection, complete calls, preview, apply, refusal and recovery retain existing policies. |
| Type extraction | [Details](docs/requirements-details.md#type-extraction-lifecycle) | Exact selection, typed preview, apply, refusal and recovery retain existing policies. |
| Constant extraction | [Details](docs/requirements-details.md#constant-extraction-lifecycle) | Exact selection, preview, apply, refusal and recovery retain existing policies. |
| Declaration deletion | [Details](docs/requirements-details.md#declaration-deletion-lifecycle) | Explicit selection, preview, apply, refusal and recovery retain existing policies. |
| Directory relocation | [Details](docs/requirements-details.md#directory-relocation-lifecycle) | Complete tree planning, preview, apply, refusal, recovery and undo form one operation. |
| Private member rename | [Details](docs/requirements-details.md#private-member-rename-lifecycle) | Position selection, exact preview, apply, refusal, recovery and undo retain existing policies. |
| Local constant inlining | [Details](docs/requirements-details.md#local-constant-inlining-lifecycle) | Selection, exact preview, apply, refusal, recovery and undo retain existing policies. |
| Class interface extraction | [Details](docs/requirements-details.md#class-interface-extraction-lifecycle) | Selection, preview, apply, refusal, recovery and undo retain existing policies. |
| Workspace reports and fixes | [Details](docs/requirements-details.md#workspace-hygiene-lifecycle) | Report scope, preview, refusal, verified mock changes and recovery share DR-010. |

## Cross-Cutting Applicability

| Concern | Applicability | Scenario IDs | Reason or decision |
|---|---|---|---|
| Accessibility and keyboard or assistive-technology equivalence | N/A | — | Text CLI and structured API only; no graphical interaction in baseline; DR-002; XC-NA-001. |
| Localisation, time, and timezone | N/A | — | No locale-sensitive display or time-driven transition; journal timestamps are machine-readable operation metadata; DR-002, DR-006; XC-NA-002. |
| Privacy, consent, and trust boundaries | APPLIES | [Details](docs/requirements-details.md#concern-3) | [Details](docs/requirements-details.md#concern-3) |
| Security, session expiry or revocation, and abuse | APPLIES | TRNS-003 | Transform configs execute with host process privileges, so the consumer is warned before execution; SRC-009, DR-003. |
| Audit and accountability | APPLIES | JOUR-001, JOUR-003, JOUR-004, JOUR-005, MDEC-014 | Opt-in history records retained changes and reports recording failures; SRC-011, SRC-040; DR-006, DR-012. |
| Notifications and communication preferences | N/A | — | No notification channel or preference model; DR-002; XC-NA-005. |
| Search and discovery | APPLIES | [Details](docs/requirements-details.md#search-and-discovery) | [Details](docs/requirements-details.md#search-and-discovery) |
| Empty and first-run states | APPLIES | [Details](docs/requirements-details.md#empty-and-first-run-states) | [Details](docs/requirements-details.md#empty-and-first-run-states) |
| Limits, quotas, and upgrade or denial behavior | APPLIES | JOUR-002 | Local operation history has a fixed retention limit without a plan or upgrade model; DR-006. |
| Errors, degraded states, retry, and recovery | APPLIES | [Details](docs/requirements-details.md#concern-10) | [Details](docs/requirements-details.md#concern-10) |
| Persistence, interruption, and re-entry | APPLIES | JOUR-001, UNDO-001, UNDO-002, MOVE-005, TIDY-002, ROLL-001, BATCH-008 | [Details](docs/requirements-details.md#concern-11) |
| Data lifecycle, retention, deletion, and export | APPLIES | JOUR-002 | Operation history retains only the newest 20 entries; SRC-011, DR-006. |
| Analytics and telemetry | N/A | — | No analytics or telemetry surface in baseline; DR-002; XC-NA-008. |
| Performance, freshness, and stale-data behavior | APPLIES | [Details](docs/requirements-details.md#concern-14) | [Details](docs/requirements-details.md#concern-14) |
| Media alternatives, captions, transcripts, and reduced motion | N/A | — | No media or motion surface; DR-002; XC-NA-009. |

## Feature: Safe Refactor Mutation and Rollback

### MOVE-001 — Operator — Move a module with its importers

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-007

**Given** an Operator selects an existing module and an available destination in one project
**When** the Operator applies the move
**Then** the module exists at the destination
**And** affected importers reference the destination

### MOVE-002 — Operator — Fail a move when an importer cannot be written

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P0 | **Fidelity:** VERIFIED | **Sources:** SRC-001

**Given** a module move requires an importer or barrel file that cannot be written
**When** the Operator applies the move
**Then** the move result reports failure
**And** the write error is classified as fatal

### MOVE-003 — Operator — Keep analysis warnings distinct from write failures

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-001

**Given** move analysis produces a recoverable warning without a write failure
**When** the Operator applies the move
**Then** the result identifies the warning as recoverable
**And** the warning alone does not make the move fail

### MOVE-004 — Operator — Move a module consumed through import-equals

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-017

**Given** an existing module is consumed through an external import-equals declaration
**When** the Operator applies a move to that module
**Then** the import-equals module specifier references the destination

### MOVE-005 — Operator — Stage a successful module move in Git

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-019

**Given** an Operator selects a tracked module and an available destination in one Git worktree
**When** the Operator applies the move
**Then** Git records the source and destination as one staged rename
**And** unrelated working-tree changes remain unstaged

### REN-001 — Operator — Rename an identifier exported with export-equals

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-017

**Given** a module exposes an identifier through an export-equals assignment
**When** the Operator renames that exported identifier
**Then** its declaration and export-equals assignment use the new identifier

### TIDY-001 — Operator — Report changes left applied when rollback is disabled

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P0 | **Fidelity:** VERIFIED | **Sources:** SRC-002

**Given** an Operator forces tidy fixes on a dirty worktree where rollback is disabled
**When** closing verification fails
**Then** the result says that verification failed and changes remain applied
**And** the result does not claim that rollback occurred

### TIDY-002 — Operator — Roll back when closing verification throws

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P0 | **Fidelity:** VERIFIED | **Sources:** SRC-002, SRC-003

**Given** tidy fixes have an enabled rollback checkpoint
**When** closing verification throws instead of returning diagnostics
**Then** the pre-run files are restored
**And** the result reports verification failure and rollback

### ROLL-001 — Operator — Restore content and remove files created by a failed refactor

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-003

**Given** a refactor checkpoint covers existing files and destinations that do not yet exist
**When** the refactor restores that checkpoint after failure
**Then** existing files contain their pre-run content
**And** files created after the checkpoint are absent

## Feature: Lexical Binding Rename

### REN-002 — Refactor Consumer — Rename one position-selected lexical binding

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-043

**Given** a position identifies one supported local variable, destructured binding, parameter, or non-exported function, class, or type in the selected project
**When** a Refactor Consumer applies a valid rename to that binding
**Then** the binding and its resolved references use the new name
**And** distinct or shadowed bindings retain their names

### REN-003 — Refactor Consumer — Preserve property keys during a lexical rename

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-043

**Given** a selected lexical binding occurs in shorthand object or destructuring syntax alongside unrelated names and text
**When** a Refactor Consumer applies a rename to that binding
**Then** the existing property keys are preserved through explicit binding names where needed
**And** unrelated properties, labels, comments, and strings remain unchanged

### REN-004 — Refactor Consumer — Refuse an unsafe lexical rename before writing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-043

**Given** a lexical target is unresolved, ambiguous, or unsupported, or its requested name would be invalid, capture another binding, duplicate a binding, or overlap edits
**When** a Refactor Consumer requests that position-selected rename, including with force
**Then** the result returns a specific structured refusal
**And** project files and applied operation history remain unchanged

### REN-005 — Refactor Consumer — Preview exact lexical rename edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-043

**Given** a position identifies a supported lexical binding with a valid new name
**When** a Refactor Consumer previews its rename
**Then** the result contains the exact planned edits for that binding and its references
**And** project files and operation history remain unchanged

### REN-006 — Refactor Consumer — Treat an unchanged lexical name as a no-op

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-043

**Given** a supported position-selected binding already has the requested new name
**When** a Refactor Consumer requests its rename
**Then** the result succeeds with no edits
**And** project files and operation history remain unchanged

### REN-007 — Refactor Consumer — Retain exported-name rename as the default

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-043, SRC-044

**Given** a Refactor Consumer supplies the existing file, old name, and new name without a position selector or propagation opt-in
**When** the consumer requests the rename through the CLI, MCP, or library
**Then** the existing exported-name rename behavior remains available
**And** consumer-local aliases retain their existing default preservation behavior

## Feature: Export Rename Propagation

### REN-008 — Refactor Consumer — Propagate a named export through unaliased consumers

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** one named export has completely resolved supported consumers within the selected project's declared source files
**When** a Refactor Consumer applies a valid rename with propagation enabled
**Then** its declaration, unaliased imports and references, and unaliased named re-export chains use the new name, including imported bindings passed through local export lists
**And** type-only and mixed type/value semantics are preserved
**And** distinct bindings, property keys, comments and strings remain unchanged

### REN-009 — Refactor Consumer — Preserve deliberate consumer aliases during propagation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** a supported consumer imports or re-exports the selected name with an explicit alias, including an alias with the same spelling
**When** a Refactor Consumer propagates the source export rename
**Then** the underlying imported name changes while the deliberate local or public alias retains its name
**And** references and downstream consumers of that preserved alias retain their names

### REN-010 — Refactor Consumer — Rename an aliased root export without renaming its private binding

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** the selected source exposes a local binding under an explicit public export alias
**When** a Refactor Consumer propagates a rename of that public export
**Then** the public export and its supported unaliased consumer chain use the new name
**And** the source's private binding and its local references retain their names

### REN-011 — Refactor Consumer — Refuse incomplete or unsupported propagation coverage

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** a propagation target or scope is unsupported, or a required consumer edge is unresolved, unsupported, malformed, skipped or outside the selected project
**When** a Refactor Consumer requests propagation, including with force
**Then** the entire operation refuses with the concrete file and coverage or scope reason
**And** project files and applied operation history remain unchanged

### REN-012 — Refactor Consumer — Refuse a semantically unsafe propagated name

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** a propagated name is invalid, captures another binding, duplicates a binding or public export, or requires overlapping edits
**When** a Refactor Consumer requests propagation, including with force
**Then** the entire operation returns a structured semantic refusal before writing
**And** project files and applied operation history remain unchanged

### REN-013 — Refactor Consumer — Preview the complete propagation edit set

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** a supported export rename has a complete safe propagation plan
**When** a Refactor Consumer previews the propagation through the CLI, MCP or library
**Then** the result identifies every affected file and symbol with the exact planned edits
**And** project files and operation history remain unchanged

### REN-014 — API Consumer — Default an MCP propagation request to preview

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** an API Consumer supplies a supported propagated export rename to MCP without an explicit execution mode
**When** the consumer invokes the rename tool
**Then** the result reports the exact propagation preview
**And** project files and operation history remain unchanged

### REN-015 — Refactor Consumer — Treat an unchanged propagated export name as a no-op

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** a supported export selected for propagation already has the requested new name
**When** a Refactor Consumer requests its propagated rename
**Then** the result succeeds with no edits
**And** project files and operation history remain unchanged

### REN-016 — Refactor Consumer — Refuse stale propagation inputs before writing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-044

**Given** any source file required by a propagation plan has changed or disappeared since planning
**When** a Refactor Consumer applies that plan
**Then** the entire operation refuses before its first write and identifies the stale file
**And** existing file contents and applied operation history remain unchanged

## Feature: Operation Journal and User-Initiated Undo

### JOUR-001 — Refactor Consumer — Record a successful mutation for later undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** a Refactor Consumer uses the CLI, MCP, or library surface to apply a move, rename, alias normalization, or tidy fix in a clean project
**When** the consumer enables operation journaling for the successful mutation
**Then** one local journal entry identifies the command, supplied arguments, and timestamp
**And** the entry records the files changed by that mutation

### JOUR-002 — Refactor Consumer — Retain a bounded operation history

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** a project's operation journal already contains 20 retained entries
**When** a Refactor Consumer completes another journaled mutation
**Then** the journal retains the newest 20 entries
**And** the oldest retained entry is removed

### JOUR-003 — Refactor Consumer — Retain undo history after move verification fails

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-040

**Given** a Refactor Consumer enables journaling for a plain move in a clean Git project
**When** the move applies changes but verification finds new errors or cannot complete
**Then** the failed result preserves the verification diagnostics and identifies an undo entry for the retained changes
**And** the entry records the original file and Git index baseline without claiming verification succeeded

### JOUR-004 — Refactor Consumer — Report journal failure alongside failed verification

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-040

**Given** a journaled plain move remains applied after failed or incomplete verification and its journal cannot be persisted
**When** a Refactor Consumer receives the move result
**Then** the failed result includes both the verification diagnostics and the journal failure
**And** the result claims no newly recorded undo entry

### JOUR-005 — Refactor Consumer — Record a successful extraction for later undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-041

**Given** a Refactor Consumer enables journaling for component or common-function extraction in a clean Git project
**When** the extraction succeeds and changes files
**Then** the result identifies one undo entry covering every modified and created file
**And** the entry distinguishes files that existed before extraction from newly created files

### JOUR-006 — Refactor Consumer — Refuse extraction without a recoverable journal baseline

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-041

**Given** an extraction journal has no Git repository or targets an outside path, nested repository, symlink, or ignored untracked file
**When** a Refactor Consumer applies that extraction with journaling enabled
**Then** the extraction refuses before changing any file
**And** the refusal identifies the unavailable recovery boundary

### EXTR-001 — Refactor Consumer — Preview the exact extraction writes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-041

**Given** a Refactor Consumer selects a supported component or common-function extraction
**When** the consumer previews the extraction
**Then** the result describes the exact planned changes to existing and new files
**And** project files and operation history remain unchanged

### EXTR-002 — Refactor Consumer — Extract JSX that uses parent hook values

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-042

**Given** selected JSX reads parent useState values or setters, useMemo results, or useCallback functions
**When** a Refactor Consumer extracts that JSX into a child component
**Then** the child receives only the referenced parent values as typed props
**And** the original hook calls remain byte-for-byte unchanged and in the same order in the parent
**And** passed setters and callbacks retain their original parent state ownership

### EXTR-003 — Refactor Consumer — Preserve hook-value symbol and type identity

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-042

**Given** selected JSX uses parent hook values alongside shadowed bindings and imported types
**When** a Refactor Consumer extracts that JSX into a child component
**Then** captured props identify the same symbols referenced by the selected JSX
**And** required imported types remain resolvable without introducing implicit any
**And** bindings declared within the selected JSX remain local to it

### EXTR-004 — Refactor Consumer — Refuse extraction that moves a hook call

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-042

**Given** selected JSX contains a hook invocation that extraction would move out of its original context
**When** a Refactor Consumer requests extraction of that JSX
**Then** extraction refuses with a reason identifying the hook invocation
**And** project files and operation history remain unchanged

### EXTR-005 — Refactor Consumer — Retain a module-local helper in extracted JSX

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-064

**Given** selected JSX calls a helper defined in the same module outside the selected subtree
**When** a Refactor Consumer extracts that JSX into a child component
**Then** the child calls the original helper with the same input
**And** the extracted component typechecks and renders the same result

### UNDO-001 — Refactor Consumer — Restore the latest journaled operation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** the latest applied journal entry still matches the files changed by its operation
**When** a Refactor Consumer applies undo without an operation identifier
**Then** those files return to their recorded pre-operation state
**And** a post-undo TypeScript verification runs

### UNDO-002 — Refactor Consumer — Restore a named journaled operation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** a retained journal entry identifies an applied operation whose affected files still match its recorded state
**When** a Refactor Consumer applies undo with that entry's identifier
**Then** the named operation's files return to their recorded pre-operation state

### UNDO-003 — Refactor Consumer — Preview an undo without changing files

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** an applied journal entry is available to undo
**When** a Refactor Consumer previews that undo
**Then** the result identifies the files that would be restored
**And** project files and journal state remain unchanged

### UNDO-004 — Refactor Consumer — Refuse undo over later or unrelated work

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** project files contain unrelated changes or an affected file no longer matches the selected journal entry
**When** a Refactor Consumer requests undo without forcing it
**Then** the undo is refused with the conflicting files identified
**And** no project file is restored

### UNDO-005 — Refactor Consumer — Refuse undo when no applied entry is available

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-011

**Given** no matching applied journal entry exists
**When** a Refactor Consumer requests undo
**Then** the undo is refused without changing project files

## Feature: Project-Wide Defaults

### CFG-001 — Operator — Discover the nearest project configuration

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-004, SRC-007

**Given** a nested project directory has a supported configuration in an ancestor
**When** the Operator invokes a configuration-aware command from the nested directory
**Then** the nearest supported configuration is selected
**And** path-valued defaults resolve from that configuration's directory

### CFG-002 — Operator — Prefer command defaults over global defaults

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-004, SRC-007

**Given** project configuration defines different global and command-specific values for one option
**When** the Operator invokes that command without an explicit value
**Then** the command-specific value is used

### CFG-003 — Operator — Prefer explicit values over project defaults

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-004, SRC-007

**Given** project configuration supplies a default for a command option
**When** the Operator invokes the command with an explicit value for that option
**Then** the explicit value is used

### CFG-004 — Operator — Reject invalid project configuration before work

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-004

**Given** the selected project configuration contains an unsupported value or shape
**When** the Operator invokes a configuration-aware command
**Then** the command fails before refactoring work begins
**And** the error identifies the configuration source

### CFG-005 — Operator — Inspect resolved project configuration

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-004, SRC-007

**Given** a project has global and command-specific defaults
**When** the Operator runs project discovery
**Then** the output identifies the selected configuration
**And** the output shows the resolved global and per-command values

### CFG-006 — Operator — Use built-in behavior when configuration is absent

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-004, SRC-007

**Given** no supported project configuration exists in the working directory or its ancestors
**When** the Operator invokes a configuration-aware command without explicit overrides
**Then** the command uses its built-in behavior

## Feature: Transform Configuration and Import Preference

### TRNS-001 — Operator — Honor an explicit alias preference after transform

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-005

**Given** a transformed moved module can reference a dependency through a configured alias
**When** the Operator applies the transform move with alias preference
**Then** the moved module uses the matching alias import

### TRNS-002 — Operator — Preserve the relative transform default when preference is omitted

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-005

**Given** a transform move needs to normalize an import in the moved module
**When** the Operator applies the move without an import preference
**Then** the moved module uses a relative import

### TRNS-003 — Transform Config Consumer — Warn before executing a transform config

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-009

**Given** a Transform Config Consumer selects an existing JavaScript transform config
**When** resect loads the config for a transform move
**Then** standard error identifies the resolved config path before the config is executed

## Feature: Rewritten Specifier Extension Policy

### EXTN-001 — Operator — Preserve each importer's extension convention by default

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-024

**Given** an Operator moves or re-aliases a module without selecting an extension policy
**When** resect rewrites an affected import specifier
**Then** the rewritten specifier keeps the extension convention of the specifier it replaced

### EXTN-002 — Operator — Emit the target's real extension on request

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-024

**Given** an Operator moves or re-aliases a module with the explicit extension policy selected
**When** resect rewrites an affected import specifier to a relative path
**Then** the rewritten specifier carries the target file's real extension

### EXTN-003 — Operator — Keep extension policy independent of specifier style

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-024

**Given** an Operator selects both an import-specifier style and an extension policy
**When** resect rewrites an affected import specifier
**Then** the specifier style follows the selected preference and the extension follows the selected policy
**And** a specifier emitted as a configured alias is unchanged by the extension policy

### EXTN-004 — Operator — Warn when explicit extensions cannot compile

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-024

**Given** an Operator selects the explicit extension policy for a project that does not permit TypeScript-extension imports
**When** resect prepares the rewrite
**Then** standard error reports the unsupported configuration before any file is written

### EXTN-005 — Operator — Reject an unknown extension policy

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-024

**Given** an Operator supplies an extension policy outside the accepted set
**When** resect validates the requested command options
**Then** the command fails without moving files or rewriting specifiers

## Feature: Shared-Context Batch Move

### BATCH-001 — Operator — Preview every valid batch move without writing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-006, SRC-007

**Given** a manifest contains a non-empty sequence of valid source and target pairs
**When** the Operator previews the batch
**Then** every move has a proposed result
**And** the project files remain unchanged

### BATCH-002 — Operator — Apply a batch within one shared verification boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-006

**Given** a manifest contains valid moves in a clean project
**When** the Operator applies the batch
**Then** the moves are attempted in manifest order
**And** worktree cleanliness is checked once before batch writes
**And** one closing verification result covers the batch

### BATCH-003 — Operator — Let a later move see earlier importer edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-006

**Given** a later batch source imports a module moved earlier in the same batch
**When** the Operator applies the batch
**Then** the later move uses the importer content produced by the earlier move

### BATCH-004 — Operator — Report partial batch failure and exit unsuccessfully

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P0 | **Fidelity:** VERIFIED | **Sources:** SRC-006

**Given** a batch contains an independent move that fails after another move succeeds
**When** the Operator applies the batch
**Then** the result identifies the applied and failed moves
**And** the batch reports failure

### BATCH-005 — Operator — Reject a malformed batch manifest before writing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-006

**Given** a batch manifest is empty, malformed, or contains an invalid move entry
**When** the Operator submits the manifest
**Then** the command reports the manifest problem before project files are written

### BATCH-006 — API Consumer — Preview MCP batch moves by default

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-006, SRC-007

**Given** an API Consumer sends a valid batch to the MCP move tool without a dry-run value
**When** the MCP move tool handles the request
**Then** the result is a structured preview
**And** the project files remain unchanged

### BATCH-007 — API Consumer — Reject invalid structured batch input

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-006

**Given** an API Consumer supplies an empty batch or an entry without a source or target
**When** the consumer calls the batch move surface
**Then** the request is rejected before project files are written

### BATCH-008 — Operator — Stage every successful Git batch move

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-019

**Given** a manifest contains tracked modules and available destinations in one Git worktree
**When** the Operator applies the batch
**Then** Git records every successful source and destination pair as a staged rename

## Feature: Explicit Filename Casing

### NAM-001 — Naming Consumer — Audit every filename against an explicit target casing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-010

**Given** a Naming Consumer selects one supported target casing for a project containing matching and mismatched filenames
**When** the consumer audits naming through the CLI, MCP, or library surface
**Then** every non-conventional filename that does not normalize to the target casing is reported regardless of directory majority
**And** each finding suggests the filename in the selected target casing

### NAM-002 — Operator — Apply explicit filename casing safely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-010

**Given** an Operator has target-casing findings in a project with importers
**When** the Operator applies the naming fix
**Then** each flagged file moves to its suggested target-casing filename
**And** affected importers reference the renamed files
**And** a case-only filename change completes through the filesystem-safe rename path

### NAM-003 — Naming Consumer — Ignore majority threshold with explicit target casing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-010

**Given** a Naming Consumer supplies both an explicit target casing and a majority threshold
**When** the consumer audits naming
**Then** the target casing determines the findings
**And** the result warns that the majority threshold was ignored

### NAM-004 — Naming Consumer — Exclude valid framework-convention filenames from casing findings

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-014

**Given** a valid Next.js routing or metadata code filename in its documented App Router location and a same-stem ordinary file elsewhere
**When** a Naming Consumer audits naming through a human-readable or structured surface
**Then** the valid framework-convention filename is absent from casing findings
**And** the ordinary file remains eligible for a casing finding

### NAM-005 — Operator — Prevent no-op and framework-convention rename attempts

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-010, SRC-014

**Given** a project contains a no-op candidate, a valid framework-convention filename, and an actionable casing mismatch
**When** the Operator requests a naming fix
**Then** no no-op or framework-convention rename is attempted
**And** the actionable mismatch remains available to plan or apply

### NAM-006 — Naming Consumer — Infer a directory convention only from filenames that express one

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-025

**Given** a directory whose filenames are mostly single words that satisfy several casing conventions at once
**When** a Naming Consumer audits naming without an explicit target casing
**Then** no casing finding is reported for that directory
**And** a filename that satisfies several conventions at once is never reported as violating one

### NAM-007 — Naming Consumer — Report the sample a directory convention was inferred from

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-025

**Given** a Naming Consumer audits a directory with a genuine filename convention
**When** a casing finding is reported
**Then** the finding states how many sibling filenames the convention was inferred from
**And** that count excludes filenames that express no convention

### NAM-008 — Operator — Exclude deliberately prefixed filenames from casing findings

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-025

**Given** a directory contains a filename whose leading underscore marks it for tooling rather than expressing a casing choice
**When** a Naming Consumer audits naming without an explicit target casing
**Then** that filename is excluded from casing findings

## Feature: Source-Focused Audit Metrics

### AUDIT-001 — Operator — Exclude configured build output from source metrics

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-008

**Given** a workspace has independent source and output directories and includes an authored declaration
**When** the Operator audits the workspace
**Then** generated JavaScript, declarations, and source maps under each configured output directory are absent from source metrics
**And** the authored declaration remains in source metrics

### AUDIT-002 — Operator — Attribute a generated import target to one source counterpart

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-008

**Given** an import resolves to generated output with exactly one corresponding authored source
**When** the Operator audits the project
**Then** the dependency relationship is attributed to that authored source

### AUDIT-003 — Operator — Avoid an ambiguous generated import mapping

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-008

**Given** an import resolves to generated output with multiple possible authored source counterparts
**When** the Operator audits the project
**Then** no dependency relationship is attributed to an arbitrary source counterpart

### AUDIT-004 — API Consumer — Inspect generated-output exclusions

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-008

**Given** an audit graph contains files under a configured output directory
**When** an API Consumer requests structured audit results
**Then** each excluded generated file identifies its project and output boundary
**And** an unambiguous authored source counterpart is identified when available

### AUDIT-005 — Operator — Exclude version-control-ignored files from architecture analysis

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-026

**Given** a project whose analysed scope contains files excluded from version control
**When** an Operator audits module health
**Then** those files contribute no module, dependency, or coupling metric

### AUDIT-006 — Operator — Learn why analysed files were excluded as non-source

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-026

**Given** an audit excludes files as non-source
**When** the Operator reads the audit result
**Then** the result reports how many files were excluded, the location holding most of them, and why they were judged non-source

### AUDIT-007 — Operator — Audit ignored output on request

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-026

**Given** an Operator deliberately wants version-control-ignored files analysed
**When** the Operator audits module health with the ignored-file option enabled
**Then** those files are analysed and no non-source exclusion is reported

### AUDIT-008 — Operator — Analyse every file when version-control status is unavailable

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-026

**Given** a project whose version-control status cannot be established
**When** an Operator audits module health
**Then** every analysed file is retained
**And** no non-source exclusion is reported

### AUDIT-009 — Analysis Consumer — Exclude version-control-ignored files from every architecture report

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-026

**Given** a project whose analysed scope contains files excluded from version control
**When** an Analysis Consumer requests dead-export, barrel, duplication, or filename-convention results
**Then** those files contribute no finding and no evidence to any of those results

### AUDIT-010 — Analysis Consumer — Keep an ignored consumer from concealing a dead export

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-026

**Given** an export whose only consumer is a file excluded from version control
**When** an Analysis Consumer requests dead-export results
**Then** the export is reported as dead

## Feature: Source Analysis Scope and Public API Safety

### ANLY-001 — Analysis Consumer — Exclude Next-generated type artifacts from source analysis

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-012

**Given** a project contains Next-generated type artifacts under its default or configured output directory and an authored declaration elsewhere
**When** an Analysis Consumer runs a supported read-only source analysis
**Then** the framework-generated artifacts are absent from audit, naming, and unused findings
**And** the authored declaration remains analyzable

### ANLY-002 — Analysis Consumer — Inspect framework-generated exclusions

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-012

**Given** a supported read-only source analysis excludes framework-generated artifacts
**When** the Analysis Consumer receives the result
**Then** the result reports the number of excluded artifacts
**And** a warning explains that framework-generated TypeScript was excluded
**And** a machine-readable result identifies the excluded paths

### ANLY-003 — Analysis Consumer — Protect framework convention entrypoints from delete advice

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-015

**Given** a recognized App Router entrypoint in a valid location and an ordinary same-stem module elsewhere
**When** an Analysis Consumer runs analyze or unused source analysis
**Then** the framework entrypoint is absent from unused-export, orphan-file, and delete verdicts
**And** the ordinary module remains analyzable

### ANLY-004 — Analysis Consumer — Configure an external entrypoint convention

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-015

**Given** an authored source file matches a caller-configured entrypoint glob
**When** an Analysis Consumer invokes the CLI, MCP, or library analysis surface with that convention
**Then** the file is treated as externally consumed rather than unused or deletable
**And** machine-readable results identify the assumed or excluded entrypoint consistently across surfaces

### ANLY-005 — Analysis Consumer — Protect package public API exports from delete advice

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-020

**Given** a package manifest exposes root and subpath entrypoints through `main`, `module`, or `exports`, including an aliased re-export beside a private export
**When** an Analysis Consumer runs analyze or unused source analysis without a visible external importer
**Then** exports reachable from those entrypoints are identified as package public API and absent from delete and orphan-file verdicts
**And** a private sibling that is not reachable from an entrypoint remains eligible for an unused verdict
**And** a `bin`-only target confers no package public API

### ANLY-006 — Analysis Consumer — Withhold destructive advice when package entrypoint tracing is incomplete

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-020

**Given** a package manifest declares a source entrypoint pattern that analysis cannot resolve or scan completely
**When** an Analysis Consumer runs analyze or unused source analysis through a supported CLI, MCP, or library surface
**Then** external usage is identified as unknown instead of unused or deletable
**And** the result explains that package entrypoint tracing is incomplete

### ANLY-007 — Analysis Consumer — Treat an existing stylesheet import as a resolvable asset

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-021

**Given** a source file imports an existing stylesheet by a relative or alias-resolved specifier
**When** an Analysis Consumer runs a supported graph-backed analysis
**Then** the stylesheet import is absent from unresolvable-import warnings
**And** the stylesheet is absent from the TypeScript dependency graph

### ANLY-008 — Analysis Consumer — Report a missing relative stylesheet

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-021

**Given** a source file imports a relative stylesheet that does not exist on disk
**When** an Analysis Consumer runs a supported graph-backed analysis
**Then** the missing stylesheet is reported as an unresolvable import

### ANLY-009 — Analysis Consumer — Classify a bare package stylesheet as external

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-021

**Given** a source file imports a stylesheet from a bare package specifier
**When** an Analysis Consumer runs a supported graph-backed analysis
**Then** the stylesheet import is classified as an external dependency rather than a missing module

### ANLY-010 — Analysis Consumer — Surface a transitively dead export chain

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-022

**Given** an exported symbol is imported only by modules unreachable from every live entrypoint
**When** an Analysis Consumer runs unused source analysis
**Then** the export is identified as transitively dead with the dead importers and the order they must be removed in
**And** exports already identified as directly dead or internal-only keep their existing classification

### ANLY-011 — Analysis Consumer — Keep a dependency shared with a live entrypoint live

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-022

**Given** an exported symbol is imported by both an unreachable module and a live entrypoint
**When** an Analysis Consumer runs unused source analysis
**Then** the export is absent from transitively dead findings

### ANLY-012 — Analysis Consumer — Report an unreachable import cycle

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-022

**Given** two modules import each other and neither is reachable from a live entrypoint
**When** an Analysis Consumer runs unused source analysis
**Then** the analysis completes and both modules' exports are identified as transitively dead

### ANLY-013 — Analysis Consumer — Keep a package binary's module tree live without publishing it

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-027

**Given** a package manifest declares a `bin` target, in string or object form, whose executable is a shim outside the analysed program
**When** an Analysis Consumer runs analyze or unused source analysis
**Then** modules reached from that target are absent from dead and transitively dead findings
**And** the target is identified as a package binary rather than a module referenced by nothing
**And** an unimported export inside that tree remains eligible for an unused verdict

### ANLY-014 — Analysis Consumer — Withhold destructive advice when a bin target cannot be resolved

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-027

**Given** a package manifest declares a `bin` target that analysis cannot resolve to a file
**When** an Analysis Consumer runs analyze or unused source analysis
**Then** external usage is identified as unknown instead of unused or deletable

## Feature: Framework-Aware Barrel Analysis

### BARL-001 — Analysis Consumer — Scope unused findings around framework metadata entrypoints

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-013

**Given** a zero-consumer re-export barrel uses a recognized framework metadata filename in a valid App Router tree and an ordinary zero-consumer barrel uses the same basename elsewhere
**When** an Analysis Consumer runs barrel analysis through a supported CLI, MCP, or library surface
**Then** the framework metadata entrypoint is absent from unused-barrel findings
**And** the ordinary barrel remains in unused-barrel findings

### BARL-002 — Analysis Consumer — Preserve framework metadata barrels in structural inventory

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-013

**Given** a re-export barrel uses a recognized framework metadata filename in a valid App Router tree
**When** an Analysis Consumer runs barrel analysis through a supported CLI, MCP, or library surface
**Then** the framework metadata entrypoint remains in the general barrel inventory

## Feature: CLI Stream Lifecycle

### CLI-001 — Operator — End an intentionally shortened stdout pipeline quietly

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-016

**Given** an Operator runs a human-readable or JSON CLI command through a downstream consumer that needs only an output prefix
**When** the downstream consumer closes stdout after receiving that prefix
**Then** the resect process exits successfully
**And** no broken-pipe diagnostic is written to stderr

### CLI-002 — Operator — Preserve unexpected stream failures

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-016

**Given** an Operator invokes a CLI command whose stdout or stderr stream encounters an unexpected error
**When** the stream error occurs
**Then** the resect process exits unsuccessfully
**And** the stream diagnostic remains visible

## Feature: CLI Scan Progress

### CLI-003 — Operator — Observe progress during an interactive file scan

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-018

**Given** an Operator runs audit, unused, or tidy in human-readable mode with stderr attached to an interactive terminal
**When** resect scans the project files
**Then** a throttled completed-files counter is written only to stderr
**And** the final counter ends with completion before the report continues

### CLI-004 — Operator — Keep JSON scans progress-free

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-018

**Given** an Operator runs audit, unused, or tidy with JSON output
**When** resect scans the project files
**Then** no progress counter is written to stderr
**And** stdout contains the same JSON report produced without progress reporting

### CLI-005 — Operator — Keep non-interactive scans progress-free

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-018

**Given** an Operator runs audit, unused, or tidy with stderr detached from an interactive terminal
**When** resect scans the project files
**Then** no progress counter is written to stderr

## Feature: Machine-Readable Analysis Output

### CLI-006 — Operator — Request machine-readable analysis output

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-023

**Given** an Operator runs find, analyze, analyze-impact, or discover with the machine-readable output option
**When** the command completes
**Then** standard output carries exactly one machine-readable report document and no human report

### CLI-007 — Operator — Keep the default analysis report human-readable

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-023

**Given** an Operator runs find, analyze, analyze-impact, or discover without the machine-readable output option
**When** the command completes
**Then** the human report is unchanged

## Feature: Duplicate Declaration Detection

### SIM-001 — Analysis Consumer — Report genuinely duplicated declarations

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-028

**Given** two declarations of any size share both their structure and their member names
**When** an Analysis Consumer runs similarity analysis
**Then** they are reported together as an exact duplicate

### SIM-002 — Analysis Consumer — Withhold a duplicate verdict from a shared shape alone

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-028

**Given** two declarations share a structural shape but differ in member count and in most member names
**When** an Analysis Consumer runs similarity analysis at the default threshold
**Then** they are absent from the reported groups

### SIM-003 — Analysis Consumer — Describe a verdict by the evidence that produced it

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-028

**Given** a group scores perfectly through structural resemblance rather than identical normalized bodies
**When** an Analysis Consumer runs similarity analysis
**Then** the group is reported as a high similarity rather than an exact duplicate

## Feature: Declared Package Subpaths

### MOVE-006 — Refactor Consumer — Route a moved export through its declared folder barrel

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-037, SRC-039

**Given** a destination folder has a barrel targeted by a declared package subpath export
**When** a Refactor Consumer moves a non-test exported module into that folder
**Then** the destination folder barrel re-exports the moved symbol
**And** affected direct and source-barrel consumers use the declared subpath
**And** the package root gains no unrelated export

### MOVE-007 — Refactor Consumer — Preserve valid imports within the destination package

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-036

**Given** a moved module imports another exported subpath barrel of its destination package
**When** a Refactor Consumer applies the move
**Then** the rewritten import resolves under the destination package configuration
**And** the import uses a relative path or a declared package export without inventing an unexported index subpath
**And** its imported symbol and local binding are preserved

### MOVE-008 — Refactor Consumer — Keep moved tests out of automatic barrel exports

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-039

**Given** a module's source or destination is in a `__tests__` directory or has a `*.test.*` or `*.spec.*` filename
**When** a Refactor Consumer previews or applies a single or batch move of that module
**Then** no new destination-barrel export for that module appears in the planned or applied changes
**And** existing explicit package file and subpath exports are preserved

## Feature: Cross-Package Module Moves

### MOVE-009 — Refactor Consumer — Preview a move into a multiline barrel

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-060

**Given** the destination barrel contains a named re-export spanning several lines
**When** a Refactor Consumer previews a cross-package move that adds a wildcard export to that barrel
**Then** the preview places the new export in its own top-level statement after the complete named re-export
**And** the existing re-export stays intact

### MOVE-010 — Refactor Consumer — Preserve named exports when publishing a moved module

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-060

**Given** the destination barrel exposes two names through one multiline re-export
**When** a Refactor Consumer applies a cross-package move that adds a wildcard export to that barrel
**Then** the barrel exposes the moved module through a separate top-level statement after the complete re-export
**And** the barrel remains valid and still exposes both original names

### MOVE-011 — Refactor Consumer — Keep inline types out of runtime imports

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-061

**Given** one import brings in a value that will move, a value that will stay and an inline type from the source package
**When** a Refactor Consumer moves the module that exports the first value to a different package
**Then** the split import takes the moved value from the destination and the remaining value from the source
**And** the type stays a type-only import from the source

### MOVE-012 — Refactor Consumer — Keep a mock targeting the original package

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-062

**Given** a mock of the source package supplies only an export that will remain there
**When** a Refactor Consumer moves a different exported module to another package
**Then** the mock still targets the original package
**And** the moved export appears in the destination barrel and leaves the source barrel

### MOVE-013 — Refactor Consumer — Keep a dynamic import targeting the original package

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-062

**Given** a dynamic import of the source package reads only an export that will remain there
**When** a Refactor Consumer moves a different exported module to another package
**Then** the dynamic import still reads the same export from the original package
**And** the moved export appears in the destination barrel and leaves the source barrel

### MOVE-014 — Refactor Consumer — Preview sibling imports in a workspace move

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-063

**Given** a sibling project imports a module through both a path alias and a relative path
**When** a Refactor Consumer previews a single workspace move of that module to another package
**Then** the preview includes edits for both sibling imports
**And** the module and sibling files remain unchanged

### MOVE-015 — Refactor Consumer — Preserve sibling bindings across a workspace move

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-063

**Given** a sibling project imports a module through an alias and a relative path and can resolve the destination package
**When** a Refactor Consumer applies a verified single workspace move of that module to the destination
**Then** both sibling imports resolve to the same moved export at its new location
**And** the sibling project still passes its type check

### MOVE-016 — Refactor Consumer — Report a broken sibling import during verification

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-063

**Given** a sibling import resolves before the move but cannot resolve the destination
**When** a Refactor Consumer applies a single workspace move with verification enabled
**Then** verification reports failure and identifies the affected sibling import

## Feature: Inline Execution Safety

### INLN-001 — Refactor Consumer — Preserve aliased export identity when inlining

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-030

**Given** a barrel re-exports a symbol under an alias and a consumer imports that alias with a local binding
**When** a Refactor Consumer inlines the barrel
**Then** the direct import names the original exported symbol
**And** the consumer retains its local binding and type-only status

### INLN-002 — Operator — Render JSON after the requested inline execution

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-032

**Given** an Operator selects JSON output for inline with an explicit apply or dry-run mode
**When** the inline command completes
**Then** apply mode has performed the permitted edits while dry-run has changed no files
**And** standard output contains one machine-readable report describing the actual execution outcome

### INLN-003 — Refactor Consumer — Refuse unforced inline conflicts before mutation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-033

**Given** an inline plan contains conflicts and the consumer has not enabled force
**When** a Refactor Consumer requests application
**Then** the operation reports the conflicts and refuses application
**And** no importer or barrel is changed and no successful mutation is journalled

## Feature: Exceptional Mutation Recovery

### ROLL-002 — Refactor Consumer — Restore an enabled checkpoint after an apply exception

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-031

**Given** a mutation has an enabled checkpoint and its apply stage throws after a write
**When** the mutation fails
**Then** the affected files are restored to their checkpoint state when restoration succeeds
**And** the result preserves the original failure and reports whether restoration succeeded

### ROLL-003 — Refactor Consumer — Restore an enabled checkpoint after closing verification throws

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-031

**Given** a workspace mutation has applied edits with checkpoint recovery enabled
**When** closing workspace verification throws
**Then** the affected files are restored when restoration succeeds
**And** the result reports the verification failure and the actual restoration outcome

### ROLL-004 — Refactor Consumer — Settle pending writes before restoring a checkpoint

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-031

**Given** a failed mutation has other writes already in progress and checkpoint recovery is enabled
**When** the mutation restores its checkpoint
**Then** all already-started writes settle before restoration begins
**And** no write from that mutation changes the restored files after recovery completes

## Feature: Explicit MCP Source Scope

### NAM-009 — API Consumer — Preserve ignored-file inclusion when applying naming fixes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-034

**Given** an API Consumer explicitly includes ignored files in an MCP naming request
**When** the consumer applies the previewed naming fixes against unchanged files
**Then** application uses the same ignored-file inclusion as the preview
**And** requests without that option retain the default ignored-file exclusion

### FIND-001 — API Consumer — Search the exact named TypeScript configuration

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-035

**Given** an API Consumer supplies an existing TypeScript configuration file to MCP find
**When** the consumer searches for a symbol
**Then** the search uses that exact configuration and its source membership
**And** process-isolation sizing uses the same selected scope
**And** supplying a directory retains directory-based project discovery

## Feature: Literal Re-export Provenance

### EXPT-001 — API Consumer — Observe a direct re-export source

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-029

**Given** a source file directly re-exports named or namespace exports from a module specifier
**When** an API Consumer scans the file's exports
**Then** each corresponding export record includes an optional from field containing the authored module-specifier text
**And** obtaining the provenance requires no module resolution or additional filesystem reads

> **Fidelity note — MISSING:** Search performed: src/core/scanner.ts#scanExports and src/types/analysis.ts@a8ca7de. No evidence found: literal source provenance.

### EXPT-002 — API Consumer — Preserve export membership without invented provenance

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-029

**Given** a source contains local declarations, local export lists, imported-then-exported symbols, export assignments, or bare star re-exports
**When** an API Consumer scans its exports
**Then** provenance is absent for those forms
**And** existing export names, types, type-only flags, lines, order, and membership remain unchanged

### EXPT-003 — API Consumer — Retain provenance in structured export reports

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-029

**Given** an export scan has a direct re-export record with literal source provenance
**When** an API Consumer receives analyze export, unused-export, public-API-export, or find export JSON results
**Then** the corresponding result preserves that provenance field
**And** existing human-readable output remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/analyze.ts and src/commands/find.ts projections@a8ca7de. No evidence found: forwarded provenance.

## Feature: Named and Default Export Conversion

### EXPC-001 — Refactor Consumer — Convert a named value export to default

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** a selected project contains one supported named function, class or immutable value export with complete consumer coverage
**When** a Refactor Consumer converts that export to default
**Then** the selected module exposes the same local value as its default export and removes the selected named export
**And** the private declaration, its local references and other explicit exports retain their identities
**And** the conversion also succeeds when the selected export has no consumers

### EXPC-002 — Refactor Consumer — Convert a default value export to a supplied name

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** a selected project contains a supported named default declaration or a local value exported through a default alias
**When** a Refactor Consumer converts that default export to a valid explicit name
**Then** the selected module exposes the same local value under the requested name and removes its default export
**And** the private declaration, its local references and other explicit exports retain their identities

### EXPC-003 — Refactor Consumer — Preserve consumer bindings during export conversion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** supported static imports consume the selected export through aliased, mixed or type-only bindings
**When** a Refactor Consumer converts the selected export between named and default forms
**Then** those imports select the converted export while retaining every consumer-local name and reference
**And** type-only and mixed type/value semantics, import attributes and module-specifier spelling remain unchanged
**And** unrelated bindings, property keys, comments and strings remain unchanged

### EXPC-004 — Refactor Consumer — Preserve a barrel's public surface during conversion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** supported explicit re-export chains or imported bindings passed through local export lists expose the selected value
**When** a Refactor Consumer converts that value's source export form
**Then** each affected explicit re-export selects the converted value while retaining the barrel's existing public name
**And** downstream consumers and unrelated exports retain their bindings without introducing wildcard exports

### EXPC-005 — Refactor Consumer — Preserve live export behavior

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** a supported export refers to a local declaration with observable initialization or later binding changes
**When** a Refactor Consumer converts that export between named and default forms
**Then** consumers continue to observe the same live binding
**And** declaration timing and side effects remain unchanged without introducing a snapshot-valued default expression

### EXPC-006 — Refactor Consumer — Refuse unsupported or incomplete export conversion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** an export conversion target or scope is unsupported, or required consumer coverage is unresolved, ambiguous, malformed, skipped or outside the selected project
**When** a Refactor Consumer requests conversion, including with force
**Then** the entire operation refuses with the concrete file and target, scope or coverage reason
**And** project files and applied operation history remain unchanged

### EXPC-007 — Refactor Consumer — Refuse invalid or conflicting export conversion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** conversion selectors are invalid, the destination export already exists, or conversion would capture an unresolved binding or require overlapping edits
**When** a Refactor Consumer requests conversion, including with force
**Then** the entire operation returns a structured refusal before writing
**And** project files and applied operation history remain unchanged

### EXPC-008 — Refactor Consumer — Preview the complete export conversion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** a supported named/default conversion has a complete safe plan
**When** a Refactor Consumer previews the conversion through the CLI, MCP or library
**Then** the result identifies the selected export and every affected file with the exact planned edits
**And** project files and operation history remain unchanged

### EXPC-009 — API Consumer — Default an MCP export conversion to preview

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** an API Consumer supplies a supported named/default export conversion to MCP without an explicit execution mode
**When** the consumer invokes the conversion tool
**Then** the result reports the exact conversion preview
**And** project files and operation history remain unchanged

### EXPC-010 — Refactor Consumer — Refuse stale export conversion inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** VERIFIED | **Sources:** SRC-045

**Given** a required source, project membership, compiler setting or module resolution has changed since conversion planning
**When** a Refactor Consumer applies that conversion plan
**Then** the entire operation refuses before its first write and identifies the stale input
**And** existing file contents and applied operation history remain unchanged

## Feature: Single Declaration Movement

### MDEC-001 — Refactor Consumer — Move one selected function without unrelated declarations

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a selected project contains a supported private or exported function and a compatible new or existing destination in the same package
**When** a Refactor Consumer moves that function using its file, name position and destination
**Then** the destination contains the selected function and remaining source references import it back when needed
**And** the function body, type parameters, recursion and attached documentation are preserved
**And** unrelated source declarations remain in place and an unreferenced private function is also movable

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-002 — Refactor Consumer — Move a type without adding runtime dependencies

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a supported type alias or interface has explicitly type-only imported dependencies and consumers
**When** a Refactor Consumer moves that declaration to a compatible new or existing module
**Then** the declaration, type parameters, documentation and resolved type references retain their identities
**And** the operation introduces no runtime dependency or change to unrelated source initialization

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-003 — Refactor Consumer — Transfer only the declaration's imported dependencies

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a selected declaration depends on static imports and the destination has compatible or identical imported bindings
**When** a Refactor Consumer moves the declaration
**Then** only its required imported bindings are available at the destination with relative specifiers rebased to the same modules
**And** imported and local aliases and explicit type-only semantics are preserved
**And** identical bindings are reused, compatible named imports are merged and unrelated imports remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-004 — Refactor Consumer — Redirect consumers without changing their public names

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** supported static imports and explicit re-exports consume the selected source declaration
**When** a Refactor Consumer moves that declaration
**Then** direct consumers select the destination while preserving their local and public aliases
**And** downstream explicit barrel APIs and remaining source references retain the same binding
**And** unrelated bindings, comments, attributes and type-only semantics remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-005 — Refactor Consumer — Preserve initialization when moving a function

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-046, SRC-058

**Given** a supported function's source, destination and complete eager runtime dependency closures have initialization proven inert
**When** a Refactor Consumer moves the function
**Then** observable module initialization behavior remains unchanged
**And** work inside the function body retains its binding context and still occurs only when called

> **Fidelity note — DRIFTED:** Expected: distinguish eager and lazy edges. Observed: dynamic edges enter initialization proof. Gap: lazy imports refuse. Evidence: issue304 baseline at 4c25acb.

### MDEC-006 — Refactor Consumer — Refuse an invalid or unsupported declaration selection

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** the supplied name position is invalid or the selected declaration has an unsupported form under DR-018
**When** a Refactor Consumer requests declaration movement, including with force
**Then** the whole operation returns a structured refusal identifying the selection or unsupported form
**And** project files and applied operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-007 — Refactor Consumer — Refuse unsafe declaration bindings or graph changes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** the selected declaration captures another local binding, has ambiguous identity, conflicts at the destination or would introduce a cycle through changed dependencies
**When** a Refactor Consumer requests declaration movement, including with force
**Then** the whole operation refuses with the concrete binding, conflict or cycle reason
**And** project files and applied operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-008 — Refactor Consumer — Refuse an unproven initialization change

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a function's affected runtime initialization is active or unknown, or a moved type has an ambiguous runtime-bearing dependency or consumer
**When** a Refactor Consumer requests declaration movement, including with force
**Then** the whole operation refuses because initialization preservation cannot be proven
**And** project files and applied operation history remain unchanged even if the project would typecheck

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-009 — Refactor Consumer — Refuse incomplete declaration consumer coverage

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a required source or affected consumer is unresolved, ambiguous, malformed, skipped, unsupported or outside the selected project
**When** a Refactor Consumer requests declaration movement, including with force
**Then** the entire plan refuses with the concrete file and coverage reason
**And** no partial edits or applied operation history are written

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-010 — Refactor Consumer — Refuse a destination outside the accepted boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a destination violates the selected configuration, nearest package, path identity, module format, symlink, metadata or generated-source boundary
**When** a Refactor Consumer requests declaration movement, including with force
**Then** the entire operation refuses before creating directories or writing files
**And** project configuration, package manifests, source files and applied operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-011 — Refactor Consumer — Preview every declaration movement edit

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a supported declaration movement has a complete safe plan
**When** a Refactor Consumer previews it through the CLI, MCP or library
**Then** the result identifies the selection and every exact source, destination and consumer edit including new-file creation
**And** project files, directories and operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-012 — API Consumer — Default MCP declaration movement to preview

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** an API Consumer supplies supported declaration movement inputs to MCP without an explicit execution mode
**When** the consumer invokes the declaration movement tool
**Then** the result reports the exact planned edits as a preview
**And** project files, directories and operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-013 — Refactor Consumer — Refuse stale declaration movement inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a required source, membership, configuration, resolution, package boundary or destination existence or ancestry changed after planning
**When** a Refactor Consumer applies the declaration movement plan
**Then** the entire operation refuses before its first write and identifies the stale input
**And** later file changes and applied operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-014 — Refactor Consumer — Record a recoverable declaration movement

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a safe declaration movement has recoverable prior contents or absence for every changed path
**When** a Refactor Consumer successfully applies it with operation journaling enabled
**Then** one applied history entry records every modified and created path
**And** the retained prior state is sufficient to reverse the complete operation

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-015 — Refactor Consumer — Undo a recorded declaration movement

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a recorded declaration movement's affected paths have not changed since that operation
**When** a Refactor Consumer undoes the recorded movement
**Then** all modified source, destination and consumer contents return to their recorded prior state
**And** a destination created by the operation is removed
**And** unrelated files remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-016 — Refactor Consumer — Restore an enabled checkpoint after declaration movement fails

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-046

**Given** a declaration movement has checkpoint recovery enabled and application or closing verification fails or throws
**When** a Refactor Consumer applies the movement
**Then** pending writes settle before every modified file and created-file absence is restored
**And** the result preserves the original failure and reports the actual restoration outcome
**And** unrelated edits remain and a completely restored failure creates no applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@21b77be. No evidence found: single-declaration movement.

### MDEC-017 — Refactor Consumer — Move literal dynamic imports without eager execution

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-058

**Given** a supported selected declaration contains resolvable literal dynamic imports within the accepted project and package boundary
**When** a Refactor Consumer moves that declaration
**Then** each dynamic import retains its resolved module identity and original evaluation point, including emitted module extensions
**And** relative paths are rebased and proven equivalent package references retain their spelling
**And** lazy loading and observable side-effect order remain unchanged without adding eager imports

> **Fidelity note — DRIFTED:** Expected: preserve literal lazy imports. Observed: all dynamic imports refuse. Gap: no supported move plan. Evidence: issue304 regressions at 4c25acb.

### MDEC-018 — Refactor Consumer — Move inline import types without adding runtime imports

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-058

**Given** a supported selected declaration contains resolvable inline import types or typeof import references with supported resolution attributes
**When** a Refactor Consumer moves that declaration
**Then** each reference preserves its resolved type module, qualifier, type arguments and resolution mode
**And** the movement introduces no runtime module load for those type-only references

> **Fidelity note — DRIFTED:** Expected: preserve inline import types. Observed: every import type refuses. Gap: no supported move plan. Evidence: issue304 regressions at 4c25acb.

### MDEC-019 — Refactor Consumer — Refuse unproven embedded module references precisely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** DRIFTED | **Sources:** SRC-058

**Given** a selected declaration has computed module references, unsupported attributes, unproven identities or original-module context under DR-018
**When** a Refactor Consumer requests its movement, including with force
**Then** the entire operation refuses before writing and identifies the unsupported construct and its source location
**And** existing files and operation history remain unchanged

> **Fidelity note — DRIFTED:** Expected: locate the unsupported construct. Observed: selection reports generic dynamic context. Gap: precise evidence. Evidence: issue304 baseline at 4c25acb.

### MDEC-020 — Refactor Consumer — Inspect the exact declaration dependency group

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-059

**Given** a selected declaration references source-local helpers or types
**When** a Refactor Consumer previews its movement with an explicit group selection
**Then** the report identifies selected and required unselected declarations by binding identity and source name position
**And** it distinguishes dependencies, remaining source references, transferred imports and proposed export or import-back effects
**And** no unselected declaration moves and an incomplete selection returns no edits

> **Fidelity note — DRIFTED:** Expected: explicit dependency closure. Observed: local captures refuse without a group report. Gap: closure preview. Evidence: issue305 regressions at bb0e043.

### MDEC-021 — Refactor Consumer — Move an explicitly selected declaration group atomically

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-059

**Given** an explicit group contains every source-local dependency and satisfies the supported declaration and initialization forms in DR-018
**When** a Refactor Consumer moves the group to a new or compatible existing module
**Then** one plan moves exactly the selected declarations in original source order with their attached comments and recursive references intact
**And** required imports, mixed type and value bindings, public consumer aliases and observable behavior remain equivalent
**And** the shared preview, stale-input, verification, recovery and journal contracts apply to the whole group

> **Fidelity note — DRIFTED:** Expected: one atomic group plan. Observed: helper and mutual-recursion selections refuse. Gap: group movement. Evidence: issue305 regressions at bb0e043.

### MDEC-022 — Refactor Consumer — Preserve access from declarations left at the source

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-059

**Given** a selected group includes a private helper or type referenced by a declaration that remains at the source
**When** a Refactor Consumer moves the group
**Then** the preview identifies any added destination export and source import needed to retain that reference
**And** type-only source references retain type-only imports and shared runtime values retain their identity
**And** unshared private helpers remain private and unrelated declarations are neither moved nor exposed

> **Fidelity note — DRIFTED:** Expected: reviewed shared-helper access. Observed: helper groups refuse. Gap: group import-back and export planning. Evidence: issue305 regressions at bb0e043.

### MDEC-023 — Refactor Consumer — Refuse an unproven declaration group without partial changes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-059

**Given** a group has missing dependencies, invalid or ambiguous selections, mutable or eager initializers, collisions or another unproven safety boundary under DR-018
**When** a Refactor Consumer requests the group movement, including with force
**Then** a structured refusal identifies the blocking selection or safety proof before any group member is written
**And** source, destination, consumers, unrelated files and operation history remain unchanged

> **Fidelity note — DRIFTED:** Expected: group-level refusal proof. Observed: only single-declaration capture refusal exists. Gap: atomic group validation. Evidence: issue305 regressions at bb0e043.

## Feature: Selected Statement Extraction

### EFUN-001 — Refactor Consumer — Extract statements with no escaping value

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** a complete contiguous range of supported straight-line statements inside a TypeScript function has no declared value used outside the selection
**When** a Refactor Consumer extracts the range using an available helper name
**Then** a non-exported helper in the same file contains the selected statements
**And** a call at the original location replaces the selected range

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-002 — Refactor Consumer — Return the single escaping value

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** exactly one supported value declared in the selected statements is used afterward
**When** a Refactor Consumer extracts the range
**Then** the helper returns that value
**And** the replacement initializes the original binding from the helper call while preserving its declaration kind

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-003 — Refactor Consumer — Preserve typed read dependencies

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** selected statements read stable enclosing local bindings whose types and required type parameters can be represented safely
**When** a Refactor Consumer extracts the range
**Then** those read dependencies become explicit typed helper parameters with corresponding call arguments
**And** required representable type parameters remain available to the extracted code

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-004 — Refactor Consumer — Preserve lexical identity and evaluation order

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** supported selected statements use nested lexical bindings, shadowed names or observable side effects
**When** a Refactor Consumer extracts the range
**Then** the transformed program resolves each retained dependency to the same value or binding
**And** the selected operations keep their observable evaluation order and result

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-005 — Refactor Consumer — Refuse an invalid statement selection

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** the range is empty, malformed, partial, outside one supported function block or outside the selected project, or the helper name is invalid or conflicts
**When** a Refactor Consumer requests statement extraction, including with force
**Then** the operation returns a structured selection, scope or name refusal
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-006 — Refactor Consumer — Refuse unsupported data flow or execution context

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** the range has multiple escaping values, outer-binding writes, cross-boundary control flow, await or yield, this or super or arguments dependence, or unproven capture or type semantics
**When** a Refactor Consumer requests statement extraction, including with force
**Then** the entire operation refuses with the unsupported dependency or construct identified
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-007 — Refactor Consumer — Preview the exact helper and replacement

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** a supported statement selection and helper name
**When** a Refactor Consumer requests dry-run extraction
**Then** the result includes the complete helper and exact replacement as structured edits
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-008 — Refactor Consumer — Use matching extraction surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** equivalent file, helper name, range and execution options
**When** a Refactor Consumer requests extraction through CLI, MCP or the library
**Then** each surface exposes the same supported selection, edits and structured outcome
**And** MCP defaults to preview while CLI and library apply by default

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-009 — Refactor Consumer — Refuse a stale extraction plan

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** source, required type context, project configuration or resolution changes after an extraction plan is computed
**When** a Refactor Consumer attempts to apply the plan
**Then** extraction refuses before its first write and reports the changed input
**And** the later edit and existing applied history remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-010 — Refactor Consumer — Guard a dirty extraction worktree

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** extraction would change a dirty Git worktree without force
**When** a Refactor Consumer applies the extraction
**Then** the established worktree policy blocks the operation
**And** existing source edits and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-011 — Refactor Consumer — Recover an extraction failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** extraction has an enabled recovery checkpoint in a clean worktree or a supported non-Git directory
**When** a write fails or before-and-after verification detects new diagnostics or cannot complete
**Then** the operation reports the failure and actual recovery result
**And** successful recovery restores the original source and creates no applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-012 — Refactor Consumer — Preserve forced dirty-worktree edits on failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** force allows extraction on a dirty worktree and the established policy disables rollback
**When** verification fails after extraction writes
**Then** the report explicitly says rollback was disabled and the writes remain applied
**And** no recovery action discards the pre-existing user edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-013 — Refactor Consumer — Record a successful extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** extraction is supported and journaling has an eligible clean tracked baseline
**When** a Refactor Consumer applies extraction with journaling enabled
**Then** a single applied operation records the complete modified-file scope
**And** its recorded content matches the actual successful extraction

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

### EFUN-014 — Refactor Consumer — Undo a recorded extraction safely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-047

**Given** an applied extraction is recorded in operation history
**When** a Refactor Consumer requests undo
**Then** unchanged recorded output is restored to the pre-extraction source
**And** conflicting later edits cause a refusal that preserves those edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8ca7de. No evidence found: statement-range function extraction.

## Feature: Direct-Call Signature Changes

### SIG-001 — Refactor Consumer — Rename a parameter by binding identity

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a supported named function has an explicitly selected parameter and an available replacement name
**When** a Refactor Consumer requests a parameter rename
**Then** the declaration and all references to that parameter use the replacement name
**And** unrelated same-spelling bindings retain their identity

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-002 — Refactor Consumer — Reorder parameters and corresponding arguments

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a complete explicit parameter mapping reorders supported parameters and every affected argument can be evaluated safely in the new order
**When** a Refactor Consumer applies the mapping
**Then** the function declaration and every resolved direct call use corresponding new positions
**And** each retained parameter receives the same original argument value

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-003 — Refactor Consumer — Remove an unused parameter

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a supported parameter has no surviving body or type reference and omitting its arguments has no observable evaluation effect
**When** a Refactor Consumer omits that parameter from the explicit mapping
**Then** the declaration and every resolved direct call omit the corresponding position
**And** retained arguments keep their values and observable order

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-004 — Refactor Consumer — Append an explicitly supplied parameter

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a new parameter has an available name, an explicit valid type and exactly one safe supplied argument for every resolved direct call
**When** a Refactor Consumer appends the parameter
**Then** the declaration includes the typed parameter and each call includes its supplied argument
**And** no missing value or type is fabricated

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-005 — Refactor Consumer — Cover all supported direct calls

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** the selected function is called locally, recursively or through supported named imports and explicit aliases in the selected project
**When** a Refactor Consumer plans a signature change
**Then** the report identifies every resolved original direct call and its exact count
**And** one complete plan includes all declaration and call changes without changing public names

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-006 — Refactor Consumer — Refuse an invalid parameter mapping

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a mapping has invalid or duplicate identities, conflicting names, malformed types, or missing, duplicate or extra per-call arguments
**When** a Refactor Consumer requests the signature change, including with force
**Then** the report identifies the invalid mapping without producing a successful plan
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-007 — Refactor Consumer — Refuse incomplete or unsupported call coverage

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** the function has an unsupported declaration, escaping value, ambiguous reference or consumer that prevents complete supported direct-call coverage
**When** a Refactor Consumer requests the signature change, including with force
**Then** the entire operation refuses with the unsupported target or reference identified
**And** no discovered subset is applied or recorded in history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-008 — Refactor Consumer — Refuse unsafe evaluation changes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** removing or reordering an argument may change an observable effect, failure or binding value, or a removed parameter remains referenced
**When** a Refactor Consumer requests the signature change, including with force
**Then** the operation reports the unproven evaluation or parameter dependency
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-009 — Refactor Consumer — Preview the complete signature change

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** the parameter mapping and all resolved calls are supported
**When** a Refactor Consumer requests a dry-run preview
**Then** the report contains the exact declaration, body and call edits that apply would use on unchanged inputs
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-010 — Refactor Consumer — Use equivalent public signature surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** equivalent explicit inputs select the same signature operation through CLI, MCP or library
**When** a Refactor Consumer requests the same execution mode
**Then** each surface reports the same normalized plan or refusal
**And** omitted execution mode defaults to apply for CLI and library and preview for MCP

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-011 — Refactor Consumer — Refuse a stale signature plan

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a required source, type input, project configuration, membership, resolution or affected physical path changes after planning
**When** the operation attempts to apply the signature plan
**Then** it refuses before its first source write
**And** existing edits and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-012 — Refactor Consumer — Preserve the signature worktree boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a supported signature change targets a dirty tracked worktree and force is absent
**When** a Refactor Consumer attempts to apply it
**Then** the established worktree guard blocks the operation
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-013 — Refactor Consumer — Recover a failed signature change

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a signature change has an enabled recovery checkpoint in a clean worktree or supported non-Git directory
**When** a write fails or before-and-after verification detects new diagnostics or cannot complete
**Then** the report records the failure and actual recovery outcome
**And** successful recovery restores every changed source and creates no applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-014 — Refactor Consumer — Preserve forced dirty-worktree edits after failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** force permits a signature change on a dirty worktree and the established policy disables rollback
**When** verification fails after source writes
**Then** the report explicitly says rollback was disabled and the writes remain applied
**And** no recovery action discards pre-existing user edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-015 — Refactor Consumer — Record a successful signature change

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** a supported signature change has an eligible clean tracked baseline
**When** a Refactor Consumer applies it with journaling enabled
**Then** one applied operation records every modified source path
**And** the recorded content matches the successful declaration and call changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

### SIG-016 — Refactor Consumer — Undo a recorded signature change safely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-048

**Given** an applied signature change is recorded in operation history
**When** a Refactor Consumer requests undo
**Then** unchanged recorded output is restored to the original declaration and calls
**And** conflicting later edits cause a refusal that preserves those edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@0d4e24a. No evidence found: direct-call signature changes.

## Feature: Introduce Parameter

### IPAR-001 — Refactor Consumer — Introduce a parameter from one literal

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** one primitive literal is selected inside a supported named function and the requested parameter name is available
**When** a Refactor Consumer introduces the parameter
**Then** the function gains an explicitly typed parameter and the selected literal becomes a reference to it
**And** every resolved direct call supplies the original literal value

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-002 — Refactor Consumer — Introduce a parameter from a pure constant expression

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** a selected supported constant expression has a total scope-independent primitive value
**When** a Refactor Consumer introduces a parameter from that expression
**Then** each resolved direct call supplies an equivalent primitive literal value
**And** the selected expression becomes the typed parameter without changing observable evaluation

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-003 — Refactor Consumer — Cover nested, recursive and aliased direct calls

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** the selected function has complete supported local, nested, recursive or named-alias call coverage
**When** a Refactor Consumer plans parameter introduction
**Then** one complete plan includes the selected function and every resolved original direct call
**And** existing parameter and argument order remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-004 — Refactor Consumer — Replace only the selected occurrence

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** a supported expression has other textually identical occurrences in the function or project
**When** a Refactor Consumer introduces a parameter from one explicit expression range
**Then** only the selected occurrence becomes a parameter reference
**And** unselected expressions and unrelated same-spelling bindings retain their original meaning

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-005 — Refactor Consumer — Refuse unsafe expressions

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** the selected expression depends on scope, mutable state, effects, allocation identity or unsupported evaluation
**When** a Refactor Consumer attempts parameter introduction, including with force
**Then** the operation reports why the original value cannot be moved safely to callers
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-006 — Refactor Consumer — Refuse invalid expression selections and names

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** the selection is empty, malformed, partial or outside the supported function body, or the requested name is invalid
**When** a Refactor Consumer attempts parameter introduction
**Then** the operation reports the invalid selection or name without a successful plan
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-007 — Refactor Consumer — Refuse unsupported coverage or binding conflicts

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** a target, reference, caller, type context or name capture prevents a complete safe parameter introduction
**When** a Refactor Consumer attempts the operation, including with force or additional verification disabled
**Then** the complete operation refuses with the unsupported boundary identified
**And** no discovered subset is applied or recorded in history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-008 — Refactor Consumer — Preview the exact parameter introduction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** the selected expression and all required call sites are supported
**When** a Refactor Consumer requests a dry-run preview
**Then** the report contains the exact typed parameter, selected replacement and call edits that apply would use
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-009 — Refactor Consumer — Use equivalent public parameter-introduction surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** equivalent inputs select the same parameter introduction through CLI, MCP or library
**When** a Refactor Consumer requests the same execution mode
**Then** each surface reports the same normalized plan or refusal
**And** omitted execution mode defaults to apply for CLI and library and preview for MCP

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-010 — Refactor Consumer — Refuse stale parameter-introduction inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** a selected source, required caller, type input, configuration, membership, resolution or affected physical path changes after planning
**When** the operation attempts to apply the parameter-introduction plan
**Then** it refuses before its first source write
**And** existing edits and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-011 — Refactor Consumer — Preserve the parameter-introduction worktree boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** a supported parameter introduction targets a dirty tracked worktree and force is absent
**When** a Refactor Consumer attempts to apply it
**Then** the established worktree guard blocks the operation
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-012 — Refactor Consumer — Recover a failed parameter introduction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** parameter introduction has an enabled recovery checkpoint in a clean worktree or supported non-Git directory
**When** a write fails or before-and-after verification detects new diagnostics or cannot complete
**Then** the report records the failure and actual recovery outcome
**And** successful recovery restores every changed source and creates no applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-013 — Refactor Consumer — Preserve forced dirty-worktree edits after failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** force permits parameter introduction on a dirty worktree and the established policy disables rollback
**When** verification fails after source writes
**Then** the report explicitly says rollback was disabled and the writes remain applied
**And** no recovery action discards pre-existing user edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-014 — Refactor Consumer — Record a successful parameter introduction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** a supported parameter introduction has an eligible clean tracked baseline
**When** a Refactor Consumer applies it with journaling enabled
**Then** one applied operation records every modified source path
**And** the recorded content matches the successful parameter, selected replacement and call changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

### IPAR-015 — Refactor Consumer — Undo a recorded parameter introduction safely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-049

**Given** an applied parameter introduction is recorded in operation history
**When** a Refactor Consumer requests undo
**Then** unchanged recorded output is restored to the original expression, signature and calls
**And** conflicting later edits cause a refusal that preserves those edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@5c40802. No evidence found: expression-to-parameter introduction.

## Feature: Extract Type Alias

### ETYP-001 — Refactor Consumer — Name one selected object type

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** one exact inline object type is selected in a supported TypeScript lexical scope and the requested alias name is available
**When** a Refactor Consumer extracts the type alias
**Then** one private alias is inserted in the same legal lexical or module scope and replaces only the selected occurrence
**And** optional and readonly members and referenced type identities are preserved

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-002 — Refactor Consumer — Extract union, intersection and function types

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** the exact selection is a supported union, intersection or function type
**When** a Refactor Consumer extracts it to a named alias
**Then** the alias retains the original type structure and callable signatures
**And** runtime statements and unselected type occurrences remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-003 — Refactor Consumer — Preserve generic and imported type bindings

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** a selected type refers to imported types or generic parameters whose scope can be represented safely
**When** a Refactor Consumer extracts the type alias
**Then** the alias retains those bindings and explicitly parameterizes captured type parameters where needed
**And** generic constraints and the selected use preserve their original meaning

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-004 — Refactor Consumer — Preserve type comments and exact selection

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** a supported selected type contains comments or has identical occurrences elsewhere
**When** a Refactor Consumer extracts that selected occurrence
**Then** the alias retains the selected type text and comments
**And** source outside the alias insertion and selected replacement remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-005 — Refactor Consumer — Refuse invalid type extraction contexts

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** the range or name is invalid or conflicting, or an inferred, conditional or other type binding cannot remain accessible
**When** a Refactor Consumer attempts type extraction, including with force
**Then** the operation reports the unsupported selection, scope or binding conflict
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-006 — Refactor Consumer — Preserve assignability without widening

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** a supported type extraction has complete original and transformed type contexts
**When** a Refactor Consumer plans the extraction
**Then** the resulting alias preserves the selected type's assignability without adding any or widening its structure
**And** a failed equivalence or type-context check refuses the complete operation

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-007 — Refactor Consumer — Preview exact type extraction edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** the selected type and requested alias name are supported
**When** a Refactor Consumer requests a dry-run preview
**Then** the report exposes the exact alias insertion and selected replacement that apply would use
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-008 — Refactor Consumer — Use equivalent type extraction surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** equivalent inputs select the same type extraction through CLI, MCP or library
**When** a Refactor Consumer requests the same execution mode
**Then** each surface returns the same normalized plan or refusal
**And** omitted execution mode defaults to apply for CLI and library and preview for MCP

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-009 — Refactor Consumer — Refuse stale type extraction inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** a selected source, type input, configuration, membership, resolution or affected physical path changes after planning
**When** the operation attempts to apply the type extraction
**Then** it refuses before its first source write
**And** existing edits and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-010 — Refactor Consumer — Preserve the type extraction worktree boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** a supported type extraction targets a dirty tracked worktree and force is absent
**When** a Refactor Consumer attempts to apply it
**Then** the established worktree guard blocks the operation
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-011 — Refactor Consumer — Recover a failed type extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** type extraction has an enabled recovery checkpoint in a clean worktree or supported non-Git directory
**When** a write fails or before-and-after verification detects new diagnostics or cannot complete
**Then** the report records the failure and actual recovery outcome
**And** successful recovery restores every changed source and creates no applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-012 — Refactor Consumer — Preserve forced dirty-worktree edits after type extraction failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** force permits type extraction on a dirty worktree and the established policy disables rollback
**When** verification fails after source writes
**Then** the report explicitly says rollback was disabled and the writes remain applied
**And** no recovery action discards pre-existing user edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-013 — Refactor Consumer — Record a successful type extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** a supported type extraction has an eligible clean tracked baseline
**When** a Refactor Consumer applies it with journaling enabled
**Then** one applied operation records every modified source path
**And** the recorded content matches the successful alias insertion and selected replacement

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

### ETYP-014 — Refactor Consumer — Undo a recorded type extraction safely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-050

**Given** an applied type extraction is recorded in operation history
**When** a Refactor Consumer requests undo
**Then** unchanged recorded output is restored to the original inline type
**And** conflicting later edits cause a refusal that preserves those edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected inline type alias extraction.

## Feature: Extract Local Constant

### LCON-001 — Refactor Consumer — Extract a complete calculation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** one complete expression is selected as a supported return value or local variable initializer
**When** a Refactor Consumer extracts it to an available constant name
**Then** one local constant is inserted immediately before the owning statement in the same block
**And** the selected occurrence becomes a reference without changing its evaluation order or count

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-002 — Refactor Consumer — Extract object and array expressions

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** a complete supported object or array expression has dependencies available at its statement
**When** a Refactor Consumer extracts the expression
**Then** the new constant evaluates the same original expression once at the same execution point
**And** nested scopes, receiver binding and per-iteration behavior remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-003 — Refactor Consumer — Preserve binding and contextual typing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** a supported extraction has a complete original type context and accessible dependencies
**When** a Refactor Consumer extracts the expression
**Then** the new initializer retains the original inferred or explicitly contextual type
**And** existing dependencies and consumer-facing types retain their meaning

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-004 — Refactor Consumer — Preserve unselected expressions and source text

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** a supported selected expression contains comments or has identical unselected occurrences
**When** a Refactor Consumer extracts that exact expression range
**Then** the inserted initializer preserves the selected expression text
**And** unselected occurrences and unrelated source bytes remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-005 — Refactor Consumer — Refuse unsafe relocation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** a selection has assignments, updates, unsafe relocation or an unprovable evaluation, typing or scope context
**When** a Refactor Consumer attempts constant extraction, including with force
**Then** the operation reports the unsafe boundary without a successful plan
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-006 — Refactor Consumer — Refuse invalid selections and conflicting names

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** the range is empty, partial or invalid, or the name is invalid or would capture a binding
**When** a Refactor Consumer attempts constant extraction
**Then** the operation reports the invalid selection or binding conflict
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-007 — Refactor Consumer — Preview the exact local constant extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** the expression and requested local name support a complete extraction
**When** a Refactor Consumer requests a dry-run preview
**Then** the report contains the exact constant insertion and selected replacement that apply would use
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-008 — Refactor Consumer — Use equivalent public constant-extraction surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** equivalent inputs select the same constant extraction through CLI, MCP or library
**When** a Refactor Consumer requests the same execution mode
**Then** each surface reports the same normalized plan or refusal
**And** omitted execution mode defaults to apply for CLI and library and preview for MCP

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-009 — Refactor Consumer — Refuse stale constant-extraction inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** source, compiler inputs, configuration, membership, resolution or an affected physical path changes after planning
**When** the operation attempts to apply the constant-extraction plan
**Then** it refuses before its first source write
**And** existing edits and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-010 — Refactor Consumer — Preserve the constant-extraction worktree boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** a supported constant extraction targets a dirty tracked worktree and force is absent
**When** a Refactor Consumer attempts to apply it
**Then** the established worktree guard blocks the operation
**And** source bytes and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-011 — Refactor Consumer — Recover a failed constant extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** constant extraction has an enabled recovery checkpoint in a clean worktree or supported non-Git directory
**When** a write fails or before-and-after verification detects new diagnostics or cannot complete
**Then** the report records the failure and actual recovery outcome
**And** successful recovery restores every changed source and creates no applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-012 — Refactor Consumer — Preserve forced dirty-worktree edits after failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** force permits constant extraction on a dirty worktree and the established policy disables rollback
**When** verification fails after source writes
**Then** the report explicitly says rollback was disabled and the writes remain applied
**And** no recovery action discards pre-existing user edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-013 — Refactor Consumer — Record a successful constant extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** a supported constant extraction has an eligible clean tracked baseline
**When** a Refactor Consumer applies it with journaling enabled
**Then** one applied operation records every modified source path
**And** the recorded content matches the successful constant insertion and selected replacement

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

### LCON-014 — Refactor Consumer — Undo a recorded constant extraction safely

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-051

**Given** an applied constant extraction is recorded in operation history
**When** a Refactor Consumer requests undo
**Then** unchanged recorded output is restored to the original expression and source
**And** conflicting later edits cause a refusal that preserves those edits

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@bdfbb7b. No evidence found: selected expression to local constant extraction.

## Feature: Explicit Private Declaration Deletion

### DDEL-001 — Refactor Consumer — Delete an explicitly selected private function

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** a Refactor Consumer selects a private top-level function with no references outside that declaration
**When** the Refactor Consumer applies declaration deletion to its name position
**Then** only the selected declaration is removed
**And** references wholly inside the removed declaration do not prevent its deletion

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-002 — Refactor Consumer — Delete an unused private type declaration

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** a Refactor Consumer selects one unused private top-level type alias or interface
**When** the Refactor Consumer applies declaration deletion
**Then** the selected type declaration is removed
**And** all other declarations remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-003 — Refactor Consumer — Refuse remaining references

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the selected declaration has a reference outside its own removed text, including a mutually dependent declaration
**When** the Refactor Consumer requests deletion
**Then** the operation refuses with reference evidence
**And** no source content or applied history changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-004 — Refactor Consumer — Protect public and dispatched entrypoints

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the target is exported, re-exported or located in a protected package, binary or framework entrypoint
**When** the Refactor Consumer requests deletion
**Then** the operation refuses with the protected status
**And** force does not override the protection

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-005 — Refactor Consumer — Refuse unsafe or ambiguous declaration forms

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the target is absent, ambiguous, nested, ambient, merged, a class, an initialized variable or another unsupported form
**When** the Refactor Consumer requests deletion
**Then** the operation refuses the complete plan
**And** no evaluation-bearing declaration or whole file is removed

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-006 — Refactor Consumer — Preserve unrelated source and comments

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** an eligible declaration has adjacent comments and neighboring source
**When** the Refactor Consumer applies deletion
**Then** all text outside the exact declaration and its unambiguously attached documentation is preserved
**And** ambiguous leading and trailing comments remain

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-007 — Refactor Consumer — Preview deletion evidence and exact edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the Refactor Consumer explicitly selects a deletion target
**When** the Refactor Consumer requests a dry run
**Then** the response describes coverage, references, protected status and exact planned removal
**And** files and operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-008 — Refactor Consumer — Use equivalent public deletion surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the same target and options are supplied through CLI, MCP or the library
**When** the Refactor Consumer requests a deletion plan
**Then** the surfaces expose matching options and structured outcomes
**And** CLI and library apply by default while MCP previews by default

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-009 — Refactor Consumer — Refuse incomplete deletion proof

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** coverage, relevant consumers, binding identity or required typing cannot be proven complete
**When** the Refactor Consumer requests deletion
**Then** the operation refuses before mutation with the incomplete proof identified
**And** force or disabling additional verification cannot bypass the semantic refusal

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-010 — Refactor Consumer — Refuse stale deletion inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** a planned deletion depends on source, configuration, resolution or physical paths that have changed
**When** the Refactor Consumer applies the prepared operation
**Then** the operation refuses before its first write
**And** the newer contents remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-011 — Refactor Consumer — Preserve the deletion worktree boundary

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the worktree contains uncommitted changes and force is absent
**When** the Refactor Consumer applies deletion
**Then** the operation refuses before mutation
**And** dry-run remains available without requiring a clean worktree

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-012 — Refactor Consumer — Recover a failed deletion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** deletion starts with recovery enabled and application or closing verification fails
**When** the operation completes failure handling
**Then** the original source is restored
**And** the result reports failure and no applied journal entry is created

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-013 — Refactor Consumer — Preserve forced dirty-worktree edits after failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** a forced dirty-worktree deletion is applied and closing verification fails
**When** the operation completes failure handling
**Then** existing user edits and the applied change remain under the established disabled-rollback policy
**And** the result truthfully reports failure and disabled rollback

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-014 — Refactor Consumer — Record a successful deletion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the Refactor Consumer applies eligible deletion with journaling enabled on a recoverable baseline
**When** the operation succeeds
**Then** history records the modified source and original content
**And** omitted journaling creates no entry

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-015 — Refactor Consumer — Undo a recorded deletion

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** a recorded deletion has unchanged recorded output and unrelated edits elsewhere
**When** the Refactor Consumer explicitly forces undo under the existing worktree policy
**Then** the exact original source and attached documentation are restored
**And** unrelated edits remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

### DDEL-016 — Refactor Consumer — Refuse unsafe deletion undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-052

**Given** the source changed after a recorded deletion
**When** the Refactor Consumer applies undo
**Then** undo refuses the conflicting restoration
**And** the later source edits and history remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@3153d7c. No evidence found: explicitly selected private declaration deletion.

## Feature: Recursive Directory Relocation

### DIRM-001 — Refactor Consumer — Relocate a nested source-only directory

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** a Refactor Consumer selects a nonempty source-only directory within one package and project
**When** the Refactor Consumer applies explicit directory relocation
**Then** every source file reaches its mapped destination with nested directory structure preserved
**And** the source and target map is deterministic

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-002 — Refactor Consumer — Preview the complete directory operation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the Refactor Consumer selects an eligible source and destination
**When** the Refactor Consumer requests a directory dry run
**Then** the response lists every source and target and the exact final importer edits in stable order
**And** no file, directory or history change occurs

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-003 — Refactor Consumer — Refuse a destination collision

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** any mapped destination or the destination directory conflicts with an existing distinct entry
**When** the Refactor Consumer requests directory relocation
**Then** the entire operation refuses before its first write
**And** force does not authorize replacing the conflicting entry

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-004 — Refactor Consumer — Refuse unsafe directory roots

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the destination is the source, its descendant or outside the declared project and package roots
**When** the Refactor Consumer requests directory relocation
**Then** the operation refuses with a path-boundary explanation
**And** the complete filesystem tree remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-005 — Refactor Consumer — Refuse unsupported tree contents

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the selected tree contains a symlink, special file, asset, configuration file or unsupported source
**When** the Refactor Consumer requests directory relocation
**Then** the complete operation refuses rather than omit an entry
**And** no link is followed or unsupported content moved

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-006 — Refactor Consumer — Refuse multiple ownership boundaries

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the tree or destination spans packages, selected configurations or source membership
**When** the Refactor Consumer requests directory relocation
**Then** the operation refuses the complete map
**And** the existing single-file and batch interfaces remain available

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-007 — Refactor Consumer — Preserve references at final paths

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** source files in the tree depend on each other and have outside importers or barrels
**When** the Refactor Consumer applies the validated directory plan
**Then** relative imports and re-exports resolve to the same identities at their final locations
**And** unrelated source text remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-008 — Refactor Consumer — Relocate a case-only directory name

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the selected directory basename differs only by case from its destination in the same parent
**When** the Refactor Consumer applies relocation on a case-insensitive filesystem
**Then** the final directory spelling and all affected import paths match the destination
**And** no temporary intermediate directory remains

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-009 — Refactor Consumer — Verify one directory transaction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the Refactor Consumer applies a multi-file directory plan with verification enabled
**When** the complete operation executes
**Then** one worktree decision and one before-and-after verification transaction govern the operation
**And** closing verification observes every final path

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-010 — Refactor Consumer — Refuse stale directory plans

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** tree membership, source, consumer, configuration, resolution or destination state changes after planning
**When** the Refactor Consumer applies the prepared directory operation
**Then** the operation refuses before its first write
**And** the newer contents and entries remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-011 — Refactor Consumer — Preserve the directory worktree guard

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the worktree contains uncommitted changes and force is absent
**When** the Refactor Consumer applies directory relocation
**Then** the operation refuses before mutation
**And** dry-run remains available

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-012 — Refactor Consumer — Recover an interrupted directory operation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** directory application or closing verification fails while rollback is enabled
**When** the operation completes recovery
**Then** the original tree spelling, contents and outside importer contents are restored
**And** the result reports failure and the actual recovery outcome

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-013 — Refactor Consumer — Report retained paths on a forced dirty failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** a forced dirty-worktree directory operation fails after writing
**When** the operation completes failure handling with rollback disabled
**Then** the response identifies the actual retained paths without claiming atomic success
**And** pre-existing unrelated edits remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-014 — Refactor Consumer — Journal the complete directory operation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** the Refactor Consumer applies an eligible directory move with journaling enabled
**When** the complete operation succeeds
**Then** one history entry records all affected files and the directory relocation
**And** omitted journaling creates no entry

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-015 — Refactor Consumer — Avoid history for unapplied directory operations

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** a directory operation is previewed, refused before writes or fully rolled back
**When** the operation finishes
**Then** no applied directory history entry is created
**And** existing history remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-016 — Refactor Consumer — Undo a recorded directory relocation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** a recorded directory move has unchanged output and satisfies the existing undo worktree guard
**When** the Refactor Consumer applies undo
**Then** the original directory structure, spelling and outside imports are restored as one unit
**And** later unrelated data is not removed

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-017 — Refactor Consumer — Refuse conflicting directory undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** a recorded output changed or an unrecorded entry was added to the relocated tree
**When** the Refactor Consumer requests undo
**Then** the operation refuses the conflicting restoration under the existing worktree and directory-boundary rules
**And** force cannot authorize moving or deleting an unrecorded tree entry

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-018 — Refactor Consumer — Use matching directory public surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** equivalent source, destination and options are supplied through CLI, MCP or the library
**When** the Refactor Consumer requests directory relocation
**Then** the public surfaces expose matching plans and structured outcomes
**And** CLI and library apply by default while MCP previews and legacy move contracts remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-019 — Refactor Consumer — Refuse incomplete directory reference proof

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** source coverage or module resolution is incomplete or a moved package or binary entrypoint requires a manifest rewrite
**When** the Refactor Consumer requests directory relocation
**Then** the operation refuses the complete plan with the unsupported boundary identified
**And** force or disabling additional verification cannot bypass that refusal

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

### DIRM-020 — Refactor Consumer — Recover a failed directory undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-053

**Given** undo of a directory move fails application or closing verification
**When** undo completes its enabled recovery
**Then** the pre-undo tree and outside source contents are restored
**And** history remains active and the result reports failure

> **Fidelity note — MISSING:** Search performed: src/commands/move.ts and src/commands/registry.ts@bc5b67e. No evidence found: recursive directory relocation through one validated plan.

## Feature: Private Class Member Rename

### PMEM-001 — Refactor Consumer — Rename a private class field

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** a Refactor Consumer selects one supported hash-private or TypeScript private field by position
**When** the Refactor Consumer applies a valid member rename
**Then** the declaration and every supported access to its symbol use the new name
**And** the field retains its privacy and value behavior

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-002 — Refactor Consumer — Rename a private class method

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the Refactor Consumer selects one implemented private class method
**When** the Refactor Consumer applies a valid member rename
**Then** the method declaration and every supported call or reference use the new name
**And** the method body and calling behavior remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-003 — Refactor Consumer — Rename static and captured private accesses

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the selected private member has static accesses or references inside nested closures
**When** the Refactor Consumer applies its rename
**Then** all statically resolved accesses to the selected member follow the new name
**And** instance and static member identities remain distinct

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-004 — Refactor Consumer — Preserve unrelated same-spelled names

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** other classes, lexical bindings or object properties share the selected member spelling
**When** the Refactor Consumer applies a private member rename
**Then** only references resolving to the selected member change
**And** unrelated names, comments and strings remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-005 — Refactor Consumer — Preserve private name syntax

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the Refactor Consumer supplies a selected position and old and new member names
**When** the Refactor Consumer requests private member rename
**Then** a mismatched old name or invalid new spelling refuses before writes
**And** a valid rename preserves the selected hash-private or TypeScript private form

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-006 — Refactor Consumer — Refuse member collisions or capture

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the replacement would collide with another member or capture a reference under a nested private name
**When** the Refactor Consumer requests private member rename
**Then** the complete rename refuses with a conflict explanation
**And** force does not permit partial or captured edits

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-007 — Refactor Consumer — Refuse unsupported member declarations

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the selection has unsupported visibility, accessors, decorators, merging, overloads or inheritance semantics
**When** the Refactor Consumer requests private member rename
**Then** the complete operation refuses before writes
**And** the refusal identifies the unsupported declaration boundary

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-008 — Refactor Consumer — Refuse incomplete private reference coverage

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** computed, string-key, reflective or unresolved access prevents a complete proof of the selected member references
**When** the Refactor Consumer requests private member rename
**Then** the entire operation refuses rather than silently omit an access
**And** force or disabling additional verification cannot bypass this proof

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-009 — Refactor Consumer — Preview exact private member edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the Refactor Consumer selects an eligible private member and replacement
**When** the Refactor Consumer requests dry-run
**Then** the response contains the exact edits that apply would make
**And** no source or operation history changes

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-010 — Refactor Consumer — Refuse stale private member inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** source membership, contents, configuration, physical paths or compiler context changed after planning
**When** the prepared private member operation reaches application
**Then** the operation refuses before its first write
**And** the newer user contents remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-011 — Refactor Consumer — Preserve the private rename worktree guard

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the worktree contains uncommitted changes and force is absent
**When** the Refactor Consumer applies a private member rename
**Then** the operation refuses before mutation
**And** dry-run remains available

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-012 — Refactor Consumer — Recover a failed private member rename

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** private member application or closing verification fails while rollback is enabled
**When** the operation completes recovery
**Then** all operation source changes are restored and unrelated edits are preserved
**And** the result reports failure and the actual recovery outcome

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-013 — Refactor Consumer — Preserve forced dirty recovery policy

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** a forced dirty-worktree private member rename fails after writing
**When** the operation completes failure handling
**Then** the existing disabled-rollback policy retains the applied changes
**And** the result reports failure without claiming rollback or discarding unrelated work

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-014 — Refactor Consumer — Journal a private member rename

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** the Refactor Consumer enables journaling for an eligible private member rename
**When** the changed operation succeeds
**Then** one history entry records every modified source path
**And** omitted journaling and a no-op create no entry

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-015 — Refactor Consumer — Avoid history for unapplied private renames

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** a private member operation is previewed, refused or fully rolled back
**When** the operation finishes
**Then** no applied history entry is created
**And** existing history remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-016 — Refactor Consumer — Undo a private member rename

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** a recorded private member rename satisfies the existing undo worktree and output guards
**When** the Refactor Consumer applies undo
**Then** all recorded member edits return to their original source contents
**And** unrelated user contents are preserved

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-017 — Refactor Consumer — Refuse conflicting private rename undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** a recorded private rename output changed after application
**When** the Refactor Consumer requests undo without the existing explicit override
**Then** undo refuses the conflicting restoration
**And** the newer contents and active history remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

### PMEM-018 — Refactor Consumer — Use matching private rename surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-054

**Given** equivalent position-selected private member options are supplied through CLI, MCP or library
**When** the Refactor Consumer requests rename
**Then** all surfaces expose matching exact edits and structured outcomes
**And** MCP defaults to preview and legacy exported, lexical and propagation modes remain compatible

> **Fidelity note — MISSING:** Search performed: src/commands/rename-binding.ts and src/core/lexical-rename.ts@dd051eb. No evidence found: private class member rename.

## Feature: Local Constant Inlining

### LINL-001 — Refactor Consumer — Select one local constant by identity

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** a Refactor Consumer selects a local constant declaration or its sole resolved read by position
**When** the Refactor Consumer previews local constant inlining
**Then** the response identifies the selected declaration and replacement
**And** unrelated same-spelled bindings remain outside the plan

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-002 — Refactor Consumer — Inline a closed primitive expression

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** one eligible local constant has a closed primitive initializer and an adjacent supported pure consumer
**When** the Refactor Consumer applies local constant inlining
**Then** the initializer replaces its single resolved read
**And** only the selected declaration is removed

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-003 — Refactor Consumer — Preserve precedence and type inference

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** an eligible constant read occurs inside a supported consuming expression
**When** the Refactor Consumer applies local constant inlining
**Then** the replacement preserves operator precedence and inferred types
**And** an unprovable type change refuses before writes

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-004 — Refactor Consumer — Preserve unrelated names

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** other scopes contain bindings with the selected constant spelling
**When** the Refactor Consumer applies local constant inlining
**Then** only the resolved selected read is replaced
**And** unrelated declarations, references and file contents remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-005 — Refactor Consumer — Preserve declaration comments

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** an eligible declaration has surrounding comments or initializer comments
**When** the Refactor Consumer applies local constant inlining
**Then** the source retains those comments exactly once
**And** other declarations and adjacent statement behavior remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-006 — Refactor Consumer — Refuse ambiguous or reused constants

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the selection has writes, multiple reads, type references, destructuring or multiple declarators
**When** the Refactor Consumer requests local constant inlining
**Then** the whole operation refuses before writes
**And** the response explains the unsupported selection

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-007 — Refactor Consumer — Refuse unsafe initializer values

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the initializer has dependency reads, effects, calls, allocation or identity-sensitive values
**When** the Refactor Consumer requests local constant inlining
**Then** the whole operation refuses before writes
**And** force and disabling additional verification do not permit guessed equivalence

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-008 — Refactor Consumer — Refuse changed evaluation boundaries

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the read crosses declaration order, intervening evaluation, a closure, loop or conditional boundary
**When** the Refactor Consumer requests local constant inlining
**Then** the operation refuses instead of changing evaluation timing
**And** the selected declaration and consumer remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-009 — Refactor Consumer — Require complete typed proof

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the selected source has incomplete or suppressed typing or an unsupported declaration context
**When** the Refactor Consumer requests local constant inlining
**Then** the entire operation refuses before mutation
**And** optional verification settings do not bypass mandatory semantic proof

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-010 — Refactor Consumer — Preview exact constant inlining edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the Refactor Consumer selects an eligible local constant
**When** the Refactor Consumer requests dry-run
**Then** the response contains the exact edits that application would make
**And** source files and operation history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-011 — Refactor Consumer — Refuse stale constant inlining inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** source membership, contents, configuration, physical paths or compiler inputs changed after planning
**When** the prepared constant inlining operation reaches application
**Then** the operation refuses before its first write
**And** newer user contents remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-012 — Refactor Consumer — Preserve the constant inlining worktree guard

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the worktree contains uncommitted changes and force is absent
**When** the Refactor Consumer applies local constant inlining
**Then** the operation refuses before mutation
**And** dry-run remains available

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-013 — Refactor Consumer — Recover failed constant inlining

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** constant inlining application or closing verification fails while rollback is enabled
**When** the operation completes recovery
**Then** all operation source edits are restored and unrelated edits are preserved
**And** the result reports failure and the actual recovery outcome

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-014 — Refactor Consumer — Preserve forced dirty inlining recovery

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** a forced dirty-worktree constant inlining operation fails after writing
**When** the operation completes failure handling
**Then** the established disabled-rollback policy retains the applied changes
**And** the result reports failure without claiming rollback or discarding unrelated work

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-015 — Refactor Consumer — Journal successful constant inlining

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** the Refactor Consumer enables journaling for eligible local constant inlining
**When** the changed operation succeeds
**Then** one history entry records every modified source path
**And** omitting journaling creates no entry

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-016 — Refactor Consumer — Avoid history for unapplied constant inlining

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** constant inlining is previewed, refused or fully rolled back
**When** the operation finishes
**Then** no applied history entry is created
**And** existing history remains unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-017 — Refactor Consumer — Undo local constant inlining

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** recorded constant inlining satisfies the established undo worktree and output guards
**When** the Refactor Consumer applies undo
**Then** the original declaration and read are restored
**And** unrelated user contents remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-018 — Refactor Consumer — Refuse conflicting constant inlining undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** a recorded constant inlining output changed after application
**When** the Refactor Consumer requests undo without the established explicit override
**Then** undo refuses the conflicting restoration
**And** newer contents and active history remain intact

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

### LINL-019 — Refactor Consumer — Use matching constant inlining surfaces

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-055

**Given** equivalent selected-constant options are supplied through CLI, MCP or library
**When** the Refactor Consumer requests local constant inlining
**Then** all surfaces expose matching exact edits and structured outcomes
**And** MCP defaults to preview and existing barrel inlining remains compatible

> **Fidelity note — MISSING:** Search performed: src/commands/inline.ts and src/commands/registry.ts@a8c80dd. No evidence found: local constant inlining.

## Feature: Class Interface Extraction

### CINT-001 — Refactor Consumer — Extract only selected public fields and methods

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a Refactor Consumer selects public instance fields and methods of one supported class
**When** the Refactor Consumer extracts a named interface
**Then** the interface contains exactly the selected member contracts in source order
**And** unselected class members remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-002 — Refactor Consumer — Preserve optional and readonly contracts

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** selected class members include optional methods or optional or readonly properties
**When** the Refactor Consumer extracts a named interface
**Then** the corresponding interface members preserve those modifiers
**And** method parameters retain their optional and rest contracts

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-003 — Refactor Consumer — Retain existing implements entries

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a supported class already implements one or more contracts
**When** the Refactor Consumer extracts a named interface
**Then** the class also implements the new interface
**And** existing implements entries and member implementation text remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-004 — Refactor Consumer — Preserve existing type references

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** selected supported members use explicit local or imported type references
**When** the Refactor Consumer extracts a named interface
**Then** the interface retains those references with the same meaning
**And** existing imports and consumer assignments remain valid

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-005 — Refactor Consumer — Preserve runtime behavior and source comments

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a supported class has member comments, method bodies and field initializers
**When** the Refactor Consumer extracts a named interface
**Then** the original class implementation and its comments remain intact
**And** the class retains its runtime behavior

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-006 — Refactor Consumer — Refuse invalid or colliding selection

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** the requested class position, interface name or member list is invalid, ambiguous, empty, duplicate or colliding
**When** the Refactor Consumer requests interface extraction
**Then** the operation reports the invalid selection
**And** no file or applied history changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-007 — Refactor Consumer — Refuse unsupported selected member kinds

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** the selection contains a private, protected, static, accessor, constructor, parameter-property, computed or overloaded member
**When** the Refactor Consumer requests interface extraction
**Then** the operation reports the unsupported member
**And** no file or applied history changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-008 — Refactor Consumer — Refuse unsupported class and signature context

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** the selected class or method depends on generics, inheritance, declaration merging, ambient context, decorators or unsupported this types
**When** the Refactor Consumer requests interface extraction
**Then** the operation reports the unsupported context
**And** no file or applied history changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-009 — Refactor Consumer — Refuse unnameable or incomplete contract types

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** the selected contract cannot be represented with complete types and no any fallback
**When** the Refactor Consumer requests interface extraction
**Then** the operation refuses the unproven contract
**And** no file or applied history changes

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-010 — Refactor Consumer — Preserve inferred member assignability

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** selected supported members have nameable inferred types
**When** the Refactor Consumer extracts a named interface
**Then** the emitted contract preserves the inferred member types
**And** the class and existing consumers remain assignable without new diagnostics

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-011 — Refactor Consumer — Preview exact edits without applying

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a Refactor Consumer has a valid interface extraction request
**When** the Refactor Consumer previews the request
**Then** the result contains the exact planned interface and implements edits
**And** files and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-012 — Refactor Consumer — Refuse stale or aliased inputs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a selected source, project, compiler input or physical file identity changes after planning
**When** the system checks the interface extraction plan before writing
**Then** the operation reports stale or unsafe input
**And** no planned write or applied history is produced

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-013 — Refactor Consumer — Retain the worktree policy

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** an interface extraction request fails the established worktree guard
**When** the Refactor Consumer attempts to apply it
**Then** the operation reports the worktree refusal
**And** unrelated user edits and applied history remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-014 — Refactor Consumer — Recover a failed guarded mutation

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a clean or supported non-Git extraction has a recoverable checkpoint
**When** the system encounters a partial apply or closing verification failure
**Then** the operation restores its original affected contents
**And** unrelated files remain unchanged and no applied history is recorded

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-015 — Refactor Consumer — Retain forced-dirty recovery boundaries

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a forced interface extraction begins with existing dirty work
**When** the system encounters a verification or apply failure
**Then** the result reports the established retained-edit recovery outcome
**And** the operation does not erase pre-existing work or record a successful history entry

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-016 — Refactor Consumer — Record successful opted-in extraction

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a valid interface extraction is eligible for opted-in operation history
**When** the Refactor Consumer applies it successfully with history enabled
**Then** one applied operation records the selected class, members and every changed path
**And** preview, refusal and fully restored failure are absent from applied history

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-017 — Refactor Consumer — Keep history optional

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a valid interface extraction request does not enable operation history
**When** the Refactor Consumer applies it successfully
**Then** the interface and implements edits are applied
**And** no operation history entry is created

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-018 — Refactor Consumer — Undo the recorded contract change

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a recorded successful extraction has unchanged recorded output
**When** the Refactor Consumer undoes that operation
**Then** the original source contents are restored
**And** unrelated files remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-019 — Refactor Consumer — Preserve later edits during undo

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** a recorded extraction output has later edits or violates the undo worktree policy
**When** the Refactor Consumer requests ordinary undo
**Then** undo reports the conflict
**And** the later edits remain unchanged

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

### CINT-020 — Refactor Consumer — Match public interfaces and default preview

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-056

**Given** equivalent interface extraction inputs are supplied through CLI, MCP or library
**When** the Refactor Consumer invokes the operation
**Then** the surfaces expose matching selection and structured outcomes
**And** MCP defaults to preview while CLI and library retain explicit apply semantics

> **Fidelity note — MISSING:** Search performed: src/commands/registry.ts and src/index.ts@a8c80dd. No evidence found: selected class interface extraction.

## Feature: Read-only refactor previews

### PREV-001 — Refactor Consumer — Preview against pending work

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** DRIFTED | **Sources:** SRC-057

**Given** a supported refactor targets a Git worktree containing staged, unstaged or untracked changes
**When** the Refactor Consumer requests a read-only preview without force, including MCP's default preview
**Then** the operation returns its normal plan against the current source contents
**And** existing files, directories, user edits, the Git index and operation history remain unchanged even when journaling is requested

> **Fidelity note — DRIFTED:** Expected: preview remains available with pending work. Observed: MCP blocks it. Gap: adapter policy. Evidence: issue 303 at source 6050761.

### PREV-002 — Refactor Consumer — Inspect semantic refusals with pending work

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** DRIFTED | **Sources:** SRC-057

**Given** a proposed refactor is semantically unsafe or conflicts with current code in a dirty worktree
**When** the Refactor Consumer requests a read-only preview without force
**Then** the result reports the actual semantic or conflict refusal rather than requiring a clean checkout
**And** no source, directory, index or operation-history change occurs

> **Fidelity note — DRIFTED:** Expected: the semantic refusal remains visible. Observed: MCP replaces it with a worktree refusal. Gap: adapter policy. Evidence: issue 303 at source 6050761.

## Feature: Workspace organisation and mock cleanup

### WSH-001 — Workspace Consumer — Retain single-project behavior

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** VERIFIED | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a project belongs to a workspace
**When** the Workspace Consumer requests organise or mock cleanup without enabling workspace mode
**Then** the command retains its single-project scope, report shape and defaults
**And** single-project mock fixes keep their existing verification and recovery policy

### WSH-002 — Workspace Consumer — Use workspace context within a requested directory

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a sibling package supplies usage or target information for a source under the requested directory
**When** the Workspace Consumer requests a workspace report for that directory
**Then** the report uses sibling evidence and lists findings only inside the requested directory
**And** the report identifies its absolute normalized directory and workspace root

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: use workspace context within a requested directory.

### WSH-003 — Workspace Consumer — Select a project anchor

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** the requested directory and an explicit project directory or configuration file are inside the same workspace
**When** the Workspace Consumer requests a workspace report from that project
**Then** discovery starts at the project directory or the configuration file’s directory
**And** the selected project and declared members contribute their applicable configurations and references

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: select a project anchor.

### WSH-004 — Workspace Consumer — Reject invalid selection

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** an explicit project is invalid, workspace discovery fails or the requested directory is outside the selected workspace
**When** the Workspace Consumer requests a workspace report
**Then** the result explains the failure without switching workspaces or reporting a clean scan
**And** no file changes

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: reject invalid selection.

### WSH-005 — Workspace Consumer — Scan members without a root configuration

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a workspace has no root configuration and its members have usable configurations
**When** the Workspace Consumer requests a report at the workspace root
**Then** the report includes findings from all member packages
**And** a missing root configuration alone does not reduce coverage

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: scan members without a root configuration.

### WSH-006 — Workspace Consumer — Identify fallback coverage

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a valid project has no enclosing workspace or belongs to a workspace with no declared members
**When** the Workspace Consumer requests a workspace report
**Then** the report identifies the single-project fallback and its reason
**And** the workspace root is absent when no workspace was discovered

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: identify fallback coverage.

### WSH-007 — Workspace Consumer — Account for overlapping sources

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** multiple selected configurations include the same file
**When** the Workspace Consumer repeats an unchanged workspace report
**Then** canonical package and configuration paths appear in stable path order with status and unique scanned-file counts
**And** findings appear once in source path, position and finding-key order
**And** identities and totals remain stable across scans

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: account for overlapping sources.

### WSH-008 — Workspace Consumer — Distinguish a clean scan

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** every selected package and configuration can be scanned and there are no findings
**When** the Workspace Consumer requests a workspace report
**Then** the report confirms complete coverage and zero findings
**And** the command succeeds

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: distinguish a clean scan.

### WSH-009 — Workspace Consumer — Explain partial coverage

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** one project can be scanned and a selected package or configuration cannot be fully scanned
**When** the Workspace Consumer requests a workspace report
**Then** the partial result keeps usable findings and identifies each omission or failure by path and reason
**And** an unreadable or nameless package remains identifiable by its manifest path
**And** the result signals incomplete coverage separately from unsupported mock factories

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: explain partial coverage.

### WSH-010 — Workspace Consumer — Report total failure

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** none of the selected projects can be analysed
**When** the Workspace Consumer requests a workspace report
**Then** the result reports failure with the available coverage and causes
**And** it never presents zero findings as a clean scan

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: report total failure.

### WSH-011 — Workspace Consumer — Expose incomplete outcomes on every surface

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a workspace scan is partial or fails
**When** the Workspace Consumer reads the result
**Then** the CLI exits nonzero and preserves structured evidence when JSON was requested
**And** MCP returns an error with the available evidence
**And** the library exposes the incomplete outcome or a descriptive input error

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: expose incomplete outcomes on every surface.

### WSH-012 — Workspace Consumer — Keep organisation advice package-local

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P2 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** different packages contain files with the same basename and share an importer
**When** the Workspace Consumer requests workspace organisation advice
**Then** matching names across packages alone cause no collision warning
**And** any suggested relocation stays in the owning package and respects existing exclusions
**And** incomplete consumer coverage prevents unconditional relocation advice

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: keep organisation advice package-local.

### WSH-013 — Workspace Consumer — Check mocks against sibling exports

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a supported mock inside the directory targets a sibling module with known exports
**When** the Workspace Consumer requests workspace mock cleanup
**Then** the report keeps keys exported by that target and identifies only proven orphan keys
**And** unsupported factories keep their distinct skip reasons

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: check mocks against sibling exports.

### WSH-014 — Workspace Consumer — Preserve uncertain mock keys

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** the target of a mock is missing or cannot be analysed reliably
**When** the Workspace Consumer requests workspace mock cleanup
**Then** the result explains why the target could not be assessed
**And** the report makes no orphan claim for that target

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: preserve uncertain mock keys.

### WSH-015 — Workspace Consumer — Preview without writing

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a workspace contains a mock factory with a proven orphan key
**When** the Workspace Consumer requests a report or a dry run, including the default MCP request
**Then** the result identifies the orphan without changing files, the Git index or operation history
**And** an explicit request to disable fixing always preserves the files

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: preview without writing.

### WSH-016 — Workspace Consumer — Refuse unsafe workspace fixes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** coverage is incomplete, a selected target is uncertain or a workspace fix would lack verification
**When** the Workspace Consumer requests workspace mock fixes
**Then** the result explains the refusal before any write
**And** force cannot override the refusal

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: refuse unsafe workspace fixes.

### WSH-017 — Workspace Consumer — Protect pending changes

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a workspace has pending changes or cannot establish a rollback-safe worktree
**When** the Workspace Consumer requests workspace mock fixes even with force
**Then** the operation refuses before writing and preserves the caller’s files and index

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: protect pending changes.

### WSH-018 — Workspace Consumer — Reject stale or out-of-scope edits

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a proposed mock edit no longer matches its source or escapes the requested directory or owning package
**When** the Workspace Consumer applies a workspace cleanup plan
**Then** the operation rejects the unsafe plan before writing
**And** unrelated files and edits stay intact

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: reject stale or out-of-scope edits.

### WSH-019 — Workspace Consumer — Apply proven mock repairs

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a clean workspace has complete coverage and supported mock orphans inside the requested directory
**When** the Workspace Consumer explicitly applies workspace mock cleanup
**Then** only proven orphan keys inside that directory are removed
**And** verification compares diagnostics before and after in each selected configuration and tolerates unchanged pre-existing errors
**And** the successful result identifies every changed file and verification outcome

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: apply proven mock repairs.

### WSH-020 — Workspace Consumer — Require baseline verification

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a selected configuration cannot complete its baseline type check
**When** the Workspace Consumer applies workspace mock cleanup
**Then** the operation reports incomplete verification and writes no file

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: require baseline verification.

### WSH-021 — Workspace Consumer — Recover a failed workspace write

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a later mock write will fail after another file has been changed
**When** the Workspace Consumer applies workspace mock cleanup
**Then** the operation restores its changed files across packages and identifies the write failure
**And** unrelated edits remain intact

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: recover a failed workspace write.

### WSH-022 — Workspace Consumer — Recover from a regression

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a proposed mock cleanup would introduce a new diagnostic in a selected configuration
**When** the Workspace Consumer applies workspace mock cleanup
**Then** the operation restores all files changed by the cleanup
**And** the result identifies the affected configuration and new diagnostic

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: recover from a regression.

### WSH-023 — Workspace Consumer — Recover from incomplete verification

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a selected configuration cannot complete the post-write type check
**When** the Workspace Consumer applies workspace mock cleanup
**Then** the operation restores all files changed by the cleanup
**And** the result identifies the incomplete check and reports recovery status

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: recover from incomplete verification.

### WSH-024 — Workspace Consumer — Disclose incomplete recovery

**Delivery:** V1 | **Decision:** DECIDED | **Priority:** P1 | **Fidelity:** MISSING | **Sources:** SRC-038, SRC-065, SRC-066

**Given** a cleanup failure leaves a file that cannot be safely restored
**When** the Workspace Consumer applies workspace mock cleanup
**Then** the operation reports the original failure and each unrestored path
**And** it preserves intervening user changes and makes no claim of complete rollback

> **Fidelity note — MISSING:** Search performed: organise and mock cleanup on CLI, MCP and library at be2c45b8b9. No evidence found: disclose incomplete recovery.

## Validation Receipts

| Layer | Status | Receipt | Current artifact |
|---|---|---|---|
| Structure | PASS | STRUCT-20261219-024 | [.requirements-status.json](.requirements-status.json) `validation.structure` |
| Document quality | PASS | QUALITY-20261219-024 | [.requirements-status.json](.requirements-status.json) `validation.documentQuality` |
| Implementation | NOT RUN | — | [.requirements-status.json](.requirements-status.json) `validation.implementation` |

The canonical validator, manual product-contract review, and implementation audit are
independent. Counts, hashes, source commit, validator identities, timestamps, warning dispositions, and
evidence summaries live only in the derived status artifact. Exact invocations remain in transient task or CI logs.
The completed migration audit remains archived. The committed lexical audit is recorded in
[the focused rename report](docs/requirements-audits/2026-12-03-lexical-rename.md).
The committed propagation audit is recorded in
[the focused propagation report](docs/requirements-audits/2026-12-03-export-propagation.md).
The committed export-conversion audit is recorded in
[the focused conversion report](docs/requirements-audits/2026-12-03-export-conversion.md); the full revised contract awaits implementation review.
