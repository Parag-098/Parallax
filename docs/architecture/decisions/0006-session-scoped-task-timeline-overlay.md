# ADR 0006: Render Session-Linked Task Activity as a Timeline Overlay

- Status: Accepted.
- Date: 2026-12-15.

## Context

The opt-in task recorder stores validated start/completion records in a bounded sidecar. The schema-v1 event stream intentionally has no task event kind, and task metadata omits names, commands, arguments, PIDs, and output. A separate QuickPick can inspect the sidecar, but it does not help users compare a task outcome with the file and Git history from the same recording session.

## Decision

The timeline may display a separate task activity panel from the existing sidecar. Only summaries whose persisted session ID exactly matches the selected history session are included; tasks without a session link remain available from the task history command. The extension sends at most the 100 newest linked summaries and does not send the workspace ID. Outcome and category filters run locally in the webview.

For a completed linked task, the panel can link to at most three file or Git events in its observed start/end time window from the currently loaded event page. The panel labels these as time overlaps and states that overlap does not establish causation. Incomplete tasks receive no inferred end time or overlap window. A task-sidecar read/validation failure leaves the event timeline usable and reports a generic unavailable state.

This is a read-only display join. It adds no task or verification fields, writes no event, and does not modify either persisted schema. Older extension versions continue to ignore the task sidecar.

## Alternatives

- Add task records to schema-v1 history events: rejected because older readers reject unknown event kinds and the sidecar already provides a bounded versioned contract.
- Attach surrounding file changes to task records: rejected because timestamp overlap does not establish causation and would add persisted attribution claims.
- Show all task sidecar rows in every selected session: rejected because rows without an exact session link have no defensible session relationship.

## Consequences

- Users can filter selected-session task observations and navigate to file/Git events in the loaded event page.
- More than 100 linked task summaries are truncated in the timeline panel; the existing task history command remains available for full retained metadata.
- A task outside the currently loaded event page may show no overlapping events until the user loads older history.
- Corrupt task metadata does not block file-history browsing.

## Rollback and compatibility

Removing the overlay does not require a sidecar migration. The sidecar and schema-v1 event stream remain readable and unchanged. The view message addition is versioned independently as task activity schema version 1.
