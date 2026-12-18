# Portable task-linked development notes

## Scope

An explicit `task-evidence` archive selection alongside `memory` includes only completed task observations referenced by included notes. Their history sessions must be present in the archive. Task metadata remains limited to the existing allowlisted category, timestamps, outcome, exit code and identifiers. No commands, task names or output are included.

## Compatibility and failure behavior

Version 5 adds the task records to the optional sidecar envelope. Earlier versions remain readable and are produced when task evidence is unselected. Import validates record ordering, workspace identity, session links and note references before staging a new store. Missing or incomplete task evidence prevents inclusion of the corresponding note. An unreadable or invalid task sidecar causes all task-linked notes to be omitted while unrelated archive data remains available. No task is executed on import. Other sidecars retain their existing explicit selections.

## Acceptance

- CLI preview and confirmed export require explicit selection and include only referenced completed tasks.
- Import rejects foreign, duplicate, incomplete and unlinked task records and preserves usable note evidence in the staged store.
- Existing archive formats and default exports remain unchanged.
