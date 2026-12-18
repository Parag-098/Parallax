# Feature: Global History Search and Filtering

- **Status:** Partial.
- **Related architecture:** [Event model](../../ARCHITECTURE.md#4-logical-event-model), [Persistence](../../ARCHITECTURE.md#11-persistence-and-recovery), [VS Code integration](../../ARCHITECTURE.md#10-vs-code-integration)

## Problem

As local history grows, navigating only by timeline position becomes slow. Developers need to find files, event types, checkpoints, and sessions using information Parallax has actually recorded.

## Goals

- Search recorded relative paths, event kinds, event names, checkpoint names, and basic session metadata.
- Combine path, type, session, checkpoint, and UTC date/time filters.
- Open a selected result at its session and historical sequence.
- Keep search local, bounded, deterministic, and independent of source content.

## Non-goals

- Semantic, AI-powered, or source-content search.
- Searching files that the current exclusion patterns hide.
- Indexing terminal output, verification output, or arbitrary event metadata.
- Claiming completeness when the configured bounded scan did not cover all history.

## User experience

**Parallax: Search History** opens an input with this query grammar:

- Free text matches the recorded path, old path, event kind/name, session ID/workspace ID, or session start time.
- `path:<text>` matches either recorded path by case-insensitive substring.
- `kind:<event-kind>` or `type:<event-kind>` matches one exact supported event kind.
- `session:<text>` matches a session ID by case-insensitive substring.
- `checkpoint:<text>` matches checkpoint names by case-insensitive substring.
- `after:<ISO-date-or-timestamp>` and `before:<ISO-date-or-timestamp>` filter inclusive event/checkpoint times. A date without a time means a UTC day; `before` includes the full day.
- Put values containing whitespace in double quotes, for example `path:"src/my file.ts"`.
- All terms are combined with AND. Repeating a filter adds another condition.

Selecting an event, checkpoint, or session result focuses the timeline on the matching session and sequence. The command initially displays 200 ordered results. A **Load next 200 results** item reveals more rows from the same completed scan without reading history again. At most 5,000 result records are retained in memory while the picker is open; the query reports when catalog, scan, or result bounds may omit matches.

## Data and integration changes

- No event schema or content hash changes in this increment. A checksummed, rebuildable `catalog-v1/state.json` sidecar stores at most the newest 1,000 timestamp/ID pairs for sessions and checkpoints; source JSON records remain authoritative.
- A completed catalog records a source-directory change stamp. If the stamp changes, the catalog becomes incomplete and bounded backfill restarts, including when an older extension wrote source metadata without updating the sidecar. Unrelated top-level store writes can also trigger conservative revalidation; the source stamp is not refreshed after known writes because no cross-version write barrier prevents masking concurrent legacy writes.
- Search reads bounded session/checkpoint windows and bounded JSONL ranges through `HistoryStore` and its regenerable sparse event index. It returns up to 5,000 source rows of each metadata type per query. A window can inspect additional source records to establish ordering.
- Missing or corrupt sparse indexes are rebuilt by the existing store reader from event history.
- Search results contain only navigation metadata; content blobs are never opened.
- Event result rows associated with a path excluded by the current `parallax.excludePatterns` are omitted.
- Results and paging state exist only in extension-host memory for the lifetime of the command; there is no persisted cursor or cache.
- Windows larger than 1,000 rows use one authoritative scan and compare source-name stamps before and after. This avoids a full scan for each page. Filename additions or removals during the scan mark coverage incomplete. Replacement of metadata under the same name is outside the stamp contract. Ordinary catalog paging is unchanged.

## Privacy and security

- Search runs in the extension host against local extension storage; it makes no network requests.
- Search never reads or searches stored file contents or content hashes.
- The current exclusion patterns are applied to event paths before a result is returned.
- Existing `HistoryStore` path and event validation remains authoritative.
- Search terms are bounded to 2,048 query characters, 32 clauses, and 256 characters per value.
- Cancellation is checked while migrating catalog source records, between catalog page source reads, and between event-page reads. A cancelled query returns no partial result list and does not change authoritative history. Index state is replaced atomically under a local cross-window lock; interrupted backfill restarts if its persisted source-directory stamp no longer matches.

## Failure behavior and current bounds

- Invalid filters and dates are reported in the query input before search starts.
- Storage or index-rebuild errors are shown as a search error; source history is not modified.
- If an event result's sequence (including legacy sequence zero) or another positive result sequence is no longer present when selected, the timeline keeps its current position and reports that the historical position is unavailable.
- A query reads up to 5,000 session records and 5,000 checkpoint records, scans at most 25,000 sequence slots across those sessions, prioritizes newer sessions and newer sequence ranges, retains up to 5,000 ordered result records, and reveals them in 200-result UI pages. The UI labels results incomplete when migration, concurrent changes or a bound may omit matches.
- Date filters apply to the scanned portion. An old date may return no matches while the UI reports that older history was not scanned.
- Cancellation takes effect between storage operations; it cannot interrupt a file read already in progress. Legacy backfill advances a filename cursor by up to 512 source metadata records per batch, with at most 16 concurrent metadata reads per store; the implementation streams the flat storage directory to discover the next batch, so migration discovery time still grows with the number of root entries. Warm catalog queries read a compact state file and only the requested source page.
- The UI can page through the retained result list without rescanning. It does not continue beyond the 25,000-sequence scan cap or 5,000-result retention cap; narrower filters are needed when either cap is reached.

## Acceptance criteria

- [x] Searching a recorded relative path returns matching events, including an old path in a rename.
- [x] Event kind and inclusive UTC date filters can be combined.
- [x] Checkpoint-name and session-ID searches return their recorded positions.
- [x] Selecting a search result focuses the timeline's matching session and sequence.
- [x] Paths excluded by the configured patterns and unrecorded source contents do not appear as search results.
- [x] Search reads only local history and does not require a network connection.
- [x] A missing or corrupt sparse event index is rebuilt without rewriting event history.
- [x] Results are revealed in user-driven pages without rescanning, and an in-progress bounded scan can be cancelled between storage reads.
- [x] A checksummed catalog index is rebuilt from legacy source records in batches of up to 512 rows; pages cap source reads, revalidate source-directory changes, and expose incomplete migration/overflow coverage.
- [x] A reproducible 25,000-slot fixture records query latency and retained heap use. Snapshot retention also streams checkpoint metadata and snapshot filenames; a 1,200-checkpoint fixture verifies newest-20, current-write, event-anchor, and checkpoint-anchor preservation plus stale cleanup. Maintenance scans remain linear in store entries and skip pruning when the event prefix cannot be validated safely.

## Test strategy

Automated coverage tests query parsing and validation, filter composition, path exclusions, content non-search, checkpoint/session matches, sequence-zero legacy events, deterministic ordering, scan/result caps, bounded catalog pages, incremental legacy backfill, catalog checksum recovery, cancellation between catalog/event reads, sparse-index rebuilding, exact and missing webview result navigation, and Extension Host command contribution/registration. A standalone benchmark exercises a reproducible 25,000-slot local JSONL fixture and reports latency and heap use. Manual QuickPick paging and end-to-end search navigation remain unverified.

The benchmark command is `npm run benchmark:history-search`. The fixture's recorded measurements are maintained in `ARCHITECTURE.md` and `RELEASE_ACCEPTANCE.md`. It enforces p95 limits of 500 ms and 8 MiB for a one-session, 25,000-slot warm-cache query. A separate large-catalog performance fixture remains open; this benchmark does not measure cold storage or user interaction.

## Rollout and compatibility

The feature adds one command and reads existing records without migration. Older event and content records remain unchanged. The command can be removed without affecting history.

## Open questions

- Measure larger catalogs and cold storage. Paging beyond the 1,000 indexed session/checkpoint records uses authoritative directory scans. During legacy backfill, finding each bounded source batch also streams the flat storage root. The snapshot-retention benchmark measures a 10,000-checkpoint/1,001-snapshot fixture; streaming scan time remains linear in store entries.
- Consider a separate rebuildable metadata index only after its storage cost, crash recovery, and exclusion refresh behavior are specified.


## Catalog traversal and older sessions

The sidebar loads sessions in 100-row pages through **Load older sessions**, retaining previously loaded choices when switching sessions. The list stops at 5,000 entries. Requests use validated timestamp/ID cursors and reject stale workspace responses.

Metadata search traverses up to 5,000 session rows and 5,000 checkpoint rows. Results still report truncation when a catalog or event limit is reached. Content search traverses up to 3,000 catalog sessions before applying its separate 100-session processing limit. Incomplete or stale indexes and pages beyond the 1,000-row index head use a bounded read-only directory scan of authoritative records. Directory scans stop at 100,000 entries and may fail on larger stores. Concurrent directory changes make the result incomplete. The scan can be expensive for large stores.

Metadata searches open event bounds on demand and stop opening older event streams once the scan budget is exhausted. Checkpoint-only queries skip event streams, while path and non-checkpoint-kind queries skip the checkpoint catalog. The Windows 5,000-session fixture measured 1.95 seconds for an older-session metadata query after the catalog traversal improvement, compared with 9.58 seconds previously. These are local fixture measurements.

## Resumable search

The VS Code search commands offer a continuation for the next bounded slice.
Metadata traversal continues through session and checkpoint catalog pages and
event positions. Content traversal scans forward within each session to retain
visible path provenance across slices. Results are sorted within each slice.
The host holds opaque cursors bound to the store, query and visibility policy;
changing the workspace or policy requires a new search. A continuation does not
recover pruned data or establish provenance for missing history. Legacy
catalogs may still report incomplete coverage.
# Catalog paging

When an index is incomplete or its 1,000-row head is exhausted, paging scans
the authoritative session or checkpoint metadata. The page reuses the
validated records from that scan, avoiding a second read of each returned
file. Catalog source stamps still detect concurrent changes. The fallback
remains bounded to 100,000 directory entries and can require a full scan per
page.
