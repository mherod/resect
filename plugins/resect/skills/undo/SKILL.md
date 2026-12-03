---
name: undo
description: Preview and undo an operation recorded in Resect's Git-backed journal. Use when the user asks to reverse a journaled file or declaration move, rename, export conversion, import rewrite, barrel inline, extraction, or tidy batch, or to plan reversible refactoring.
metadata:
  resect-commands: undo
---

# Recover a journaled operation

Inspect the connected `resect` MCP `undo` schema and use an absolute `project`
path for the original operation's project. Host prefixes vary. With the installed
CLI, inspect `resect undo --help` and start with `--dry-run`; CLI undo otherwise
applies. If neither MCP nor CLI is available, report the missing prerequisite.

Journaling is opt-in on `move`, `move-declaration`, `rename`, `convert-export`, `alias`, `inline`,
`extract-component`, `extract-common`, and `tidy`. Pass
`journal: true` for the original authorized application, not as an argument to
`undo`. It requires a Git repository with a committed, clean baseline even if
`force` was supplied. Do not commit, stash, or discard unrelated user changes
to satisfy that requirement. Extraction, declaration movement, export conversion, and `rename` with
`--position` or `--propagate` also check every planned write against that baseline
before applying: outside-repository, ignored untracked, symlink and
nested-repository targets cannot be journaled. Other cleanup tools do not expose
journaling.

The journal is `.resect/history.json` under the operation's project root and
retains the latest 20 entries by default. Read it to identify the operation,
entry ID, baseline revision, affected files/moves, and `undoneAt`; there is no
separate journal-list MCP tool. Preserve its metadata and the baseline commit.
An unjournaled operation cannot be recovered by inventing an entry.

Preview `undo` with an explicit ID when one is known. Omitting `id` selects the
latest entry that has not been undone; show which entry was selected before
applying. For example, inspect the latest entry without changing files:

```json mcp-call
{
  "name": "undo",
  "arguments": { "project": "/repo/tsconfig.json", "dryRun": true, "verify": true }
}
```

Check the returned `entry` and `restoredFiles` against the requested recovery.
When the user requested the undo and its scope matches, apply the same selected
entry with `id`, `dryRun: false`, and `verify: true`. Restoration changes both the
index and worktree for existing entry files and removes files created by that
operation. Review staged and unstaged diffs afterward; this does not create a
revert commit or erase Git history.

Undo refuses unrelated worktree changes and entry files whose current content
differs from the recorded post-operation hash. Report those paths rather than
adding `force`, resetting the repository, or undoing an older overlapping entry
blindly. If a later journaled operation overlaps, identify it and stay within the
user's requested recovery scope. A missing baseline, malformed journal, or an
already-undone ID is a blocker, not an empty successful undo.

Inspect MCP `isError`, payload `success`, and `verification`, including new
diagnostics, incomplete verification, and rollback status. A failed verified
undo attempts to restore the state from immediately before undo; do not claim
recovery if rollback also fails. Run relevant project checks and report the
selected operation, restored files, journal status, and remaining changes.
