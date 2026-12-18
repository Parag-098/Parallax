# Development notes linked to causal experiments

## Scope

Users may attach a development note to a saved causal experiment report in the current workspace. The note stores the report identifier only. The report remains an advisory record of tested conditions. Opening it never runs an experiment or authorizes recovery.

## Design and compatibility

Schema v6 adds the causal reference. Existing note schemas remain readable. The extension, CLI and read-only inspection resolve the reference against the workspace's validated local report. Missing, deleted, corrupt or foreign reports make the note unavailable. Reports and their source paths are not copied into note text.

Explicit report deletion refuses reports referenced by a development note. Remove the linked note first. Unreadable memory also blocks report deletion until it has been inspected and repaired. The deletion guard holds the memory writer lock before the causal writer lock, consistent with sidecar maintenance.

The report must have a validated change plan whose paths are visible under the current exclusions. Legacy reports without a path plan cannot be linked. Likely credential-bearing paths or labels also prevent linking.

History archives include a causal-linked note only when the corresponding validated report is included. Other archives omit the note and count it in the omission summary. Import checks the reference against the archived report set.

## Acceptance

- A user can select a saved report, save a categorized note, and open its evidence from the note.
- Missing or invalid reports prevent publication and cause existing references to be marked unavailable.
- Preview-confirmed CLI management and read-only inspection use the same validation.
- Archives preserve linked notes only when the report is included and reject tampered references.
- No execution, automatic recovery or remote requests occur.
