# Parallax Master Specification

- Status: Approved product direction. Current implementation is partial, with release gates tracked in the requirement matrix.
- Source: User-authorized engineering directive dated 2026-12-13 (Asia/Calcutta).
- Product: A local-first VS Code development history, observability, and recovery platform.

## Product outcome

Parallax records supported development activity, connects verification evidence to recorded workspace states, and helps developers inspect and recover work. It complements Git; Git remains authoritative for shared version control.

**Tagline:** Record everything. Understand what broke. Rewind intelligently.

The target product serves engineers working manually or with coding agents. It should help them understand development changes, recover lost work, test alternate changes safely, and inspect evidence about regressions. It is not a general-purpose IDE, an AI chatbot, or a replacement for Git.

## Product invariants

1. Core history, reconstruction, and recovery operate locally and offline.
2. Existing schema-v1 events, UTF-8 text SHA-256 hashes, ordering, and readable user history remain compatible. New contracts require explicit versions and migration tests.
3. Observations, correlations, and experimental findings are labeled separately. A test result or correlation does not prove a unique cause.
4. Unsupported, excluded, incomplete, or corrupt history is reported as unavailable; Parallax never invents content or claims complete capture.
5. Inspection is read-only. Restore and recovery show a preview, preserve a pre-operation state, require confirmation, and report partial failure.
6. Recorded commands are never replayed automatically. Any verification run requires a user-selected/approved task and clear execution confirmation.
7. Raw terminal output, agent prompts/responses, environment values, credentials, and secrets are not captured by default.
8. Optional network or AI features remain disabled by default and cannot become a core dependency.
9. UI messages, archive paths, workspace paths, event IDs, and task metadata are untrusted and validated at their receiving boundary.
10. Work remains bounded by explicit limits for file count, bytes, events, runtime, experiment count, and concurrency.

## Current product boundary

Source and tests currently establish a VS Code extension with local JSONL/content-blob storage; text-file capture; public Git API observations; sessions, checkpoints, snapshots, paginated timeline, event and historical-content search, and guarded workspace restore. Optional task lifecycle metadata, manually confirmed direct-executable verification, diagnostic severity counts, and a fixture-backed Codex turn-boundary pilot are implemented as partial, local sidecar workflows. Unified terminal metadata, bounded structural search, managed experiment copies, evidence-linked notes, read-only CLI/MCP and an opt-in restricted Linux causal provider are present. Arbitrary test and debugger capture, agent prompt/tool activity and broader platform support remain open. Full current limitations are tracked in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) and the individual feature specifications.

## Target capability groups and status

| Group | Target | Current status |
|---|---|---|
| History and time travel | Durable ordered capture, verified reconstruction, search, compare, checkpoints | Partial; event and historical-content search exist, while pagination and scale remain incomplete |
| Development Black Box | Explicitly supported task/diagnostic/Git/verification observations with provenance | Partial; Git, task sidecar, exact-session task timeline overlay, opt-in diagnostic count sidecar and severity-filtered timeline, direct-executable verification, and a fixture-backed Codex turn-boundary pilot exist; arbitrary test/terminal/debugger/agent prompt/tool sources and causal file attribution remain planned |
| Verification | User-approved test/task results tied to bounded workspace fingerprints | Partial; confirmed direct-executable profiles and endpoint comparison exist; VS Code per-test identifiers and stronger execution containment remain open |
| Causal Rewind | Isolated change minimization with experiment evidence and limits | Partial; restricted Linux provider and bounded file-level minimization require additional host validation |
| Selective recovery | File/change/hunk recovery with conflict previews and rollback | Partial; bounded single-file textual-hunk selection is implemented, and bounded multi-file three-way planning are available; symbol-aware selection remains planned |
| Agent observability and policy | Opt-in documented adapters and evidence-based advisory risk signals | Partial; a fixture-backed Codex turn-boundary pilot exists, but provider delivery remains unverified and bounded advisory risk signals are available |
| Experiments and memory | Local alternatives and evidence-linked local knowledge | Partial |
| Interoperability | Local CLI, MCP, and reproducible bug bundles | Partial |
| Product/release quality | Accessible UI, CI, verified package, docs, demos, release evidence | Partial; screenshot review and release pipeline outstanding |

## Scope and rollout

Implement in dependency order recorded in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Each feature must have a status-bearing specification, acceptance criteria, privacy and failure behavior, compatibility plan, tests, and independent review before it is called implemented. The task inventory in [TASKS.md](TASKS.md) maps the directive sections and final acceptance groups to implementation and evidence.

Initial rollout is local-only. New capture sources are opt-in or explicitly user-initiated. No new data is exported or synced. Optional AI can be considered only as a separate documented feature after deterministic local behavior is useful and complete.

## Privacy, compatibility, and migration implications

- Extending capture to task processes, diagnostics, or agents increases sensitivity because task labels, paths, timing, and agent metadata can reveal project activity. Capture must be configurable, metadata-only by default, and local.
- Verification and experiment records can alter the meaning of prior states. They must bind to a manifest fingerprint and report incomplete/raced states as inconclusive. They must not retroactively certify a state.
- Schema-v1 history must remain readable. Prefer separate versioned sidecar records for new domains until an event-schema migration is justified. Any event-kind change must include old-reader behavior and migration tests.
- A state manifest may include private filenames and content hashes; it remains in extension storage and follows existing exclusions/limits. File contents are not copied into verification metadata.
- Process execution can run project code with the user's privileges. Any execution workflow must show the selected task, require an explicit action, avoid ambient secret copying, and disclose that it is not a security sandbox.
- Recovery and experiment workspaces create local copies of source. They must stay inside an explicit Parallax-managed temporary root, enforce cleanup and quotas, and never mutate the active workspace during investigation.
- Agent prompts/responses may contain credentials or customer data. Capture is disabled by default, conservative redaction is required, and adapters must be explicit about what they observe.
- No cloud account, network call, telemetry, external AI provider, native database, or new mandatory service is part of the approved core direction.

## Non-goals

- Claiming universal recording or full workspace reconstruction when capture is bounded.
- Replacing Git, silently rewriting commits, or restoring excluded/binary content.
- Executing untrusted historical commands or copying environment secrets into experiments.
- Claiming a unique root cause from a minimized failing set.
- Automatically changing code based on an AI suggestion.
- Reporting cross-platform or performance results that were not measured.

## Acceptance evidence

Acceptance is governed by [TEST_MATRIX.md](TEST_MATRIX.md), [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md), and the 40 final acceptance groups in directive §34. No group is considered satisfied by documentation or a mock-up alone; it needs a test, reproducible manual procedure, or explicitly identified external limitation.
