# Independent Review

- **Change/PR:** VER-004 Last Known Working State isolated opening and journaled recovery preview
- **Reviewer:** Separate read-only coding-agent context
- **Review date:** 2026-12-15
- **Scope inspected:** Temporary-copy materialization and tracking, isolated-preview activation and task/file capture suppression, marker validation and cleanup, stale recovery planning and restore integration, surrounding workspace-transition and exclusion checks, and related unit/Extension Host coverage and feature documentation.
- **Validation performed:** Reviewer inspected source and tests but did not run commands. The implementer ran `npm run build`, `npm run compile-tests`, `npx mocha out/test/verification.test.js --timeout 10000` (33 passing, 1 POSIX-only pending), `npm test` (160 passing, 1 POSIX-only pending), `npm run test:integration` (exit 0 on Windows / VS Code 1.150.0), and `npm run test:package-host` against rc58 in a fresh isolated profile (exit 0). The actual second-window startup was intercepted by the source host test and was not launched by these tests.

## Findings

No unresolved blocking findings.

The review first found that recovery preview could follow an external symlink while reading active workspace files. The implementation now uses restore's contained, symlink-rejecting read path; the source Extension Host fixture creates an external directory junction and verifies no diff document is shown. The review also found that exclusions and workspace identity could change across asynchronous preparation, and that task metadata could be captured in the isolated copy. Planning and opening now recheck the relevant context and exclusions, and task capture is suppressed in a recognized preview. A cleanup-tracking failure path was tightened so marker/root tracking is established before stale-context cleanup and validated removal is still attempted if extension-state persistence fails.

A final follow-up found activation reading marker files from ordinary workspace roots before checking whether a root was Parallax-managed temporary storage. Marker recognition now rejects unmanaged roots before filesystem access, validates the managed root and marker as non-symlinks, checks the opened file identity, and reads at most 1 KiB. Unit coverage exercises valid markers, unmanaged roots, oversized files, and marker symlinks where the host permits creating them.

## Questions

None.

## What was not verified

- The locator's actual second VS Code window startup and resulting Workspace Trust behavior remain manual verification; the integration test intercepts `vscode.openFolder`.
- Adding and removing a marked root inside an already-open multi-root workspace has no dedicated host regression. The inspected transition gate pauses capture and conservatively keeps recording disabled while any root is marked.
- POSIX and macOS/Linux Extension Host behavior was not verified.
- The isolated copy is not a security sandbox; extensions and user actions in VS Code can run code under the current user's permissions.
- The reviewer did not run builds or tests.

## Verdict

**APPROVE WITH NON-BLOCKING FOLLOW-UPS.**

## Rationale

The bounded copy path validates endpoint provenance and workspace context, applies exclusions and credential checks, and does not change the active workspace. Preview recognition is restricted to managed temporary roots and bounded marker reads; capture suppression covers file and task activity. Recovery uses the existing diff, explicit confirmation, and journaled restore path, with exclusion and workspace-context checks before displaying or applying a plan. Remaining second-window and multi-root marker lifecycle tests are useful follow-ups but do not block this slice based on the inspected fail-closed behavior and current source-host coverage.
