# Catalog discovery measurements

The [2026-12-19 distinct history benchmark](distinct-history.md) includes a completed 5,000-session migration. Its filesystem cache was uncontrolled.

## Batched migration

The incremental catalog migrator advances up to 512 legacy names per request, reads at most 16 metadata records concurrently and merges the bounded index head under the catalog lock. Cancellation prevents publishing a partially read batch. A changed source-name stamp restarts discovery, and a competing host's cursor or stamp change prevents a stale batch from being committed. The schema and 1,000-row index limit remain unchanged.

The [batched Windows run](catalog-migration-batched-windows-2026-12-19.json) completed 5,000 metadata files in 10 calls and 36.73 seconds, compared with 157 calls and 375.30 seconds in the [earlier run](catalog-migration-windows-2026-12-19.json). First-page latency was 2.25 seconds and the first indexed page took 206.65 ms. Sampled peak process RSS was approximately 80 MiB. These are single runs on freshly written metadata with uncontrolled filesystem caches. Migration wall time includes page queries and state reads and excludes fixture creation and cleanup.

The [final run](catalog-migration-final-windows-2026-12-19.json), after adding request coalescing and a shared metadata read limit, completed in 10 calls and 18.22 seconds. Its first and indexed pages took 1,887.07 ms and 101.22 ms, with approximately 81 MiB sampled peak RSS. The difference between single runs cannot be attributed to coalescing because the filesystem cache and host load were uncontrolled.

Run `node --expose-gc scripts/benchmark-catalog-migration.cjs` after building the extension to reproduce the bounded measurement. The benchmark stops after 167 calls or 15 minutes.

Run `npm run build:extension`, then `node --expose-gc scripts/benchmark-catalog-cold.cjs` from the repository root. Add `--full-migration` to measure migration to completion. Use `--count=1000` to limit that run to the smaller fixture. Full migration can take substantially longer on large catalogs.

Add `--search` to measure a metadata query for the oldest session, including the fallback beyond the indexed head. The sample records elapsed time and a 10 ms RSS sample. The fixture has no event streams, so this measures catalog discovery and metadata matching only.

## Metadata search window · 2026-12-18

Windows x64, Node 24.16.0, one query per fixture with freshly written metadata and warm filesystem caches. The 5,000-session query took 9.58 s with repeated page scans and 1.95 s with one bounded authoritative scan. The optimized 1,000-session query took 380 ms. Sampled RSS increases were 1.44 MiB and 0.22 MiB respectively. These samples exclude event-stream search and do not establish cold-disk performance. [Raw samples](catalog-search-windows-2026-12-18.json) contain both runs.

The 2026-12-17 Windows run used Node 24.16.0 and disposable, freshly written legacy session files. The first page and repeated fallback scans were measured before migration completed. The indexed measurements use a separately seeded catalog head and include source-name stamp revalidation. They do not represent a completed migration or a cold operating-system disk cache.

| Sessions | First page | Three bounded migration calls | Repeated fallback pages | Seeded indexed pages |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 1.01 s | 2.93 s | 1.00–1.06 s | 105–149 ms |
| 5,000 | 4.98 s | 14.97 s | 5.27–6.62 s | 144–151 ms |

Cancellation was observed in approximately 3 ms. A separate `--count=1000 --full-migration` run completed in 32 calls and 31.83 s. Indexed pages then took 98–105 ms. Memory deltas are recorded by the script and vary with garbage collection. Legacy fallback scans still scale with catalog size. The implementation bounds concurrent metadata reads to 16 and preserves cursor ordering. Real cold-disk activation and full 5,000-session migration remain unverified.
