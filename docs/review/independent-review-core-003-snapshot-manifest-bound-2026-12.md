# Independent Review — CORE-003 Key-Heavy Snapshot-Bound Benchmark

- **Change:** Opt-in benchmark for a near-full schema-v1 path manifest at the inclusive 256 MiB snapshot-read limit.
- **Reviewer:** Separate read-only review agent (`notification_order_review`).
- **Review date:** 2026-12-14.
- **Scope inspected:** `test/snapshotManifestBound.bench.ts`, the `benchmark:snapshot-manifest-bound` package script, and related updates in the feature specification, architecture, task inventory, progress checkpoint, test matrix, and release acceptance record.
- **Validation performed:** Read-only code and documentation inspection. The reviewer did not run the benchmark or independently reproduce the reported timing and memory measurements.

## Findings

None.

## Questions

None.

## What was not verified

- The reviewer did not reproduce the reported timing or memory measurements.
- Five-millisecond sampling may miss synchronous peak memory. The benchmark and documentation state this limitation, and other key distributions and cold storage remain unmeasured.

## Verdict

**APPROVE**

## Rationale

The fixture generates 925,000 unique 220-character relative paths in locale-sort order, with valid SHA-256-shaped references. Its streaming digest matches the schema-v1 files-object representation for these non-index keys. The padded file is asserted to be exactly 256 MiB. `snapshotCandidates` yields it only after path, hash, and fingerprint validation; the benchmark also checks the fingerprint and first and last manifest entries. Cleanup runs in `finally`. This adds test-only benchmark code and a package script and does not change production behavior.
