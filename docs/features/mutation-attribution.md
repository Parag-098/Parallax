# Mutation attribution

Parallax displays the observed file operation alongside evidence about possible sources in Development Activity and regression investigation. A recorded save can originate from recovery or editor activity. It does not establish a human author.

## Evidence levels

- **Observed** identifies a Parallax recovery write recorded by the extension after the confirmed operation. The marker is optional in new history records and does not authenticate an external author. Older records remain readable without it.
- **Reported** identifies an unverified statement from a generic agent reporter, bound to the exact visible session, sequence, event ID and path.
- **Temporal** identifies a single overlapping agent or manual task interval. Generic reporter task boundaries are unverified statements. Timing evidence does not identify the author.
- **Ambiguous** identifies competing reports, overlapping task intervals, or a report alongside an independently unlinked interval. The display retains the distinction between an unverified report and a time overlap.
- **Unknown** means the available observations do not identify an author.

Codex turn boundaries, Claude session boundaries and manual task checkpoints have different semantics. Generic task intervals require one start and at most one terminal statement for the same agent and task key. Duplicate, reversed or missing starts withhold the interval and mark coverage incomplete. A report for the same generic task does not count its own interval as an independent source. Open intervals are capped at one hour and mark evidence as incomplete. Missing or invalid sidecars leave file history available with partial coverage. A human editing during an agent session can produce the same temporal association.

Reports are local and optional. The generic reporter uses explicit preview and confirmation as described in [generic agent reporting](generic-agent-reporting.md). Current path exclusions apply before evidence is displayed. Investigations inspect the latest recorded operation for each endpoint within a 5,000-event scan bound. A later conflicting operation or a rename with an excluded path prevents attribution to an older matching version. Recorded saves and modifications with identical previous and current hashes are skipped as no-ops. A rename can explain the removal of its source when both paths are visible. A destination without a recorded matching content hash remains unattributed. Other changes without a matching event may have no attribution.
