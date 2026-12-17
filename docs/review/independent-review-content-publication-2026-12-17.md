# Independent Review

- Change/PR: Referenced content validation before event and snapshot publication
- Reviewer: Independent agent, scoped storage review
- Review date: 2026-12-17
- Scope inspected: `src/core/store.ts`, writer lease and maintenance coordination, publication tests, and extension capture and restore call sites
- Validation performed: Source and test inspection, `git diff --check` on the store changes, and an isolated Windows NTFS reproduction using a temporary store

## Findings

### [HIGH, CORRECTED] Cross-publication timestamp cache accepted corrupt content

- File/line: `src/core/store.ts`, `validatePublishedContent`
- Evidence: The original lease-scoped cache accepted matching device, inode, size, modification and change timestamps. On Windows NTFS, an in-place overwrite from `abc` to `xyz` retained the same complete stat stamp. The original implementation then successfully appended an event referring to the corrupted blob.
- Impact: A newly published event could refer to bytes that failed its SHA-256 check during reconstruction.
- Correction reviewed: The cache is confined to one publication. Every later append or snapshot reopens and hashes its referenced blobs. `test/contentPublication.test.ts` checks separate opens and rejection of a missing previous reference. Direct external changes during or after validation remain a filesystem race.

### [HIGH, CORRECTED] Aggregate limits could prevent retention progress

- File/line: `src/core/store.ts`, `validatePublishedContent` and `trim`
- Evidence: The intermediate implementation rejected snapshots with more than 100,000 distinct references or 1 GiB of uncached content. Retention creates a snapshot after appending an event, so reaching either limit could repeatedly block trimming.
- Impact: Valid large snapshots could fail and the event log could continue growing.
- Correction reviewed: Aggregate limits were removed. Snapshot hashes are iterated, and the per-publication cache is bounded. A test covers a manifest with 100,001 distinct references reaching normal missing-blob validation.

### [MEDIUM, FOLLOW-UP] Large publication workloads need measurement

- File/line: `src/core/store.ts`, `validatePublishedContent`, and `src/extension.ts`, `writeSnapshot`
- Evidence: Content-bearing events hash up to two blobs. Snapshot publication verifies each path and hashes each distinct uncached blob. The extension's snapshot preparation also reads each referenced blob before calling `snapshot`.
- Impact: Large files and manifests add I/O and can delay the serialized recording queue. No representative large-workspace timing was measured in this review.
- Recommended correction: Measure realistic large snapshots and consider removing the redundant pre-read after confirming equivalent failure behavior. Retain the integrity check at the publication boundary.
- Follow-up: The redundant extension pre-read was removed. The Windows synthetic benchmark measured 66 ms, 475 ms and 2,344 ms for 100, 1,000 and 5,000 distinct approximately 1 KiB blobs. The publication boundary verifies the same content under the writer lease. See `docs/benchmarks/content-publication.md`.

## Questions

- The 1 GiB per-blob publication ceiling intentionally exceeds the recorder's 10 MiB text limit. Direct callers attempting to publish a larger legacy blob are refused even though existing read behavior is unchanged.

## What was not verified

- Full test suites and platform benchmarks were not rerun by this reviewer. The final regression tests were inspected after the corrections.
- The writer lease excludes cooperating maintenance and recording processes. It cannot prevent an external process from modifying a blob after validation.

## Verdict

APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The two blocking findings were corrected in the reviewed source. Publication rehashes across calls, and retention no longer has the aggregate limits. Performance measurement remains with the release owner because the extra I/O is visible in the code and its practical cost depends on workspace size and storage speed.
