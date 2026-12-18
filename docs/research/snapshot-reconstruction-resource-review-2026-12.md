# Snapshot Reconstruction Resource Review — 2026-12-15

- **Status:** Canonical single-file streaming validation is implemented and tested. Legacy fallback and full-workspace parsing remain bounded by the existing read limit.
- **Scope:** P0 CORE-003 follow-up for latency and memory when reading large schema-v1 snapshots under accepted decision D-010.
- **Compatibility:** The initial reduction changes only the in-memory representation used by indexed single-file reconstruction. Persisted data, fingerprints, reader limits, and observable reconstruction behavior are unchanged.

## Observed behavior

The current `HistoryStore.readSnapshotJson` reads the bounded file into a `Buffer`, decodes the full buffer to a UTF-16 JavaScript string, and calls synchronous `JSON.parse` in the caller's process. `validSnapshot` then builds and sorts a key list, validates every path/hash, and recomputes the schema-v1 fingerprint. Before worker offloading, the historical document provider called `reconstructAt` on the Extension Host. Interactive file reads and checkpoint pages now use a worker; full workspace and other direct callers can still parse on the host. The first follow-up change makes indexed `reconstructAt` update the already validated ephemeral file record directly rather than allocating `Object.entries(...)` and a second full `Map`; it uses own-property checks and safe property definition so names like `__proto__` retain ordinary path semantics. This reduces one duplicate representation but still parses and retains every manifest path and value.

The exact-bound key-heavy fixture in `test/snapshotManifestBound.bench.ts` contains a valid 256 MiB snapshot and 925,000 220-character paths. Its recorded Windows x64 / Node v24.16.0 run accepted the snapshot in 2,806.87 ms and sampled a 1,075,331,072-byte RSS increase, including 441,031,152 bytes of sampled heap-used increase and 532,423,253 bytes external increase. The 5 ms sampler can miss synchronous peaks. This is process-level benchmark evidence, not a direct VS Code Extension Host responsiveness measurement. The exact-bound empty-manifest fixture sampled a 537,079,808-byte RSS increase in 180.11 ms.

The implementation is bounded by the 256 MiB input/read contract in D-010, but the measured decoded working set is much larger than the file. JSON decoding, parsing, validation, and key sorting are synchronous in the calling thread. Direct Extension Host callers can pause on a key-heavy legacy snapshot; worker callers still share the process's transient memory. No user-facing latency or memory target is currently specified.

## Design constraints for a follow-up

Any implementation must preserve these properties:

- Schema-v1 snapshot bytes and fingerprint semantics remain readable, including locale-ordered non-index keys, JavaScript integer-index key ordering, escaped/Unicode paths, and legacy manifests whose insertion order is not canonical.
- Every path, content hash, and fingerprint is validated before a snapshot can seed reconstruction. Corrupt snapshots remain accelerators that may be skipped only when another valid anchor or retained event range can provide the requested state.
- Missing required history fails explicitly; no plausible substitute is returned. Existing event/content records and snapshot files are not rewritten as part of reading.
- A single-file historical lookup should avoid materializing unrelated manifest values where safe. Rename events in the bounded tail must still resolve a requested path correctly.
- Full-workspace reconstruction must retain an explicit file/byte bound, and should stop parsing once it can prove the caller's applicable bound is exceeded.
- Resource measurement must capture process peak working set even while synchronous code is running, as well as elapsed time and extension-host event-loop delay. Timer sampling only from the blocked process is insufficient.

## Options considered

1. **Move full snapshot parse to a worker.** This removes synchronous parse time from the Extension Host, but returning a 925,000-entry object can duplicate memory through structured cloning. A worker alone does not establish a safe process-wide memory bound.
2. **Stream and validate schema-v1 members, materializing only caller-relevant paths.** This can reduce decoding and object overhead for single-file reconstruction, but must reproduce canonical hashing and duplicate/integer-key semantics. Legacy unsorted manifests and bounded event rename chains require explicit coverage. Full-workspace consumers still need a bounded manifest representation.
3. **Lower the existing 256 MiB bound or change snapshot format.** This would alter compatibility for existing snapshots and may make pruned histories unavailable. It is excluded from this follow-up without a separate specification and accepted decision.

Interactive file reconstruction now runs in one cancellable worker at a time and returns only the requested text. The worker opens the store read only, including when rebuilding a missing or corrupt sparse index in memory. The worker shares process memory and does not establish a peak memory bound. Checkpoint file pages also use the worker and return at most 250 paths per page. Full workspace and other direct callers still parse on the caller thread. Option 2 remains the leading research direction: prototype a streaming path against canonical and unsorted schema-v1 fixtures, then compare process peak working set and Extension Host responsiveness before changing the reader.

## Next evidence

An opt-in VS Code host benchmark will compare direct and worker file reconstruction in separate fresh hosts against the same generated 256 MiB manifest. It will record elapsed time, heartbeat gaps on the Extension Host event loop, and the OS high water mark for each host process, monitored externally through Windows PeakWorkingSet64 or Linux VmHWM and also reported by Node. The launcher builds and activates the extension with recording disabled before the baseline. The benchmark is local, uses synthetic content, and does not change the snapshot format. Startup contributes to the process high water mark; heartbeat gaps also include host scheduling and machine load. These measurements do not establish a universal memory limit.

- Add fixtures for integer-like keys, locale ordering, escaped and Unicode paths, unsorted legacy object order, omission metadata, duplicate keys, malformed UTF-8/JSON, corrupt fingerprints, and event rename chains.
- Compare a single-file reconstruction that selects one path against full workspace reconstruction with explicit `maxFiles` bounds.
- Measure child-process peak RSS/working set outside the synchronous parser and monitor Extension Host heartbeat delay; report Node/VS Code version and fixture shape.
- Preserve the existing 256 MiB compatibility limit unless the resulting specification and decision authorize a change.

## Windows Extension Host measurement — 2026-12-15

`npm run benchmark:snapshot-host` completed on Windows x64, VS Code 1.150.0, Node v24.22.3. Each mode used a fresh host and the same synthetic 268,435,456-byte snapshot with 925,000 entries. The extension was activated with recording disabled before measurement.

| Mode | Elapsed | Maximum heartbeat gap | External process peak |
|---|---:|---:|---:|
| Direct | 4,525.30 ms | 2,335.13 ms | 1,208,123,392 bytes |
| Worker | 11,369.41 ms | 180.82 ms | 1,238,589,440 bytes |

These are single runs preceding streaming projection. The process high water mark includes host startup and all threads; the heartbeat includes scheduling and machine load. The worker improved responsiveness in this run and did not reduce peak process memory. Full-workspace streaming remains open. The benchmark uses an external OS monitor and confirms process scope shutdown before removing its temporary files. Independent review approved the launcher after failure handling fixes.

## Streaming projection measurement

`npm run benchmark:snapshot-projection` used the same 256 MiB, 925,000-entry fixture in fresh Node v24.16.0 Windows processes.

| Mode | Elapsed | Peak RSS |
|---|---:|---:|
| Full parser | 3,109.43 ms | 1,022,369,792 bytes |
| Streaming, one pass | 2,956.98 ms | 81,907,712 bytes |
| Streaming, rename endpoints, two passes | 6,150.18 ms | 83,107,840 bytes |

Each mode ran once. Peak RSS includes process startup. The benchmark measures a warm local synthetic fixture and does not establish cold-disk or VS Code host responsiveness. Noncanonical snapshots and large metadata use the existing full parser. The streaming candidate budget counts unique file sizes, and physical reads can reach twice that budget. See [streaming projection](../features/snapshot-file-projection.md).
