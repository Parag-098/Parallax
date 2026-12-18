# Streaming snapshot projection

Single-file reconstruction may read a canonical schema-v1 snapshot incrementally and retain only the requested file reference. The reader validates every path and content hash, the complete snapshot fingerprint, file count and session identity before using the projection. Event replay still resolves renames and validates required content.

The existing full parser remains the compatibility path for noncanonical or unsupported snapshot encodings, including oversized tokens or aggregate omission metadata. This fallback retains the existing full-parser memory cost. Invalid snapshots remain unusable. Full-workspace reconstruction keeps its existing bounded manifest behavior. No persisted schema or hash changes are made.

The streaming reader is used for the indexed single-file path. It operates in bounded chunks with bounded token and metadata sizes. Candidate validation precedes event-tail selection, and selection failures propagate. Rename endpoints may require a second validated pass over the same snapshot. The candidate budget counts each candidate's size once. Physical snapshot I/O can reach twice that budget when a second pass or legacy fallback is needed.

## Acceptance criteria

Tests compare canonical and legacy ordering, escaped and Unicode paths, numeric keys, corrupt fingerprints, malformed input, file limits and rename replay. Invalid candidates cannot seed reconstruction or trigger event-tail scans. Large synthetic fixtures measure elapsed time and peak process memory.

## Privacy and failure behavior

The reader accesses local history only and retains no new persistent data. Unsupported valid encodings use the compatibility reader. Corrupt candidates are skipped and reconstruction fails if no valid anchor or complete event history is available.
