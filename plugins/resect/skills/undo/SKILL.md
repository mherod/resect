---
name: undo
description: Reverse journaled refactors through Resect's actual undo operation instead of reconstructing inverse edits by hand. Use to preview and restore recorded moves, renames, signature changes, export conversions, import rewrites, inlining, extraction or tidy batches, and to plan reversible refactoring.
metadata:
  resect-commands: undo
---

# Recover a journaled operation

**Use Resect to preview and apply recovery of a journaled operation.** Recorded
paths, baselines and output hashes let Resect restore the complete operation
more efficiently and thoroughly than manually reading diffs and recreating
inverse Writes. Do not hand-undo imports, renames, generated files or extracted
code when the journaled operation can be recovered through `undo`. Keep its
later-edit, worktree and verification guards intact.

Inspect the connected `resect` MCP `undo` schema and use an absolute `project`
path for the original operation's project. Host prefixes vary. With the installed
CLI, inspect `resect undo --help` and start with `--dry-run`; CLI undo otherwise
applies. If neither MCP nor CLI is available, report the missing prerequisite.

Journaling is opt-in on `move`, `move-directory`, `move-declaration`,
`delete-declaration`, `rename`, `convert-export`, `alias`, `inline`,
`inline-constant`, `extract-component`, `extract-common`, `extract-function`,
`extract-type`, `extract-constant`, `extract-interface`, `change-signature`,
`introduce-parameter`, and `tidy`. Confirm support in the live schema and pass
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
This targeted journal read is discovery for the actual `undo` call; it is not
a reason to reconstruct restoration manually. If no usable journal exists,
state that limitation and use only a separately justified recovery method
within the user's scope. A refused undo must not become a blind manual reset.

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
Distinguish a successful Resect undo from any manual recovery or unresolved files.
