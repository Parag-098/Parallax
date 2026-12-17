# ADR 0008: Capture Codex turn boundaries through an explicit local hook

- Status: Accepted; a bounded fixture-backed implementation is present. Codex compatibility remains unverified until provider runtime testing passes.
- Date: 2026-12-15

## Context and problem

Parallax has no public VS Code API that observes all activity from unrelated coding agents. The AGENT-001 research inventory found documented Codex lifecycle hooks, but their input can include prompts, tool arguments/results, transcript paths, workspace directories, and other private data. Codex requires non-managed hook definitions to be reviewed and trusted; hook events can also affect agent execution if handlers return decisions or invalid output.

The first agent slice needs to record a useful boundary without claiming that a process, tool call, or file edit was caused by an agent.

## Decision

- Implement one Codex command-hook adapter for `UserPromptSubmit`, `Stop`, and `Interrupt`. Treat these as provider-reported turn boundaries and record observation time, not an undocumented provider event timestamp. The helper, bounded sidecar, user-reviewed setup snippet, and workspace-wide panel are implemented; provider runtime behavior is unverified.
- Capture only generated record IDs, event kind, adapter/version, workspace ID, hashed provider session and turn correlation keys, observation time, and boundary state. Ignore prompts, outputs, tool metadata, transcript paths, working directories, environment variables, model/account identifiers, and process IDs.
- Use a machine-scoped opt-in setting, default off. Parallax publishes a fresh local control record only for an enabled, trusted, local single-root workspace; the helper fails closed when it is absent, stale, disabled, or mismatched.
- Provide a user-reviewed setup snippet and manual removal instructions. Parallax does not edit Codex settings or project hook files. Codex's hook trust UI remains an explicit user step.
- Store records in a separate bounded, versioned sidecar. Display them as workspace-wide agent observations, visibly separate from the selected Parallax history session and file events.
- On invalid or unsupported input/storage state, the observer returns Codex's documented neutral result and does not add a permission decision, rewrite input, or inject context.

## Alternatives considered

- Infer agent identity from OS process trees: rejected because process ancestry is incomplete and cannot establish which workspace changes a process caused.
- Read Codex transcripts: rejected because the transcript format is not documented as a stable hook interface and includes substantially more sensitive content.
- Capture prompts or tool arguments/results: deferred because they can contain credentials, source code, paths, and commands and are unnecessary for boundary observations.
- Automatically edit Codex user/project settings: rejected because it would silently install executable hooks and could alter shared project files.
- Implement Copilot hooks first: deferred because the VS Code hook path is currently documented as preview and target engine compatibility has not been established.

## Consequences and trade-offs

- The first slice can show that Codex reported a turn boundary but cannot explain intent, exact completion semantics, code attribution, test outcomes, or agent identity from file history.
- The Codex command-hook helper adds bounded synchronous latency. The generated snippet must use a short timeout; actual runtime behavior and permission non-interference still require a disposable Codex session.
- The local setup depends on Node.js being available to Codex's hook process and on the configured Parallax helper path remaining valid after extension updates. Both limits must be visible to users.
- Provider-side session/turn IDs are hashed before persistence. Observation times are local hook receipt times and may differ from provider event time.
- The workspace-wide panel is independent of the currently selected Parallax session. It does not imply a session join or causal relationship.

## Security and privacy implications

Hook input is untrusted JSON. The helper must enforce a byte limit, validate event-specific required fields, use only the configured local Parallax storage directory, verify the provider's local root matches the registered workspace, and never execute payload fields. The control file must be atomically written and read without following symlinks. Capture must stop when setting, trust, workspace, or host lifecycle state changes.

The provider hook command runs with the user's OS permissions and may be invoked by Codex. Setup therefore shows the exact events, fields, executable path, timeout, and removal steps before the user copies it. No network request or external inference is introduced.

## Data migration and compatibility

Write only to a new `agent-observations-v1.jsonl` sidecar under Parallax extension storage. Do not change schema-v1 file/Git events or existing task/diagnostic/verification sidecars. Older Parallax versions ignore the new file. Unsupported or corrupt sidecar records fail closed and do not affect other history.

## Verification gate

Fixture tests must prove that prompt/output/tool/path sentinels never persist; malformed, oversized, duplicate, reordered, wrong-workspace, stale-control, disabled-setting, corruption, concurrency, and timeout paths must be covered. Source Extension Host tests must exercise setup and lifecycle. A disposable real Codex session must verify hook discovery/trust/event delivery and unchanged permission flow before the integration is called supported.
