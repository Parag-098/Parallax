# Independent Review — REC-002 Restore Transaction

## Review round 1

- Reviewer: `/root/restore_cancel_review`
- Scope: restore cancellation and rollback changes in `src/core/restore.ts`, the workspace restore flow in `src/extension.ts`, and `test/core.test.ts`; related recovery specification and architecture notes.
- Validation: reviewer ran `npm run compile-tests` and focused restore tests. The implementer also ran the full unit suite, build, and Extension Host integration.
- Verdict: **REQUEST CHANGES**

### Findings

1. **Medium — cross-root rollback stopped after the first failed inverse.** A failed rollback on one workspace root prevented compensation attempts on earlier roots.
2. **Medium — delete compensation could hide the only remaining copy.** If removing a renamed backup failed and moving it back also failed, the backup path was not reported.

## Resolution and review round 2

- Cross-root compensation now attempts every completed root and reports each failed root and affected path through `MultiRootRestoreRollbackError`.
- Failed deletion compensation now reports the retained `.parallax-backup` recovery path and affected file through `RestoreRollbackIncompleteError`.
- Deterministic injected regressions exercise the failure on every path.
- The reviewer reran `npm run compile-tests` and the two focused injected-failure tests.
- Final verdict: **APPROVE**. No additional actionable findings.

## Not verified

- Manual VS Code progress cancellation was not exercised in the UI; core tests cover cancellation before writes and during application.
- At the time of this in-process review, durable process-restart recovery was not implemented and was tracked as a separate REC-002 gap. The journal/restart-recovery follow-up is being reviewed separately.

## Durable recovery and workspace-transition follow-up

- Reviewer: `/root/restore_journal_review`
- Scope: journal persistence and validation; deterministic staging writes and cleanup; explicit restart recovery; single-file and workspace restore context guards; workspace transition behavior; integration probes; architecture, feature, limitations, decision, and checkpoint documentation.
- Initial findings: partial staging-write cleanup and recovery-root identity checks were requested. Follow-up review then found old-plan/new-store races in ordinary workspace and single-file restore confirmation flows. Each was corrected with captured store/session/journal identity, workspace generation and root-signature checks, and a dedicated Extension Host regression. Documentation was updated to state recording-opt-out behavior and the forced-kill-during-staging limitation.
- Validation independently performed by the reviewer: `npm run compile-tests`; focused core and journal tests, 72 passing; `npm run test:integration`, including build, source Extension Host tests, root-switch regressions, and a second Extension Host recovery process. Parent validation also observed `npm test`: 130 passing, 1 POSIX-only pending.
- Final verdict: **APPROVE**. No findings or questions remain. Packaged-host verification was not included in this review and is recorded separately in the release acceptance evidence.
