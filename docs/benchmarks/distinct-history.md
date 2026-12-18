# Distinct content and catalog benchmark

From the repository root, run `npm run build:extension` followed by `node --expose-gc scripts/benchmark-distinct-history.cjs`. Set `PARALLAX_BENCHMARK_BUILD` to use a different compiled output directory. The workload uses disposable temporary directories and checks their identity before cleanup.

The content fixture contains 128 distinct 256 KiB UTF-8 blobs, totaling 32 MiB, referenced by one baseline. Every search verifies the number of blobs, bytes, results and completeness. The catalog fixture contains 5,000 legacy session metadata files. It measures first and repeated 100-row pages using legacy discovery, then measures an explicitly seeded, bounded catalog head. The seeded samples exclude migration cost. Run `node --expose-gc scripts/benchmark-catalog-migration.cjs` to measure actual migration separately.

The first read occurs immediately after fixture creation. The operating system cache is uncontrolled and likely warm. Repeated reads use the same process and fixture. No cache eviction, administrative privileges or cold-disk claims are involved. RSS is process-wide, sampled every 10 ms and at completion, so brief peaks may be missed. Allocator retention and garbage collection can affect later samples. The optional exposed GC runs before each measurement.

## Windows measurement, 2026-12-19 local date

[Raw samples](distinct-history-windows-2026-12-19.json) were collected on Windows x64 with Node 24.16.0 and an Intel Core i7-13620H.

| Workload | First read | Repeated reads |
| --- | ---: | ---: |
| 128 distinct blobs | 208.68 ms | 181.36, 177.71, 179.52 ms |
| 5,000 legacy sessions, first page | 1,856.46 ms | 1,826.90, 1,764.73, 1,939.60 ms |
| Seeded indexed first page | — | 108.08, 101.30, 106.04 ms |

The content sample reached approximately 226 MiB sampled process RSS across the repeated runs. The catalog fixture contains metadata only and does not represent a workspace with 5,000 populated event streams. These samples do not establish cold-disk performance or full migration duration.

## Actual catalog migration

The [Windows migration sample](catalog-migration-windows-2026-12-19.json) migrated 5,000 freshly written metadata files in 157 calls and 375.30 seconds. The first page took 1,987.99 ms and the first indexed page took 119.93 ms. Peak sampled process RSS was approximately 178 MiB, an increase of 123 MiB.

The wall time includes page queries and reading the migration state. It excludes fixture creation and cleanup. The benchmark caps calls at 167 and elapsed migration time at 15 minutes. Filesystem caches were uncontrolled and likely warm. This single run does not establish cold-disk activation time.
