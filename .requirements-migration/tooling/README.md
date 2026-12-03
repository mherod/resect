# Migration tooling evidence

The repository owner selected the full migration workflow on 2026-12-03 after
the installed inventory classified a wrapped ground-truth prose line as an
orphan BDD step. The live requirements and prior status log stay frozen until
the guarded cutover.

The source contains 104 canonical scenario records. Its line 24 begins with the
lowercase conjunction `and`, continuing the preceding ordinary paragraph.
The installed structural validator passes; the inventory's case-insensitive
step matcher alone reports the prose line as an orphan.

`migrate-requirements-prose.patch` corrects deterministic inventory in a
task-local copy of the installed generate-requirements tool. It only recognizes
an unformatted lowercase continuation after ordinary prose, outside a feature.
Standalone, formatted, uppercase, and actual step-sequence orphan steps remain
blocking. The scenario extraction, source hashes, mapping, review, status-log,
archive and atomic-cutover checks are unchanged.

The new wrapped-prose regression failed before the correction. The complete
migration self-test passed afterward, including four additional genuine-orphan
cases and the existing source-hash, zero-loss, status, archive and cutover tests.
The corrected inspection retains all 104 source records and the exact original
requirements SHA-256, with no orphan clause.

Tool identities:
- Installed migration script SHA-256: `0d468e78a031c0f3e8fbd387ee9259b531f0172b33fc0d63fa2c75c46cb97d36`.
- Corrected migration script SHA-256: `dc4a88323526b3797137f52d41a1a1059a404c645c5df600434ac2e6ed0b70be`.
- Unmodified installed and task-local strict validator SHA-256: `8d3ebb400c5f64f5c6a0b3a03ccbac715b25591af82f8d7f7dc2eee548844128`.
- Frozen requirements SHA-256: `0fb4a8fbb5f90fca44cbb8581eb381ef4a9655c6609bd0c70b74147259f9321d`.

To reproduce, copy the installed generate-requirements skill into a scratch
directory, verify the original migration-script hash, apply this patch with
that directory as its root, and run its migration self-test. No global skill
installation was changed. The final live document must also pass the
unmodified installed canonical assertion and strict status-log validator.

This tooling correction does not replace the requested migration: every
original scenario still requires fresh clause evidence and preservation
review, with three independent passing candidate receipts before cutover.
