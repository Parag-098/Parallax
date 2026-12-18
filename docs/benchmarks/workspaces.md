# Workspace benchmark

## Closure checkpoint, 2026-12-19

[Raw Windows measurements](closure-windows-2026-12-19.json) use Node 24.16.0
on Windows x64. Values are medians of three warm runs after one warmup.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 86.41 ms | 90.19 ms | 33.41 ms | 254.95 ms |
| 1,000 | 836.27 ms | 870.60 ms | 326.65 ms | 251.09 ms |
| 5,000 | 4,731.39 ms | 4,833.21 ms | 1,677.47 ms | 268.86 ms |

The benchmark uses synthetic content and warm filesystem caches. It does not
establish cold-storage or extension-exclusive memory performance.

## Final candidate c54ad4c, 2026-12-18

[Raw measurements](final-windows-c54ad4c.json) use Windows x64, Node 24.16.0, an Intel Core i7-13620H and approximately 16 GiB RAM. Workspace medians use three runs after one warmup.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 93.26 ms | 89.16 ms | 33.99 ms | 244.81 ms |
| 1,000 | 883.69 ms | 901.37 ms | 352.13 ms | 252.98 ms |
| 5,000 | 4,860.82 ms | 4,885.71 ms | 1,685.03 ms | 299.05 ms |

Metadata search over 25,000 slots measured 130.46 ms median and 135.05 ms p95. Content search measured 239.34 ms median and 243.97 ms p95 with one repeated verified blob. Snapshot publication took 55.25, 355.72 and 1,747.57 ms. Snapshot growth was 8,615, 85,115 and 429,115 logical bytes. Each 100-event append added 28,993 bytes.

The earlier installed-host sample below remains the latest memory measurement. Its cleanup stalled after measurement. Cold disks, distinct large blobs and extension-exclusive memory remain unmeasured.

## Verification-aware source bbe8f85, 2026-12-18

[Raw measurements](verification-aware-windows-2026-12-18.json) use Windows x64, Node 24.16.0, an Intel Core i7-13620H and approximately 16 GiB RAM. Workspace medians use three runs after one warmup.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 83.49 ms | 84.77 ms | 31.89 ms | 235.58 ms |
| 1,000 | 839.23 ms | 880.51 ms | 319.18 ms | 254.60 ms |
| 5,000 | 4,778.42 ms | 4,886.35 ms | 1,660.65 ms | 270.67 ms |

Metadata search over 25,000 slots measured 120.10 ms median and 123.99 ms p95. Content search measured 232.29 ms median and 237.66 ms p95 with one repeated verified blob. Each used five measured runs after one warmup. Snapshot publication took 57.65, 351.32 and 1,773.02 ms. Snapshot growth was 8,615, 85,115 and 429,115 logical bytes respectively. Each 100-event append added 28,993 bytes.

The preceding installed-host sample below remains the latest host memory measurement. Its cleanup stalled after measurement. Warm fixtures do not establish cold-disk performance, distinct large-blob performance or extension-exclusive memory.

## Integrated source f9ead91, 2026-12-18

[Raw measurements](integrated-final-windows-2026-12-18.json) use Windows x64, Node 24.16.0, an Intel Core i7-13620H and approximately 16 GiB RAM. Workspace medians use three runs after one warmup.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 105.37 ms | 111.74 ms | 43.58 ms | 285.64 ms |
| 1,000 | 1,061.17 ms | 1,084.92 ms | 384.73 ms | 293.40 ms |
| 5,000 | 5,583.30 ms | 5,593.33 ms | 1,862.27 ms | 274.64 ms |

Metadata search across 25,000 slots measured 136.42 ms median and 163.98 ms p95. Content search measured 258.93 ms median and 270.90 ms p95 with one repeated verified blob. Each used five measured runs after one warmup. Snapshot publication for 100, 1,000 and 5,000 approximately 1 KiB files took 61.59, 372.87 and 1,860.83 ms. Snapshot storage grew by 8,615, 85,115 and 429,115 bytes respectively. Each 100-event append added 28,993 bytes in this fixture.

The [installed host sample](host-integrated-final-windows-2026-12-18.json) measured 666.95 ms activation and 229.8 MiB shared extension-host RSS after three seconds idle. This is one VS Code 1.150 sample and includes other host services. The measurement completed, but temporary-profile cleanup stalled and the command was interrupted.

Compared with the earlier warm run below, inventory and reconstruction were slower, while the 5,000-file append was faster. Inventory code was unchanged. The storage safety gate now checks the pending-deletion marker when opening content and history, which adds filesystem work to some operations. These samples do not isolate that cost from disk and host variation. Cold disks and distinct large blobs remain unmeasured.

## Final implementation rerun, 2026-12-18

[Raw Windows samples](final-windows-2026-12-18.json) were collected against implementation revision `0b46968`. Windows x64, Node 24.16.0, Intel Core i7-13620H, approximately 16 GiB RAM. Workspace results are medians of three runs after one warmup.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 89.91 ms | 84.79 ms | 30.66 ms | 227.90 ms |
| 1,000 | 842.85 ms | 876.01 ms | 280.20 ms | 241.50 ms |
| 5,000 | 4,720.55 ms | 5,286.54 ms | 1,503.96 ms | 350.77 ms |

The 25,000-slot metadata search measured 141.25 ms median and 177.84 ms p95. The content search fixture measured 247.51 ms median and 256.97 ms p95. Each search used five measured runs after one warmup. The content fixture shares one verified blob. These results use warm local fixtures and do not measure cold disks or many distinct large blobs.

