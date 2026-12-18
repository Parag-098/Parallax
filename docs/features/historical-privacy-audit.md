# Historical privacy audit

## Scope

**Parallax: Audit Historical Privacy** is an explicitly confirmed, local,
read-only check of existing visible event-linked text. It uses the same
heuristic credential detector as recording. It reports counts only. It never
displays paths, identifiers, hashes, snippets or credential values, and never
changes history, sends data or starts recording.

The scan considers create, modify and save events. A previous-content reference
is included only when the original history establishes that hash on the same
visible path. Baseline-only files, rename-only records and unreferenced blobs
are outside the scope. Current exclusions apply before any content read.
Renames from excluded origins remain inaccessible.

## Limits and failure behavior

The scan examines at most 100 sessions, 2,000 original event records and
500 unique blobs. A shared 32 MiB budget covers session metadata, event
prefixes, original baseline snapshots and content. Each blob is limited to
2 MiB and each baseline to 8 MiB and 5,000 files. Failed bounded reads can
charge their full allowance. The displayed byte count is the charged budget,
not a measurement of successful content reads.

The audit reads original prefixes and requires the original baseline to
establish visibility. Missing, retained-away, malformed or corrupt evidence,
unverified previous references, unreadable content and exceeded limits make
coverage incomplete. The directory walk is capped at 100,000 entries. Session
selection follows directory enumeration order, so a capped scan does not
necessarily cover the newest sessions. Cancellation returns no partial result.
Changes to the workspace or exclusions cancel the command.

Matching event counts deduplicate repeated references to the same version
within an event. A match indicates a likely credential. The detector can
produce false positives and false negatives, so a zero count cannot establish
that history is free of credentials. The audit does not scrub old history.

## Verification

Focused tests cover visible content, exclusion and rename provenance, verified
previous references, corrupt and missing evidence, bounded event prefixes,
read-only behavior and cancellation. The command requires a ready local
workspace and explicit confirmation. Historical privacy remediation and
credential rotation remain separate owner decisions.
