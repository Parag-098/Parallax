# Implementation Plan

This plan stages the user-authorized product direction around the existing extension and its persisted-history contracts. Statuses are evidence-based; a planned milestone is not a claim of implementation.

## Milestones

| ID | Milestone | Dependencies | Status / exit evidence |
|---|---|---|---|
| M0 | Preserve worktree, inspect source/specs, reproduce baseline | None | Complete: `npm run build` and `npm test` pass on 2026-12-13; see `REPOSITORY_AUDIT.md`. |
| M1 | Stabilize existing extension and resolve confirmed defects | M0 | Complete for current defect set: manifest identity fixed, host integration passed, toolchain docs/lock reconciled, and dependency audit clean. |
| M2 | Establish specifications, task map, decision log, and acceptance matrix | M0 | Complete: target docs and feature specs indexed; feature statuses remain evidence-based. |
| M3 | Harden current event, storage, reconstruction, snapshot, and recovery paths | M1 | Partial: raw schema-v1 records remain readable; event ordering and workspace/session lifecycle, reconstruction, snapshot bounds, restore path checks, and durable recovery journal have focused coverage. Retention streams snapshot/checkpoint metadata, preserves the current cutoff write and all extant anchors, and skips cleanup for an invalid/unreadable event prefix; 1,200-checkpoint and cutoff regressions cover these cases. A 10,000-checkpoint/1,001-snapshot benchmark measures local retention time and sampled working set. Exact-256-MiB empty and 925,000-entry manifest reads are measured; the key-heavy case exposes a sampled 1.075 GB RSS increase and 2.8 s validation. Indexed single-file reconstruction now avoids a second full path map, but a schema-v1-compatible streaming design and direct Extension Host latency/peak-memory measurement remain open. |
| M4 | Verification and Development Black Box vertical slice | M3 | Partial: configured direct-executable Verification Recorder and profile-aware Last Known Working State opening/recovery flow are implemented and exercised in source and packaged Extension Host tests; opt-in task metadata and diagnostic count sidecars have exact-session timeline overlays; AGENT-002 adds a fixture-backed Codex boundary-only sidecar and workspace-wide panel. Arbitrary VS Code test API capture, test IDs, debugger and agent prompt/tool sources, state binding, and causal file attribution remain. |
| M5 | Historical search and temporal code intelligence | M3 | Partial: bounded historical search, TypeScript/JavaScript/Python syntax history, change impact and a rebuildable dependency graph are available. Semantic identity and broader resolution remain open. |
| M6 | Causal Rewind experiment runner | M4 | Partial: bounded minimization and opt-in Linux x86-64 isolation provider are implemented. Delegated cgroup execution and wider platform acceptance remain unverified. |
| M7 | Selective recovery and recovery journals | M3, M6 | Partial: journaled multi-file three-way and bounded textual-hunk recovery are available with preview and confirmation. Structural selection and broader acceptance remain open. |
| M8 | Documented AI-agent adapters and advisory risk analysis | M3 | Partial: manual task boundaries and comparisons, bounded risk review and a fixture-backed Codex turn pilot are available. Real provider delivery and additional adapters remain unverified. |
| M9 | Parallel experiment workspaces and development memory | M3, M6 | Partial: managed experiment copies, comparison and selective merge, categorized notes and evidence-linked automatic summaries are available. Agent adapters and broader project knowledge remain open. |
| M10 | CLI, MCP, export/import, and reproducible bug packages | M3, M5 | Partial: read-only inspection, explicit offline checkpoint creation and selected-file bundle staging exist. Full history import and broader management remain open. |
| M11 | Product UI, accessibility, onboarding, privacy controls, showcase assets | M4-M10 | Partial: integrated sidebar workflows and narrow synthetic visual preview are available. Native visual, accessibility and showcase acceptance remain open. |
| M12 | Cross-platform CI, security/performance validation, VSIX release candidate | M1-M11 | Partial/planned; no marketplace publication or remote push. |

## Execution rules

1. Work from the smallest complete vertical slice, not from a feature checklist alone.
2. Before any persisted contract change, add an ADR describing schema, reader compatibility, crash behavior, limits, privacy, and rollback.
3. Preserve all pre-existing worktree changes. Use targeted patches and inspect the diff after each milestone.
4. Add regression tests with behavior changes. Run requested targeted tests and then available full validation. Do not treat compilation as acceptance.
5. Update `TASKS.md`, `PROGRESS.md`, feature status, `KNOWN_LIMITATIONS.md`, and `CHANGELOG.md` after each substantial milestone.
6. Use a separate read-only review context for architecture, persistence, security, process execution, or UI-boundary changes.
7. Package and inspect a VSIX locally; do not publish, push, or create a public release.

## Active next steps

1. Continue the remaining P0 verification and privacy gaps; the 256 MiB read cap is measured with empty and key-heavy manifests, while other manifest shapes, cold storage, and cross-platform storage behavior remain open evidence.
3. Manually exercise History Search QuickPick paging, keyboard navigation, focus, and theme behavior; keep its beyond-head limitation explicit.
4. Continue the remaining P0 verification, privacy, and final acceptance gaps without widening the current local-first product boundaries.
5. Run hosted cross-platform CI; the Linux Extension Host job uses `xvfb-run -a` per VS Code CI guidance.
