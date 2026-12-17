# Content publication benchmark

Run `npm run build:extension` and `node --expose-gc scripts/benchmark-publication.cjs` from the repository root. The fixture seeds valid, distinct content blobs in a disposable store, then publishes a snapshot and 100 events under a writer lease.

The 2026-12-17 Windows Node 24.16.0 run measured the following. Each blob contained approximately 1 KiB. The event stream repeatedly referenced one blob.

| Snapshot files | Snapshot publication | 100 event publications |
| ---: | ---: | ---: |
| 100 | 66 ms | 311 ms |
| 1,000 | 475 ms | 272 ms |
| 5,000 | 2,344 ms | 305 ms |

These measurements include integrity verification. Larger blobs, cold disks and concurrent storage workloads can take longer. RSS deltas are available in the script output and depend on garbage collection.
