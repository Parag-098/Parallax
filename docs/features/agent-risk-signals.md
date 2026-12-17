# Agent risk signals

## Scope

The explicit session review can compare visible file events with a user-configured set of expected paths during linked VS Code task windows. It can also identify test-like path removals and report whether a configured test verification was observed after the latest removal. These signals are advisory. Task timing and agent turn boundaries do not establish who changed a file.

The scope applies to all observed tasks in the selected session. Current task metadata contains a category and timing, but no task name or declared scope. Users supply the expected paths and test verification profile IDs explicitly. An empty list leaves the corresponding check unconfigured. Match paths using case-sensitive slash-separated relative globs with \`*\`, \`?\`, and \`**\`. A path outside the expected scope is reported only when its event time falls within a completed linked task window. Rename endpoints are both checked when visible.

## Evidence and limits

- Analyze at most 2,000 session events, 1,000 task summaries, 2,500 verification summaries, and 5,000 endpoint links. Return up to 20 evidence rows per signal and report the total count.
- Test removal recognizes the same path conventions as the session risk review. It does not inspect file contents or infer that a test was disabled.
- Test execution evidence requires a configured profile ID, a completed verification with exact before and after states, and matching single-root session endpoint links after the removal. A failed verification still establishes observed execution. A successful test run does not establish adequate test coverage.
- Missing, unavailable, truncated, or unlinked evidence is reported as unknown where it prevents the execution check. An absence in the inspected records does not prove tests did not run.
- Current exclusions apply before path evidence is exposed. A rename is omitted if either endpoint is excluded. Results contain event and sidecar identifiers and paths only, without command text, source text, prompts, or tool data.

## Compatibility and failure behavior

The analysis is an on-demand, read-only computation over existing history and task/verification sidecars. It introduces no persisted schema or execution. Invalid context, duplicate identities, unsafe paths, invalid policies, or exceeded analysis bounds fail the review. A changed workspace or session should cancel presentation. The caller supplies current visibility and evidence-availability information.

## Acceptance criteria

- Tests cover scope matching, overlapping task windows, excluded paths, incomplete evidence, test removal and renames, linked passing and failing verification, and malformed inputs.
- Review results link to precise event and sidecar evidence and describe temporal association without attributing edits to an agent.
- The extension uses explicit user configuration and the existing bounded session review workflow.
