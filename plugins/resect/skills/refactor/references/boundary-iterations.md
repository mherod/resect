# Boundary-focused refactoring iterations

Use this workflow when the user asks to apply a series of boundary-focused
changes. Use their requested count, defaulting to **20** when they leave it
open. For “N more,” start a fresh count and retain the earlier work as the
baseline. Respect the requested scope and record the target and starting Git
state before applying changes.

1. **Find candidates.** Use scoped Resect analysis to identify import cycles,
   mixed responsibilities, contracts owned by their consumers, and duplicate
   implementations with the same semantics. Trace the affected consumers and
   package entrypoints. For each plausible candidate, state which module should
   own the responsibility and what dependency or duplication the change removes.
2. **Choose one boundary.** Name the intended owner and state the rule the
   change should enforce. Measure the baseline using the guidance below.
   Record the existing behavior and public contracts to preserve. Several
   moves or import edits that establish one boundary count as one iteration.
3. **Preview and apply.** Follow the [refactor skill](../SKILL.md) for Resect
   previews, application, verification options, and recovery. Use Resect for
   supported transformations and record any genuinely unsupported residual.
   Resolve tool refusals through the skill's safety workflow.
4. **Verify and count.** Review the actual diff and rerun the relevant analysis
   to confirm the intended dependency, ownership, or duplication change. Run
   focused checks for affected consumers. For public entrypoints, verify the
   affected imports and runtime exports after rebuilding generated outputs when
   applicable. Count the iteration after the measured boundary improves and
   the behavior and public contract checks pass.
   Leave previews, skipped candidates, failed checks, and rolled-back changes
   out of the completed count.
5. **Repeat from the current tree.** Refresh findings and previews invalidated
   by earlier edits. Keep a running record of each boundary, its resulting
   owner, the rule, the before-and-after measurement, the Resect operation
   applied, and the verification result. Try other in-scope candidates if a
   boundary cannot be changed safely.

Stop at the target or when the scope yields no more safe, meaningful changes.
Before reporting completion, review the combined diff and run the relevant
package or workspace checks. Report the verified count against the target,
the boundaries changed, the checks and their results, and any specific blockers
that caused a shortfall.

## Measure boundary improvement

Prefer reducing dependency violations across the intended boundary. Compare
the same scope, boundary rule, and analysis settings before and after.

| Boundary problem | Measure |
| --- | --- |
| Dependencies on the wrong owner, layer, or private implementation | Count distinct directed dependencies that violate the stated rule. |
| Mutual dependencies | Count modules still participating in the targeted cycle. Check for new cycles in the affected scope. Several reported paths can share one underlying dependency. |
| Duplicate ownership of a rule | Count independent implementations of the same rule. Confirm that affected consumers use the authoritative implementation and that focused tests cover their behavior. |

Use Resect's `audit` for cycles and coupling, `analyze` for direct dependencies,
and `affected` to scope consumer verification. Use raw fan-in and fan-out to
find candidates. A correctly owned contract can gain legitimate consumers
while reducing boundary violations. Record any analysis coverage limits.

Example: The email template owns its input contract. The template can be used
without importing the event handler. Forbidden dependencies went from 1 to 0.
Resect confirmed the import was removed, and template and handler tests passed.
