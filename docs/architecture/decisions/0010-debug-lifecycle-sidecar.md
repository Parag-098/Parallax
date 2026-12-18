# ADR 0010 · Debug lifecycle sidecar

## Decision

Observe public VS Code debug start and termination notifications only after machine-scoped opt-in, in a trusted local workspace with an active matching history session. Persist generated correlation IDs and boundary times in a separate versioned sidecar. A debug session must belong to an open workspace folder.

## Consequences

The sidecar excludes names, adapter configuration, paths, process identifiers, variables and output. It retains at most 1,000 observations or 4 MiB. An interrupted host or a change in recording context can leave a start without a termination. Boundaries establish observed lifecycle timing only. They cannot establish file-change causation or test results.

Existing history schemas remain unchanged. Older versions ignore the sidecar. Invalid records fail closed. Writes use a cross-window lock and durable replacement with authorization checked before staging and publication. Linux directory handles pin the storage directory. Windows retains the documented concurrent pathname limitations. Copy compaction and maintenance validate and coordinate this sidecar.

## Alternatives and rollback

The main event stream would change its persisted contract and expose debug activity to all history consumers. A separate sidecar permits disabling capture independently. Disabling the setting stops new observations. Existing local records remain available until removed through normal storage maintenance.

## Verification

Focused tests cover validation, retention, redirected directories, revoked authorization and copy compaction. The VS Code integration fixture exercises a debug lifecycle across verification endpoint capture.
