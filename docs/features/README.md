# Parallax Feature Specifications

Related specifications include [workspace inventory](workspace-inventory.md),
[historical privacy audit](historical-privacy-audit.md),
[dependency policy review](dependency-policy-review.md),
[migration change review](migration-change-review.md), and
[activity-linked memory](memory-activity-evidence.md).

This directory defines feature behavior, scope, and acceptance criteria. A specification is not evidence that a feature is implemented.

## Status definitions

- **Implemented:** present in the source code and backed by tests or reproducible verification.
- **Partial:** some behavior exists, but one or more acceptance criteria remain unmet or unverified.
- **Planned:** approved or proposed work that is not currently available.
- **Research:** feasibility or prior-art investigation is required before committing to implementation.

Statuses below reflect the repository implementation as currently verified.

## Specifications

| Specification | Status | Purpose |
|---|---|---|
| [Causal pytest experiments](causal-pytest.md) | Partial | Bounded single-node pytest execution in the Linux provider. |
| [Workspace reconstruction responsiveness](workspace-reconstruction-responsiveness.md) | Implemented | Cancellable local worker for full-workspace restore references. |
| [Portable causal reports](causal-report-archives.md) | Partial | Explicitly selected reports with verified endpoint and file or hunk plan links. |
| [Copilot CLI boundaries](copilot-cli-boundaries.md) | Partial | Opt-in session hooks with fixture coverage and unverified real delivery. |
| [Cursor session boundaries](cursor-session-hooks.md) | Partial | Opt-in local session hooks with unverified provider delivery. |
| [Cline task hooks](../research/cline-task-hooks.md) | Partial | Opt-in task boundaries with fixture coverage and unverified provider delivery. |
| [Mutation attribution](mutation-attribution.md) | Partial | Evidence-labeled reports and temporal associations. |
| [Generic agent reporting](generic-agent-reporting.md) | Partial | Explicit, preview-confirmed local reports for unsupported agents. |
| [Event capture and recording](event-capture-and-recording.md) | Partial | Capture file changes and baseline inventories; folder add/remove/switch behavior is verified in a saved multi-root Extension Development Host workspace. |
| [Content storage and reconstruction](content-storage-and-reconstruction.md) | Partial | Hash, persist, diff, and snapshot-indexed reconstruction with explicit corruption and bounded-range handling. |
| [Streaming snapshot projection](snapshot-file-projection.md) | Implemented | Validate canonical snapshots incrementally for indexed single-file reconstruction. |
| [Snapshots, checkpoints, and replay](snapshots-checkpoints-and-replay.md) | Partial | Fingerprinted snapshots, retention anchors, checkpoints, and replay navigation. |
| [Git awareness](git-awareness.md) | Partial | Public Git API commits/checkouts and generic observed HEAD transitions. |
| [Session Explorer](session-explorer.md) | Partial | Browse local sessions and inspect a selected session. |
| [History Search](history-search.md) | Partial | Local metadata search has cancellable bounded scans, authoritative paging beyond the 1,000-row index head and in-memory 200-result pages. Large-catalog performance and manual verification remain. |
| [Historical Content Search](historical-content-search.md) | Partial | A separate local query over SHA-verified event-linked versions with exclusions, explicit bounds, paged catalog reads, original baseline search and read-only historical navigation; bounded discovery and manual keyboard/theme review remain limits. |
| [Configuration History](configuration-history.md) | Partial | Bounded dependency, configuration and migration history with read-only navigation. |
| [Timeline experience](timeline-experience.md) | Partial | Theme-aware history workspace, replay, historical editor handoff, comparisons, checkpoints, and restore actions. |
| [Safe Workspace Recovery](safe-workspace-recovery.md) | Partial | Inventory eligible text baselines, preview/restore complete historical text states, and choose textual hunks for one bounded single-file recovery; bounded multi-file three-way plans and journaled merges are also available. Semantic selection remains open. |
| [Verification Recorder](verification-recorder.md) | Partial | Manually confirmed direct-executable profiles persist bounded results and eligible-text fingerprints; a profile-aware Last Known Working State flow compares endpoints, opens verified single-root copies, and offers guarded recovery. Arbitrary VS Code test runs, per-test IDs, and sandboxed historical workspaces remain unsupported. |
| [Causal Rewind](causal-rewind.md) | Partial | Opt-in Linux isolation and file or text-hunk minimization passed delegated-cgroup and Remote WSL host fixtures. Wider platform support remains open. |
| [Development Black Box](development-black-box.md) | Partial | Opt-in VS Code task metadata and pathless diagnostic severity counts use separate bounded local v1 sidecars. The selected-session timeline filters task and diagnostic summaries; task time-overlap links are explicitly non-causal. Opt-in terminal metadata, verification and agent observations also appear in the unified view. Arbitrary test and debugger capture remain open. |
| [Agent Observability and Risk](agent-observability-and-risk.md) | Partial | Real offline Codex turn and Claude Code session boundaries, plus manual risk review, are supported. Provider semantics and broader policy coverage remain limited. |
| [Experiments and Parallel Workspaces](experiments-and-parallel-workspaces.md) | Partial | Manage, compare, archive and selectively merge local copies. Manual copies have no execution sandbox. |
| [Temporal Intelligence and Memory](temporal-intelligence-and-memory.md) | Partial | Bounded syntax search, [TypeScript semantic lineage](semantic-symbol-lineage.md), and evidence-linked memory are available. Broader project resolution remains open. |
| [Historical structure details](historical-structure-details.md) | Implemented | Classify bounded TypeScript, JavaScript and Python declaration changes. |
| [CLI, MCP, and Bug Packages](cli-mcp-and-bug-packages.md) | Partial | Bounded read-only inspection and confirmation-gated bundle staging are available. |
| [Smart Checkpoints and Productivity](smart-checkpoints-and-productivity.md) | Partial | Opt-in triggers, summaries and cross-session comparisons use recorded activity. |
| [Optional AI Intelligence](optional-ai-intelligence.md) | Partial | A consent-gated local Ollama adapter explains aggregate session observations. |
| [Release and Compatibility](release-and-compatibility.md) | Partial | Define CI, package, platform, accessibility, and publication evidence. |

## Rules for adding a specification

Every substantial feature must define:

1. Problem and user outcome.
2. Goals and non-goals.
3. User workflow and observable behavior.
4. Data/event/API changes, if any.
5. Privacy and security implications.
6. Failure modes and recovery behavior.
7. Acceptance criteria written so they can be verified.
8. Automated and manual test strategy.
9. Migration and compatibility requirements.
10. Explicit status and unresolved questions.

Use the following template when adding a new feature:

```markdown
# Feature: <name>

- Status: Research | Planned | Partial | Implemented
- Owner: <person/team>
- Related architecture: [ARCHITECTURE.md](../../ARCHITECTURE.md)

## Problem
## Goals
## Non-goals
## User experience
## Functional requirements
## Data and integration changes
## Privacy and security
## Failure behavior
## Acceptance criteria
## Test strategy
## Rollout and compatibility
## Open questions
```

Do not turn implementation ideas into acceptance criteria that cannot be observed. Prefer Given/When/Then or explicit measurable assertions.

[File history archives](file-history-archives.md) — Partial. Offline export, isolated import and confirmed additive merging into a stopped store preserve bounded complete file histories. Optional sidecar archives are handled separately. In-place garbage collection remains open.
