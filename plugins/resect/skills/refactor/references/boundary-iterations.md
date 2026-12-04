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
2. **Choose one boundary.** Prefer changes with a clear owner, an observable
   improvement, and focused verification. Record the existing behavior and
   public contracts to preserve. Several moves or import edits that establish
   one boundary count as one iteration.
3. **Preview and apply.** Follow the [refactor skill](../SKILL.md) for Resect
   previews, application, verification options, and recovery. Use Resect for
   supported transformations and record any genuinely unsupported residual.
   Resolve tool refusals through the skill's safety workflow.
4. **Verify and count.** Review the actual diff and rerun the relevant analysis
   to confirm the intended dependency, ownership, or duplication change. Run
   focused checks for affected consumers. For public entrypoints, verify the
   affected imports and runtime exports after rebuilding generated outputs when
   applicable. Count the iteration only after application and verification pass.
   Leave previews, skipped candidates, failed checks, and rolled-back changes
   out of the completed count.
5. **Repeat from the current tree.** Refresh findings and previews invalidated
   by earlier edits. Keep a running record of each boundary, its resulting
   owner, the Resect operation applied, and the verification result. Try other
   in-scope candidates if a boundary cannot be changed safely.

Stop at the target or when the scope yields no more safe, meaningful changes.
Before reporting completion, review the combined diff and run the relevant
package or workspace checks. Report the verified count against the target,
the boundaries changed, the checks and their results, and any specific blockers
that caused a shortfall.
