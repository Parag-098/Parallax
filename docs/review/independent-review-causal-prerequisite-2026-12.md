# Independent Review

- **Change/PR:** CAUSAL-001 prerequisite infrastructure: endpoint links, bounded historical materialization, and reviewer fixes
- **Reviewer:** Separate coding agent (`/root/causal_prerequisite_review`)
- **Review date:** 2026-12-15
- **Scope inspected:** Verification endpoint capture and sidecar persistence; run/link matching; root-count, session, and sequence consistency; snapshot/file reconstruction bounds; UTF-8 BOM preservation and legacy behavior; path, exclusion, credential, content-integrity, temp-write, and cleanup failure handling; unit and Extension Host assertions; related feature and architecture documentation.
- **Validation performed by reviewer:** Read-only source, test, and documentation inspection plus `git diff --check` (exit 0, with line-ending warnings). The reviewer did not rerun build or tests.
- **Implementer validation:** `npm run build` passed; `npm test` passed with 154 passing and 1 POSIX-only test pending on Windows; `npm run test:integration` passed on Windows / VS Code 1.150.0, including a fresh-session fixture that requires and materializes both endpoints; targeted Causal Rewind tests passed (3 passing).

## Findings

None.

## Questions

None.

## What was not verified

- The reviewer did not rerun the reported build, unit suite, targeted tests, or Extension Host integration.
- No direct contention test covers concurrent endpoint-link appends or link-retention boundaries. Main verification-record append contention is tested.
- POSIX runtime behavior and cleanup failure under an actual filesystem error were not exercised; the cleanup regression injects write and first-remove failures.

## Verdict

**APPROVE WITH NON-BLOCKING FOLLOW-UPS**

## Rationale

The earlier snapshot/file bound, BOM mismatch, orphan temporary file, and weak host assertion findings are resolved. Materialization now requires a persisted run and endpoint link; links without root-count metadata remain readable but cannot be materialized. Empty multi-root states and inconsistent before/after root counts, sessions, or sequence order fail closed. A failed materialization reports the temporary root and exposes a retryable cleanup method if its first cleanup fails. Regression tests cover those paths, and the source Extension Host requires and materializes both links.

The remaining follow-ups are additional direct contention/retention coverage for history-link appends and execution on POSIX platforms. They were not reported as confirmed defects.
