## Current source reconciliation · 2026-12-16

The current source includes Python syntax analysis, a disposable dependency graph index, categorized memory, local inspection and offline checkpoint management. Existing user changes remain preserved. See RESUME_CHECKPOINT.md and docs/REQUIREMENT_MATRIX.md for remaining work.

## Implementation delta · 2026-12-16

The initial audit below remains the baseline. Subsequent work added regression investigation and restricted Linux isolation, journaled multi-file recovery, experiment workspaces, unified activity, historical comparison and configuration history, local AI and local interoperability. The working tree contains extensive pre-existing modifications and untracked files. Preserve them. Current source and test mapping are in docs/REQUIREMENT_MATRIX.md.

# Repository Audit

- Audit date: 2026-12-13 (Asia/Calcutta)
- Branch: `main`, tracking `origin/main`
- Baseline commit: see `git rev-parse HEAD` at audit time; no commit was created.
- Scope: source tree, package scripts, core feature specs, architecture, tests, UI bridge, release docs, and working tree.

## Working tree protection

The initial worktree contained two user changes. They were preserved:

| Path | Initial state | Handling |
|---|---|---|
| `package.json` | Modified: package `name` changed from `parallax` to `parallax-chronicle` | Treat as user-authored product metadata; do not revert. `package-lock.json` root metadata was aligned. |
| `square-image.jpg` | Untracked, 788,196 bytes | Left untouched; purpose not established. |

No unrelated `git clean`, reset, checkout, or destructive file operation was run.

## Verified repository shape

- TypeScript VS Code extension host: `src/extension.ts`, `src/core/*.ts`.
- React/TypeScript webview: `src/webview/main.tsx`, built to `media/main.js` and `media/style.css`.
- Storage: local JSONL event files, content-addressed text blobs, snapshots, checkpoint records, sparse event index, schema marker, and writer lease in `src/core/store.ts`.
- Existing text capture, bounded inventory, snapshots, checkpoints, reconstruction, Git API observer, paginated timeline, historical document provider, compare, selected-file restore, and full-workspace restore.
- Current history event schema is version 1. Supported text is UTF-8; hashes are SHA-256 of UTF-8 bytes. Do not normalize content.
- Current workspace identity is derived from sorted roots; root-set changes select separate history stores.
- Existing direct test coverage: `test/core.test.ts`, `test/webview.test.ts`; VS Code host tests live under `test/integration/`.

## Baseline commands observed

| Command | Result |
|---|---|
| `npm run build` | Passed on Node 24.16.0 / npm 11.13.0; extension TypeScript and production webpack bundle succeeded. |
| `npm test` | Initial baseline passed: 29 tests. A new identity regression test is included; rerun after dependency refresh pending. |
| Lint / format / coverage | No corresponding scripts were present in `package.json`. |
| Extension Host integration | First run reproduced stale `parallax-dev.parallax` lookup failure. After deriving extension ID/storage from the manifest, `npm run test:integration` passed on VS Code 1.150. |
| Installed VSIX host | Not run during this session. Prior November audit reports earlier success; historical evidence only. |
| Dependency audit | `npm audit --omit=dev`: 0 vulnerabilities. Full audit initially found five dev advisories; compatible updates were applied and npm then reported 0 vulnerabilities. |

## Confirmed findings

1. The settings action and Extension Host harness initially hard-coded stale IDs. The test reproduced the failure; settings, extension lookup, and test storage now derive from the manifest, and host integration passes.
2. `package-lock.json` root name was out of sync with the user-edited manifest; root metadata is now aligned to `parallax-chronicle`.
3. `README.md` stated Node 18.18+ while locked Mocha 12 requires `^20.19.0 || >=22.12.0`; the development requirement is updated.
4. `README-DOCS.md` described an earlier workflow pack and stale statuses; it now points to current documentation sources.
5. No `.github` CI workflow, lint/format/coverage script, or release-checklist document existed initially. A CI matrix and release checklist are now present; hosted CI has not run.
6. Verification recorder and terminal/test/debugger/agent activity capture have no implementation. Causal Rewind and history search are not implemented. Current specs correctly identify these as Planned/Research.
7. The restore implementation rejects static symlinks and revalidates parents, but retains the documented path-based TOCTOU race.
8. Existing source files are highly compressed in places (`src/extension.ts`, `src/core/store.ts`); avoid broad formatting rewrites that obscure behavior or overwrite changes.

## Baseline product status

The implementation is a useful but partial local history extension, not the full developer platform in the target directive. Current capabilities and unverified limits are summarized in `KNOWN_LIMITATIONS.md`. See `TASKS.md` for planned implementation and evidence.
