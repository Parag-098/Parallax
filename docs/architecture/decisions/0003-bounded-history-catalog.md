# ADR 0003: Bounded rebuildable history catalog

- **Status:** Accepted after independent review, with non-blocking performance follow-up.
- **Date:** 2026-12-14.

The original 32-record batch limit was increased to 512 on 2026-12-19. Metadata reads are limited to 16 concurrently per store, and identical page requests share work. The source records and catalog schema remain unchanged. See [migration measurements](../../benchmarks/catalog-discovery.md).

## Context and problem

History Search, Historical Content Search, and the timeline previously opened every session/checkpoint JSON file and retained the full catalog before applying their existing search and result caps. Session and checkpoint filenames use random IDs, so directory order cannot preserve the established newest-first ordering.

## Decision

- Keep `session-<id>.json` and `checkpoint-<id>.json` as the authoritative records. The event schema, event order, content hashes, and reconstruction inputs do not change.
- Add a checksummed, atomic `catalog-v1/state.json` sidecar containing only timestamp/ID pairs. It retains at most the newest 1,000 references for each catalog, sorted by descending timestamp and then ascending ID. It contains no paths, names, or content.
- Search and timeline callers use bounded page APIs. Each page reads the compact catalog and opens only the source records returned on that page. Exact historical navigation uses direct validated ID lookups.
- Legacy catalog backfill reads at most 32 source JSON records per page call, advances a lexical filename cursor, and reports incomplete coverage until the source scan completes. Repeated batches are idempotent. A corrupt checksum resets the catalog and starts backfill again.
- Index writes and migration share an exclusive local lock. Stale-lock reclamation uses an exclusive reclaim claim, verifies the observed lock identity again, and prevents new catalog lock owners from proceeding while reclamation is active. Writes use the existing atomic replacement pattern.
- Each completed catalog stores a source-directory change stamp. A changed stamp marks coverage incomplete and restarts bounded backfill, allowing a newer extension to detect metadata files added by an older version that ignored the sidecar. A changed stamp can also be caused by unrelated top-level store files and may trigger a conservative revalidation.
- The conservative source stamp is preferred over refreshing it after every known writer operation: without a cross-version write barrier, a new extension could otherwise bless a stamp that includes a legacy metadata file written concurrently by an older extension without indexing that record. Measure repeated revalidation on large catalogs before selecting a narrower change detector or refresh protocol.
- A catalog page reports `complete: false` when legacy backfill is running or more than 1,000 references exist. Search treats either state as incomplete; it never presents the capped results as exhaustive.

## Alternatives considered

- **Read and sort all JSON records on each query:** preserves exact results but has unbounded file reads and memory.
- **Use filesystem enumeration order:** bounded row opens but cannot preserve newest-first semantics because IDs are random.
- **Use a month-sharded set of index files:** preserves ordering, but query discovery still scans all filenames in the newest shard. A compact bounded head gives predictable warm-query reads.
- **Add a database or dependency:** unnecessary for the first bounded catalog window and would add compatibility and packaging costs.

## Consequences and trade-offs

- Warm catalog access reads a bounded state file of at most 1,000 rows per catalog, checks the source-directory stamp, then opens at most the requested number of authoritative source records (page size is capped at 1,000). Historical Content Search reads at most 1,000 session metadata records so its `session:` filter covers the entire retained head before limiting event processing to 100 matches.
- Metadata older than the newest 1,000 sessions or checkpoints is not exposed by the page APIs. The source JSON remains intact and directly addressable by ID. Search, lists, and result claims carry an incomplete indication when the index overflowed. Paging beyond the 1,000-row head remains open work.
- Backfill retains constant name-selection memory and opens at most 32 source records per call, but each batch streams the flat storage root to find the next lexical filenames. Therefore migration discovery time is still proportional to the number of root entries until backfill completes; this increment bounds source-record reads and retained catalog state, not OS directory-entry enumeration.
- The timeline shows at most 100 sessions and 1,000 checkpoints. It includes an explicitly selected older session by direct lookup, and indicates when its catalog is incomplete.
- Snapshot retention still uses its existing checkpoint enumeration to preserve checkpoint snapshot anchors. A separate bounded anchor index is required before that maintenance path can be changed safely.

## Security, privacy, and migration

- The sidecar stores opaque record IDs and timestamps only. It does not index paths, names, source text, query terms, or blobs, and it makes no network requests.
- IDs and timestamps are validated before deriving source paths. The index is an accelerator and can be deleted or rebuilt without rewriting source history.
- No source record migration is required. Interrupted backfill repeats from the last committed cursor; the state and rows are replaced atomically. If state is malformed or its fingerprint fails, the implementation discards its claims and restarts bounded backfill. If the root change stamp differs, the catalog is marked incomplete and the scan restarts from the beginning, which also detects records created while an older extension ignored the sidecar.
- A new extension can read old records; an old extension can ignore `catalog-v1/` and keep reading the source JSON files. Source session/checkpoint writes are committed before best-effort index updates so a rebuildable sidecar failure cannot prevent authoritative metadata from being stored.
