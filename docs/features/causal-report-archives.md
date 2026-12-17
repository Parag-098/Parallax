# Portable causal reports

Status: partial. Explicit history sidecar exports can include bounded causal reports alongside their verification records. Reports remain advisory and cannot authorize recovery.

## Scope

The CLI accepts `causal` with `verification` in the sidecar selection. A new version-four envelope includes validated reports linked to the archived passing and failing runs in the same session. Endpoint manifests are replayed and checked against the verification fingerprints. Change identities, the investigation fingerprint and file or hunk plans are recomputed. The existing version-two and version-three formats remain readable and are produced when causal reports are unselected. Optional verification evidence remains separately selected.

Reports with missing or foreign links, private path-like text, invalid plans, or excessive size are omitted and counted. Text-hunk plans are recomputed from verified archived content under a shared work budget. Plans that exceed the budget are omitted. Invalid imported reports and duplicate IDs are rejected. Import writes reports only into the newly staged store, validates them through the normal result reader, and retains the existing confirmation and incomplete-import marker. The archive contains report paths and hashes and should be reviewed before sharing.

Closed-store maintenance coordinates the causal result writer and retains reports only when their linked verification and history evidence can be validated. Unsupported or changed records stop maintenance. Export does not coordinate an atomic snapshot of independent writers. Any changed bytes require a new preview.

## Acceptance

Test version compatibility, selected and omitted reports, session/run links, file and hunk plan identities, malformed or private data, duplicate IDs, import confirmation and round trip. Existing history and verification records remain unchanged.
