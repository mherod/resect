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

## Apply a verified batch

Use `refactor-batch` for compatible declaration moves, JSX extractions, and
explicit named import substitutions. Supply one manifest with a workspace root
and ordered steps. Each step sees the exact proposed source from earlier
steps, so use offsets and selectors for that state. Review the combined writes
before applying. Opt into `preserveSourceExport` on declaration moves that
need to keep their old public binding, or supply the old and new module and
export names for a `substitute-import` step. Substitution preserves the local
binding and checks its type contract. If the old function returns a wrapper
object and the new function returns one of its properties directly, supply
`returnProperty` with that property name. Resect supports plain single-property
destructuring and checks the replacement call before planning the edit.
Inspect the reported test and story
references before changing what they assert.

```json mcp-call
{
  "name": "refactor-batch",
  "arguments": {
    "action": "preview",
    "manifest": {
      "root": "/repo",
      "rebuild": true,
      "steps": [
        {
          "kind": "substitute-import",
          "file": "apps/web/status.tsx",
          "fromModule": "./legacy-status",
          "fromName": "useStatus",
          "toModule": "@repo/ui/adapters",
          "toName": "useStatus",
          "boundary": {
            "owner": "UI adapters",
            "rule": "The status view uses the public adapter without depending on the legacy module.",
            "measure": {
              "kind": "dependency",
              "from": "apps/web/status.tsx",
              "to": "apps/web/legacy-status.ts"
            }
          }
        }
      ]
    }
  }
}
```

Use MCP `action: "start"` with the same manifest to apply on a clean
worktree. Poll `action: "status"` with the returned `id`. Save the returned
`checkpointPath`. The job status belongs to the running MCP server, while the
checkpoint becomes available on disk before the first write. To run a long
preview as a job, use `action: "start"` with `dryRun: true`. The CLI takes
the same manifest as a JSON file and
waits for completion. Use the optional `rebuild` setting when generated output
needs refreshing. It runs affected workspace build scripts once in dependency
order. The batch checks TypeScript diagnostics before and after across the
selected projects.

The evidence reports static dependency or cycle changes per requested
measurement. Preview measurements are predictions. The verified count requires
a successful apply and a reduction that still holds at the end of the batch
relative to its original baseline.
Keep the focused behavior tests in the iteration evidence.

If recovery is incomplete, keep the checkpoint path and inspect the pending
files before editing them. After resolving the disk or filesystem problem,
use MCP `action: "recover"` with the same `root` and the `checkpoint` path, or
run `resect refactor-batch recover <root> <checkpoint>`. Recovery restores
source files and preserves newer edits. If a build ran before rollback,
rebuild the packages listed in `rebuildAfterRecovery` from the restored source
before relying on generated artifacts. When recovery loads a checkpoint from
disk, the list includes every planned build because the checkpoint cannot tell
which builds had started before the interruption.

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
