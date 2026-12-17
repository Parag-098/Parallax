# Independent Review — CORE-003 snapshot bounds

- **Change:** Incremental snapshot candidate reads and explicit bounded legacy compatibility decision
- **Reviewer:** Separate read-only agent
- **Review date:** 2026-12-14
- **Scope inspected:** `src/core/store.ts`, reconstruction call sites, snapshot tests, D-010, architecture, and the reconstruction feature specification.
- **Validation performed by reviewer:** Targeted snapshot tests (4 passing). The reviewer did not run the full suite, build, or Extension Host integration.

## Review rounds

### Round 1 — Request changes

- The reviewer found that reconstruction previously materialized all retained snapshots before choosing an anchor, and that the 256 MiB per-file ceiling still left older pruned histories inaccessible. It requested incremental candidate reads with an aggregate bound, plus an explicit compatibility decision or migration.
- **Correction:** Reconstruction now walks newest-first candidates one at a time, retains no more than 128 candidate names, and reads at most 256 MiB total. The unbounded `snapshots()` collection API was removed. D-010 records the accepted above-bound legacy limitation and its user-visible failure behavior. The 17 MiB required-anchor regression remains in the suite.

### Round 2 — Request changes

- The reviewer found that failed partial reads could avoid consuming the aggregate byte budget because bytes were accounted only after the read loop.
- **Correction:** The reader reserves the candidate's bounded file size immediately after `fstat`, before allocation or read. Failed reads conservatively consume the reservation. Added regressions for failed candidates consuming the budget and for a mismatch between filename and manifest sequence.

### Final review

- **Findings:** None.
- **Verdict:** **APPROVE**.
- **Rationale:** Candidate processing has finite candidate and aggregate byte limits, proceeds incrementally, and reserves bytes before fallible reads. The accepted above-256 MiB v1 compatibility gap is recorded in D-010 and user-facing limitation/spec documentation. The large legacy required-anchor and the new budget regressions pass.

## Not verified

- No memory stress run used a snapshot near the 256 MiB ceiling.
- The reviewer did not rerun the full test suite, build, or Extension Host tests; the implementer ran those separately and records the observed results in `PROGRESS.md` and `RELEASE_ACCEPTANCE.md`.