The [installed Windows host sample](host-final-windows-2026-12-18.json) measured 467.78 ms activation and 231.0 MiB shared extension-host RSS after three seconds idle. This is one sample and includes VS Code services.

Run `npm run benchmark:workspaces`, `npm run benchmark:history-search` and `npm run benchmark:historical-content-search` to reproduce.

Run `npm run benchmark:workspaces` from the repository root. It builds the extension host and creates a private temporary workspace. The script removes its own fixture directory after checking its resolved location. The benchmark warms each operation once and reports the median of three measured runs, with a five-millisecond RSS sampler. Run it on an otherwise idle machine for more useful comparisons.

## Integrated measurements, 2026-12-18

Windows x64, Node 24.16.0, Intel Core i7-13620H, approximately 16 GiB RAM. Three measured runs after one warmup. The fixture uses repeated text blobs and warm filesystem caches. [Raw samples](workspaces-windows-2026-12-18.json) include sampled RSS.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 75.73 ms | 75.57 ms | 27.28 ms | 208.05 ms |
| 1,000 | 740.94 ms | 757.63 ms | 261.52 ms | 231.53 ms |
| 5,000 | 4,421.30 ms | 4,555.17 ms | 1,431.01 ms | 243.53 ms |

The 5,000-file inventory is a local fixture measurement. Cold disks, distinct large content, antivirus and concurrent editing can change results. See the [timeline](timeline-windows-2026-12-18.json), [publication](publication-windows-2026-12-18.json) and [catalog](catalog-windows-2026-12-18.json) samples. The synthetic 100/1,000/5,000-event narrow timeline rendered in median 85/116/105 ms. Snapshot publication for 100/1,000/5,000 approximately 1 KiB blobs took 64/352/1,666 ms. Full migration of 1,000 legacy sessions took 13.72 s across 32 calls. These measurements do not establish cold-start behavior or extension-exclusive memory.

The [storage measurement](publication-storage-windows-2026-12-18.json) counted logical file bytes. Snapshot growth was 8,615/85,115/429,115 bytes for 100/1,000/5,000 files. Appending 100 events added 28,993 bytes in each case. Run `node --expose-gc scripts/benchmark-publication.cjs` to reproduce.

The [installed host sample](host-activation-windows-2026-12-18.json) measured 522.67 ms for extension activation on Windows VS Code 1.150. The shared extension host used 245.8 MiB RSS after a three-second idle period. This includes VS Code and other host services. It is a single sample, not extension-exclusive memory. Run `node scripts/benchmark-extension-host.cjs <vsix>` with `PARALLAX_VSCODE_EXECUTABLE` set to the absolute VS Code executable.

## Continuation measurements, 2026-12-17

The latest Windows Node 24.16.0 run measured the following medians. [Raw samples](workspaces-windows-continuation-2026-12-17.json) include the individual runs and sampled RSS. The fixture uses warm caches and repeated blobs.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 175.05 ms | 183.58 ms | 59.42 ms | 352.01 ms |
| 1,000 | 1,569.46 ms | 1,665.57 ms | 458.93 ms | 341.25 ms |
| 5,000 | 8,332.82 ms | 8,361.14 ms | 2,296.60 ms | 325.00 ms |

The inventory results approach the provisional 10-second investigation threshold at 5,000 files. Filesystem and background load can change these values. Cold-cache performance remains unverified.

## Earlier Windows measurements, 2026-12-17

Windows x64, Node v24.16.0. [Raw samples](workspaces-windows-2026-12-17.json) include the current writer-lease implementation.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 55.14 ms | 53.12 ms | 37.17 ms | 173.29 ms |
| 1,000 | 504.59 ms | 518.80 ms | 344.98 ms | 169.34 ms |
| 5,000 | 2,676.34 ms | 2,727.08 ms | 1,977.35 ms | 181.74 ms |

The largest sampled RSS increase for 5,000 files was 37.37 MiB. The fixture uses warm filesystem caches and repeating blobs. Background activity was present during this run.

## Windows measurements, 2026-12-16

Windows x64, Node v24.16.0, explicit garbage collection before each measured run. The build and benchmark took 43.54 seconds. [Raw samples](workspaces-windows-2026-12-16.json) contain the individual timings and sampled RSS deltas.

| Files | Inventory references | Inventory with contents | Reconstruct workspace | Append 100 events |
|---:|---:|---:|---:|---:|
| 100 | 41.70 ms | 40.02 ms | 28.37 ms | 118.45 ms |
| 1,000 | 438.50 ms | 449.30 ms | 280.12 ms | 122.72 ms |
| 5,000 | 2,379.79 ms | 2,501.46 ms | 1,475.64 ms | 131.53 ms |

The 5,000-file fixture contains 3,042,500 bytes. Its largest sampled RSS increase across the measured operations was 36.97 MiB. The fixture uses 20 repeating text blobs, warm filesystem caches and sequential event appends to a fresh two-event history per sample. Content setup is outside the timed append section. Reconstruction verifies content for every path. Real projects with distinct large blobs, cold disks, antivirus activity or concurrent editor work can behave differently. The sampler can miss synchronous peaks. These measurements do not include VS Code activation, UI rendering or search. Search and parser measurements are recorded in [TEST_MATRIX.md](../../TEST_MATRIX.md).

## Initial investigation budgets

For this fixture on a comparable laptop, investigate median inventory above 500 ms / 2 s / 10 s for 100 / 1,000 / 5,000 files, reconstruction above 500 ms / 2 s / 10 s, or 100 sequential appends above 1 s. Investigate a sampled RSS increase above 64 MiB for the 5,000-file fixture. These are provisional investigation thresholds, not guarantees or automated pass criteria. Compare multiple runs on the same machine before attributing a change to the code.
