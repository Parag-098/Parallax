# Independent Review

- **Change/PR:** Bounded session/checkpoint history catalog and search paging
- **Reviewer:** Separate read-only agent, `/root/catalog_independent_review`
- **Review date:** 2026-12-14
- **Scope inspected:** `src/core/store.ts`, `src/core/historySearch.ts`, `src/core/historicalContentSearch.ts`, extension/webview catalog callers, related tests, feature specifications, ADR 0003, and the review protocol.
- **Validation performed by reviewer:** Read-only source inspection and isolated Node repros. The reviewer did not run the full unit or Extension Host suites and did not inspect unrelated preexisting worktree changes.
- **Implementer validation after the fixes:** `npm test` (96 passed, 1 Windows-skipped POSIX case); `npm run test:integration` (passed, exit 0); both search benchmarks; local rc23 VSIX package and installed-package host probe (exit 0).

## Review rounds and responses

### Round 1: initial catalog review

- **[MEDIUM] Session filter missed matches inside the newest 1,000 records.** Fixed by reading the bounded 1,000-row head before applying the 100-session event-work limit. `session:` matches are filtered across the head; a complete page with another page available is not catalog-incomplete. Regression: 102 sessions, older matching session, and `hasMore` on a smaller 101-row page.
- **[MEDIUM] Older extension versions could add authoritative files after a catalog was complete.** Fixed with a checksummed source-directory `mtimeNs`/`ctimeNs` stamp. Mismatches restart bounded discovery; source JSON is written before best-effort sidecar updates. Regression: add a legacy session after catalog completion.
- **[MEDIUM] Concurrent stale-lock reapers could remove a newly acquired catalog lock.** Fixed with an exclusive reclaim claim, post-claim lock identity/token recheck, and acquisition checks while reclaim is active. Regression: concurrent stale-lock recovery from eight store instances.

### Round 2: recovery follow-up

- **[MEDIUM] A crash could strand the reclaim claim.** Fixed by checking claim age and owner liveness, atomically moving an orphan claim to a unique quarantine path, then verifying its file identity before removing it. Regression: orphaned stale claim plus stale catalog lock.
- **[MEDIUM] A legacy record added between backfill batches could sort before the cursor and be omitted while the catalog became complete.** Fixed by persisting the source stamp with the incomplete cursor and restarting from the beginning when the stamp changes. Regression: add a lower-sorting filename after the first batch.

### Final review

#### [LOW] Conservative source-stamp revalidation can repeat work after normal storage writes

- **File/line:** [store.ts](../../src/core/store.ts#L37)
- **Evidence:** The stamp covers the storage root. Creating or replacing a session, checkpoint, snapshot, event/index file, or other top-level store file can cause the next catalog page to start bounded backfill, even if the catalog row is already present.
- **Impact:** Lists/searches can temporarily report incomplete coverage and backfill streams the root directory once per batch. The records remain in authoritative source JSON, and completeness is withheld while validation is pending.
- **Response:** Accepted as a non-blocking follow-up for this increment. Refreshing the stamp after a known write without a cross-version barrier could conceal a simultaneous write from an older extension that ignores the sidecar. The ADR and [known limitations](../../KNOWN_LIMITATIONS.md) describe the conservative trade-off. Track a large-catalog/repeated-write measurement and consider a narrower change detector or a safe stamp-refresh protocol.

#### Question: schema-marker race coverage

- The concurrent two-store `startSession()` regression is schedule-based and does not use a barrier to force both readers to observe a missing schema marker. During this implementation, Windows did reproduce `EPERM` from the competing rename in that test. `ensureSchema()` now accepts a failed rename only after it rereads and validates the final version-2 marker. A deterministic barrier-controlled race remains a useful test improvement; the observed reproduction and current regression were accepted for this increment.

## What was not verified

- The reviewer did not stress-test races across separate operating-system processes.
- Large-catalog migration-discovery time, repeated source-stamp revalidation cost, and cold-storage behavior were not benchmarked.
- macOS, Linux, remote workspaces, manual keyboard/theme behavior, and full product acceptance remain unverified.
- The rc23 packaged probe does not exercise the interactive search picker because source-side UI stubs do not cross the package's separate VS Code API context; source Extension Host integration covers that flow.

## Verdict

**APPROVE WITH NON-BLOCKING FOLLOW-UPS**

The initial medium findings were resolved and re-reviewed. The remaining source-stamp cost and deterministic race-test improvement are documented follow-ups. This review is not a blanket guarantee and does not make Parallax release-ready for the full master directive.
