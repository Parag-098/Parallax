# ADR 0002: Capture Opt-In Task Lifecycle Metadata in a Separate Sidecar

- Status: Accepted.
- Date: 2026-12-13.

## Context

The Development Black Box requires supported build/task outcomes, but schema-v1 only accepts the existing file, session, checkpoint, snapshot, and Git event kinds. Adding task records to that stream would change a persisted contract and break older readers. VS Code's task API exposes task start/end and process end events, but it does not provide a stable, privacy-safe command identity across all task providers.

## Decision

The first task-capture increment is disabled by default and controlled by a machine-scoped setting. It observes only public VS Code task start, process-end, and task-end events while Parallax is active in a trusted local workspace. A new `task-events-v1.jsonl` sidecar stores generated run identity, workspace hash, optional active Parallax session ID, timestamps, an allowlisted coarse task category, outcome, and VS Code's exit code when supplied.

Task names, task definitions, source labels, command text and arguments, process IDs, output, environment values, paths, and file content are excluded. Unknown task types map to `other`. A start with no completion remains incomplete; no-process task outcome is `unknown`; a process end with undefined exit code is `cancelled` because that is how VS Code documents terminated tasks.

The sidecar is bounded, validated, atomic, and serialized across windows. It is independent from verification's sidecar and the schema-v1 event stream. Old versions ignore it. Malformed or unknown versions fail closed and are not rewritten. The main timeline and any causal interpretation are out of scope for this increment.

## Alternatives

- Extend schema-v1 event kinds: rejected because existing readers reject unknown event kinds.
- Store arbitrary task labels or definitions: rejected because these are workspace/extension-provided strings that may contain commands or secrets.
- Record terminal output: rejected because output can contain credentials, source content, or customer data.
- Infer missing task results from exit-less task-end events: rejected because the public API does not prove success.

## Consequences

- Task results remain local and can be inspected independently of the timeline.
- Crashes leave a start record that is reported as incomplete rather than successful.
- The category is intentionally coarse, and unknown sources are not attributable.
- Tasks that start before extension activation, while capture is disabled, in an untrusted workspace, or in a non-local workspace are outside coverage.
- The recorder does not prove which file changes occurred during a task or establish causal attribution.

## Rollback and compatibility

Disabling the setting stops observing new starts; already observed runs may still receive their end event. Existing sidecar data remains local and bounded. No schema-v1 or verification records are rewritten. Removing this feature would leave an orphan sidecar that older versions safely ignore.
