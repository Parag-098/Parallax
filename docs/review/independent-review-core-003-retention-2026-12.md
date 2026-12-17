# Independent Review — CORE-003/TIME-001 snapshot retention

- **Change:** Streaming snapshot/checkpoint retention and cutoff-anchor preservation
- **Reviewer:** Separate read-only reviewer
- **Review date:** 2026-12-14
- **Scope inspected:** Retention-anchor discovery, checkpoint-anchor scan, snapshot cleanup and interaction with event trimming in `src/core/store.ts`; retention regressions in `test/core.test.ts`; related architecture, reconstruction-specification, and limitation documentation.
- **Validation performed by reviewer:** Read-only source and documentation inspection. The reviewer did not run tests.

## Findings

None.

## Verdict

**APPROVE.**

The cutoff snapshot written while trimming events is retained through the cleanup pass. The event-anchor reader validates the first record with `parseEvent`, checks its session and positive sequence, and skips pruning when the record is malformed or cannot be fully inspected within the 16 MiB prefix bound. Checkpoint records are read one at a time; anchor sequences are kept only when the corresponding snapshot exists or absence cannot be safely established. Snapshot discovery and cleanup stream directory entries rather than retaining every filename.

The 1,200-checkpoint fixture checks anchor preservation and stale cleanup. Additional regressions cover a cutoff snapshot that falls outside the newest 20, malformed/mismatched/nonpositive event records, and an oversized first event. Documented working-set and linear scan-time claims match the implementation.

## Not verified

- The reviewer did not run the unit suite or simulate concurrent external filesystem mutation.
- Peak memory and large-store latency remain unmeasured.
