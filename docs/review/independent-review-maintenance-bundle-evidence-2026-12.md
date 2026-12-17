# Independent Review

- Change/PR: History maintenance lease, store coordination, reproduction bundle evidence
- Reviewer: Independent agent
- Review date: 2026-12-17
- Scope inspected: `historyMaintenanceLease.ts`, writer lease and event index paths in `store.ts`, archive integration, bundle validation and staging, verification evidence selection, report generation, and extension UI
- Validation performed: Source tracing, isolated report sanitization example, focused maintenance and report tests, and deterministic event-index race regression tests

## Findings

### [MEDIUM] Read-side event index publication can race retention
- File/line: `src/core/store.ts`, `rebuildEventIndex`, `eventsBetween`, and `trim`
- Evidence: The prior reader opened the event file, then read or rebuilt the index by pathname. A retention rewrite between those steps could return offsets for the replacement file while the reader retained the original descriptor. Read-side rebuilds also published index files without the writer lease.
- Impact: Concurrent history reads could fail or use invalid offsets during retention.
- Recommended correction: Rebuild a mismatched index from the opened descriptor and publish indexes only from leased writes.
- Follow-up: Implemented with deterministic coverage in `test/eventIndexRetentionRace.test.ts`. This reviewer implemented the correction, so it still needs a fresh review.

### [MEDIUM] Failed lock-file writes could leave abandoned claims
- File/line: `src/core/store.ts`, `acquireLeaseInternal`
- Evidence: The prior lock and reclaim claim creation opened files before writing ownership data without closing and removing the owned file on every failure.
- Impact: A failed write could leave an open handle or reclaim claim that blocks future recording.
- Recommended correction: Close the handle and remove only the file whose identity still belongs to the failed acquisition.
- Follow-up: The implementer added `createLeaseFile` and identity-checked cleanup. Failure injection was not independently run.

### [MEDIUM] Report sanitization left multiline private-key bodies
- File/line: `src/core/reproductionReport.ts`, `sanitizeReportText`
- Evidence: The prior line-by-line sanitizer replaced the PEM header while leaving the body and footer intact. It also missed absolute paths under roots such as `/etc`.
- Impact: A caller supplying a log could include private-key material in an ostensibly sanitized draft. Current UI and CLI do not supply a log.
- Recommended correction: Redact complete and unterminated key blocks and general absolute paths.
- Follow-up: The updated sanitizer covers both cases, and its focused tests passed.

### [MEDIUM] Bundle picker silently omits long-session candidates
- File/line: `src/core/bundleCandidates.ts` and `src/core/developmentMemoryEvidence.ts`
- Evidence: The picker submits recent candidates to `visibleMemoryEventKeys`. When the highest sequence exceeds 5,000, that helper skips the session, leaving the picker empty.
- Impact: A user with a long session sees no files to select, without an explanation of the provenance bound.
- Recommended correction: Surface the bound and offer an actionable explanation when no candidates can be established.

## Questions

- None. Verification observations are explicitly selected, but their relationship to the selected historical file versions is not established.

## What was not verified

- Interactive VS Code export and import, crash recovery, and cross-host fault injection were not manually exercised.
- Independent sidecar writers and older extension versions can bypass the history lease. The storage audit documentation describes this limitation and does not authorize deletion.

## Verdict

APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The scoped lease coordinates current serialized history writes. Bundle source reads enforce historical visibility and content checks, and staging requires a new destination. The reported fixes need fresh review where noted. The picker limit needs clearer feedback.
