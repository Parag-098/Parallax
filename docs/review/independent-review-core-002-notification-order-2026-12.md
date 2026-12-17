# Independent Review — CORE-002 Delayed Delete Reconciliation

- Change: Confirm delayed local-file delete notifications against the current path and extend the packaged Extension Host harness.
- Reviewer: Independent review agent `/root/notification_order_review`.
- Review date: 2026-12-14.
- Scope inspected: `src/extension.ts` delete queue/reconciliation and test-only hooks; `test/integration/suite/index.ts`; `test/integration/run-installed.ts`; shutdown probe behavior; `.vscodeignore` and package scripts.
- Validation observed by implementer: `npm run build`, `npm test` (130 passing, 1 pending), `npm run test:integration`, VSIX rc37 packaging and install, archive/runtime hash checks, and `npm run test:package-host` against rc37. The reviewer did not run the test commands.

## Findings and resolution

### Initial notification review — two Medium findings

1. A stale delete marker could suppress a real delete immediately after a file was recreated. The existing-path branch now clears that marker, and the confirmed-absent branch refreshes it before recording the delete.
2. Non-file delete URIs could be routed to the local file reader. They now retain the prior metadata-only delete event path.

The regression probe verifies that a delayed delete for a recreated file appends no false event, then deletes the file through `WorkspaceEdit` within the one-second window and verifies reconstruction on both sides of the real delete event.

### Packaged-host harness review — Medium and Low findings

1. A reused profile could let the shutdown probe pass using a stale marker. `run-installed.ts` now removes `integration-shutdown-probe.json` before launch.
2. Staging test output directly into the caller-supplied extension directory mutated that installation and left residue. The runner now copies the installed extension into its disposable fixture directory, stages tests only in that copy, and removes the copy with the fixture.

The test suite is staged within the copied extension because VS Code scopes the `vscode` API proxy to extension identity; UI stubs in a test file outside that package do not intercept the packaged extension's recovery UI. `.vscodeignore` excludes `out/test/**` and `out/src/**`; rc37 contains no test or source paths.

## Final review

- No unresolved Critical, High, or Medium findings.
- Notification-order follow-up verdict: **APPROVE WITH NON-BLOCKING FOLLOW-UPS** after the source-host run completed.
- Harness correction verdict: **APPROVE**.
- Reviewer did not rerun tests; the reported Windows VS Code 1.150.0 host commands exited 0 as observed by the implementer.

## Remaining limits

- Confirmed-delete tombstones are in-memory and bounded to the per-session event limit, clamped to 256–100,000 paths. A duplicate callback arriving after its path marker is evicted could be recorded again; persisted event data remains authoritative.
- The package-host check ran on Windows with VS Code 1.150.0. Other operating systems, remote workspaces, and manual UI accessibility checks remain unverified.

## Reordered-notification and lifecycle follow-up

- **Scope:** reordered same-path notification batches, active-root checks and pending-root removal, workspace listener disposal, delayed duplicate deletes, path-state reset on workspace changes and recording-session boundaries.
- **Additional probes:** the source Extension Host injects `delete/modify/create` and reversed `create/delete`; explicitly delivers duplicates after more than one second; switches between single-root workspaces with the same relative path; and deletes, stops recording, recreates while stopped, starts a new session with the file in its baseline, then deletes and reconstructs the second session.
- **Reviewer findings and resolution:**
  1. **Medium:** recent-delete state could suppress a delete after switching to another root with the same relative path. `reconfigureWorkspace` now clears recent and confirmed deletion state; the root-switch probe inspects the marker state and verifies the new root records its same-path delete.
  2. **Medium:** a delayed duplicate after the one-second window could be appended, and the previous test waited too briefly after deletion. The recorder now retains a bounded confirmed-absent tombstone until the file is observed present, and the probe injects duplicates after the window and waits through the debounce interval before asserting.
  3. **High:** confirmed tombstones could survive stop/start and suppress a real deletion after the next session's baseline. `beginSession` now clears path hashes and delete markers before inventory; a regression verifies second-session baseline and delete reconstruction.
- **Final reviewer:** independent read-only review agent `/root/notification_order_review`.
- **Validation observed by implementer:** `npm run build` passed through `npm run test:integration`; `npm test` passed with 135 passing and one POSIX-only pending case; final Windows / VS Code 1.150.0 `npm run test:integration` passed with the three additional probes. The reviewer did not run tests.
- **Final verdict:** **APPROVE**, no findings.
