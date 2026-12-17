# Parallax Documentation Map

This file describes the documentation currently maintained in this repository. It supersedes the original “workflow pack” installation instructions; no copying or merging step is required for this checkout.

## Source of truth

- [`AGENTS.md`](AGENTS.md) defines the engineering rules and product safety boundaries.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) describes verified current architecture and explicitly labeled planned designs.
- [`docs/features/README.md`](docs/features/README.md) is the feature status index. A spec is not evidence that a feature is implemented.
- [`MASTER_SPECIFICATION.md`](MASTER_SPECIFICATION.md), [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md), and [`TASKS.md`](TASKS.md) define the authorized target and staged work.
- [`REPOSITORY_AUDIT.md`](REPOSITORY_AUDIT.md) and [`TEST_MATRIX.md`](TEST_MATRIX.md) contain observed baseline evidence and gaps.
- [`docs/review/INDEPENDENT_REVIEWER.md`](docs/review/INDEPENDENT_REVIEWER.md) governs separate read-only reviews.
- [`PROGRESS.md`](PROGRESS.md) is the concise resumption checkpoint.

## Skills

Reusable workflows live under `.agents/skills/`: feature implementation, bug investigation, architecture changes, and independent review. Follow repository instructions first and verify current source before relying on any historical note.

## Accuracy

History capture, sessions, snapshots, reconstruction, Git observation, timeline, and guarded restore have partial implementations. Verification recording is partial and limited to manually confirmed, machine-configured direct executables; a profile-aware Last Known Working State flow also supports bounded isolated opening and guarded recovery preview. Development Black Box is partial: machine-scoped opt-ins capture supported VS Code task lifecycle metadata and pathless diagnostic severity counts in separate bounded local sidecars, with exact-session overlays and local task/severity filters. Arbitrary test-run attribution, terminal output, debugger/agent activity, verified state binding, and causal file attribution remain unsupported. Causal Rewind remains Research / Planned: endpoint-linking and bounded single-root materialization prerequisites are implemented, but no experiment execution or minimization exists. Search, agent recording, parallel experiments, temporal memory, CLI, MCP, and bug-package export remain unimplemented unless a later feature-index update is backed by source and test evidence.
