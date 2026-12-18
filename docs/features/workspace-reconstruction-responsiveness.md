# Workspace reconstruction responsiveness

## Scope

Full-workspace restore previews and verification links require a complete inventory and historical file references. Read and validate the inventory and replay events in a local read-only worker. Return bounded references and omission metadata to the extension host. The host still applies current exclusions and verifies content before previewing it.

## Acceptance

- Preserve the existing snapshot, event ordering, path validation and content hash contracts.
- Refuse a restore preview when no complete inventory exists or history is incomplete.
- Replay from a complete anchor even when a newer incomplete snapshot exists. Associate omission metadata with the anchor actually used.
- Bound results to 100,000 paths and 16 MiB of UTF-8 path data. Run one worker at a time, with up to eight queued or active requests and a 120-second deadline per request. Cancel on workspace or exclusion changes.
- Stop the worker on cancellation, shutdown or failure. A failed read changes no workspace files or history.
- Compare worker results with existing reconstruction fixtures and test cancellation, incomplete inventory and invalid paths.
- Preserve the narrower 5,000-file and 8 MiB snapshot limits for linked verification path comparisons.
- Cancel queued and active verification endpoint reconstruction when the verification is cancelled.

## Privacy and limits

The worker runs locally and returns hashes and paths without source text. The existing 256 MiB snapshot and 100,000-event read bounds still apply. The preview checks current workspace identity and exclusions before displaying or applying results. Large histories exceeding these bounds require a narrower workflow.

Verification endpoint links also require a reconstructable complete anchor. Legacy or pruned histories without one can retain fingerprint-only verification results.
# Legacy snapshot projection

Unordered v1 snapshot file objects can be projected using a bounded streaming
pass. The pass retains at most 50,000 distinct keys and 4 MiB of key characters,
then reproduces the v1 key ordering and fingerprint. Duplicate file keys use
the last value, as in JSON parsing. Only requested references are returned.
Canonical snapshots continue to use the lower-memory streaming path.

Snapshots outside this streaming subset may use the full JSON parser through
the same verified file handle, up to 8 MiB. Larger unsupported snapshots are
skipped in the projected reader, which can use an older valid anchor. The
full-snapshot reader retains its existing limits. Corrupt fingerprints, unsafe
paths and invalid content references cannot seed reconstruction. The byte and
file limits still apply.

Workspace-reference workers also project complete manifests through the
verified streaming reader. Their intermediate snapshot paths are limited to
16 MiB of UTF-8 and the requested file count. A snapshot exceeding either
bound is skipped, even if later events would shrink its manifest. The worker
can use an older complete anchor when one remains available. Omission metadata
and the original fingerprint are validated with the manifest.
