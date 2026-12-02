# Installed Linux acceptance for #261

Verified at **2026-12-02 00:37:42 UTC** for
[#261](https://github.com/mherod/resect/issues/261).

| Evidence | Observed value |
| --- | --- |
| Operating system | Ubuntu 24.04.5 LTS, Linux 6.8.0-147-generic |
| Architecture | ARM64 (`aarch64`) |
| Runtime | Bun 1.3.14 |
| Package manager | pnpm 12.13.0 |
| Installed package | `@mherod/resect@1.9.0` |
| Registry | `https://registry.npmjs.org` |
| Fixture | 800 TypeScript files in a deterministic import chain |
| Invocation | Isolated prefix's `node_modules/.bin/resect audit ... --json` |
| Timeout | 60 seconds, enforced by GNU `timeout` |
| Audit result | Exit 0 in 398 ms; 239 stdout bytes; 0 stderr bytes |
| Report coverage | 800 files, 0 skipped files, 0 warnings |

The guest ran in a temporary Lima 2.3.0 VM with two CPUs and 2 GiB RAM.
No host directories were mounted. The CLI version check returned
`resect v1.9.0`, and an independent filesystem count confirmed 800 source files.
The timings are observations from this smoke check, not a performance target.

## Published artifact

The authoritative registry reported `latest` as `1.9.0`, published at
`2026-10-21T13:55:41.886Z`. pnpm installed that exact version from
`https://registry.npmjs.org/@mherod/resect/-/resect-1.9.0.tgz` with lifecycle
scripts disabled. No publication or dist-tag change was needed.

- Tarball SHA-256:
  `b2773ee52f3dc50551814534924acb1bd87af0b78c3dc4e11acb1aaac1c5bbd7`
- Registry integrity, independently matched against the downloaded tarball:
  `sha512-X+tIY9dzB8Flr4ybbWeYG0l1KyY2APM/YxSQj0P9grq4OuR8/yxgbZE6n4XZCIpVnjQDXYcFB/+O7DN9q54D/A==`
- `src/core/analysis-workers.ts` SHA-256, identical in the tarball and the
  installed Linux package:
  `4a2bf262a34c7e13340024011107265d0d91e8a15a11902039791ea63d3a9f1f`

The published worker source contains the `!lifecycle.exited` guard before
`worker.terminate()`. Source inspection establishes the guard's presence;
the installed CLI check establishes completion of the large Linux audit.

## Captured audit stdout

SHA-256: `3f4def51e45d49e957eefc181f45ae2a4bb844e38c930ecbd8e8b0075245b421`

```json
{
  "totalFiles": 800,
  "skippedFileCount": 0,
  "skippedFiles": [],
  "excludedGeneratedFileCount": 0,
  "excludedGeneratedFiles": [],
  "cycles": [],
  "highFanOut": [],
  "highFanIn": [],
  "largeExportSurface": [],
  "warnings": []
}
```

## Reproduce

On Linux with Bun 1.3.14, pnpm and GNU `timeout` on `PATH`:

```sh
RESECT_ACCEPTANCE_ROOT=$(mktemp -d)
mkdir "$RESECT_ACCEPTANCE_ROOT/installed"
pnpm --dir "$RESECT_ACCEPTANCE_ROOT/installed" add --ignore-scripts \
  --save-exact --registry=https://registry.npmjs.org @mherod/resect@1.9.0
bun scripts/smoke/published-linux-audit.ts \
  "$RESECT_ACCEPTANCE_ROOT/installed" "$RESECT_ACCEPTANCE_ROOT/results"
```

The [acceptance script](../../scripts/smoke/published-linux-audit.ts) retains
the fixture, version output, audit stdout/stderr and `receipt.json` in the
directory it prints. It requires the expected runtime and package version,
a successful installed CLI exit, valid JSON, complete coverage and no warnings.

A Linux negative control returned exit 0 with empty audit stdout. The script
correctly reported failure and exited 1. A macOS invocation was also rejected
before fixture creation, preventing host-only results from satisfying this check.
