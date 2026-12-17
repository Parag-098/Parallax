# ADR 0007: Record Bounded Diagnostic Severity Observations

- Status: Accepted.
- Date: 2026-12-15.
- Related task: BLACKBOX-003.

## Context

The Development Black Box needs a supported way to observe compiler/linter diagnostics without claiming to see arbitrary test runs or terminal activity. VS Code exposes `languages.onDidChangeDiagnostics`, changed resource URIs, and current diagnostic collections. Diagnostic objects can also contain sensitive human-readable messages, source labels, codes, ranges, and related information. Adding any of that to the existing schema-v1 event stream would change a persisted history contract and increase content exposure.

## Decision

Use the public `vscode.languages.onDidChangeDiagnostics` event and `vscode.languages.getDiagnostics(uri)` to produce coalesced count observations. Capture is controlled by machine-scoped `parallax.blackBoxDiagnosticsCaptureEnabled`, off by default. It requires a trusted local workspace and an active history session matching the current workspace identity. Changed URIs are mapped to workspace roots and current exclusions before diagnostic objects are counted.

Coalesce changes for 500 ms, inspect at most 200 URI candidates across that window, and cap each observation at 50 changed eligible URIs, 200 diagnostics per URI, and 5,000 diagnostic objects total. Store only generated observation ID, workspace hash, exact history session ID, observation timestamp, number of sampled URIs, counts for error/warning/information/hint, and a `truncated` flag. Never persist paths/URIs, diagnostic messages, source labels, codes, ranges, related information, file contents, or task identifiers. Counts describe current diagnostics on the touched eligible resources at observation time; they do not establish causation or workspace-wide resolution. A coalescing window with no eligible sampled URI creates no record.

Persist observations in `black-box/diagnostic-observations-v1.jsonl`, a separate local sidecar capped at 1,000 entries / 4 MiB. The selected-session timeline can display at most 100 exact-session-linked summaries and filter them by severity. A corrupt diagnostic sidecar must not prevent file history or task observations from loading. Do not modify schema-v1 events, task activity, verification records, or other sidecar schemas.

## Privacy, compatibility, and migration

Severity counts and timestamps still disclose that compiler/linter activity occurred, so capture is opt-in and machine-scoped. Paths are used transiently to enforce workspace and exclusion boundaries, then discarded. Existing file exclusions continue to apply; the diagnostics observer performs no file reads. Older extension versions ignore this new file, and no migration is required. Removing the feature requires no change to existing event records.

## Failure behavior

Invalid records and corrupt sidecar data fail closed for diagnostics only. Readers return a generic diagnostics-unavailable state while retaining task and file history. Bounded-sample truncation is explicit and never presented as a complete diagnostic count. Missing workspace/session context, untrusted workspaces, remote URIs, excluded resources, or disabled settings produce no record.

## Alternatives considered

- Persist diagnostic messages, codes, sources, or ranges: rejected because these fields can expose source text, private paths, or project-specific information.
- Persist every URI: rejected because paths can be sensitive and are unnecessary to display aggregate severity counts.
- Add diagnostics to schema-v1 events: rejected because it changes an existing persisted contract and forces compatibility behavior on old readers.
- Treat zero counts as a resolved state: rejected because the API only exposes a snapshot for the changed resources, not complete workspace or task causality.

## Source

VS Code's [Extension API reference](https://code.visualstudio.com/api/references/vscode-api) documents `DiagnosticChangeEvent`, `languages.onDidChangeDiagnostics`, diagnostic collections, and diagnostic fields.
