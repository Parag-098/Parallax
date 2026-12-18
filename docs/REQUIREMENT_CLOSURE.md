# Requirement closure queue

This is the working queue for the remaining implementation and acceptance work.
The full mapping is in [the requirement matrix](REQUIREMENT_MATRIX.md) and
[TASKS.md](../TASKS.md). macOS is excluded. No release packaging or publication
is authorized during implementation.

## Implementation and verification

| Requirements | Current boundary and next work |
| --- | --- |
| CAUSAL-001/002/003 | Linux x86-64 and explicitly delegated WSL support Python unittest, pytest and doctest with bounded isolated experiments. Native Windows isolation and additional runtimes remain unimplemented. A native provider needs enforceable filesystem, network, process and resource boundaries. |
| TEMP-002 / REC-003 | Bounded TypeScript checker witnesses cover named and unique wildcard re-exports, including cross-project direct targets. Package-based inheritance, project-reference redirects, changed consumers across moves and broader semantic recovery remain unsupported. Keep ambiguous evidence out of automatic recovery. |
| VER-002 / BLACKBOX-002 | Opt-in per-path hashed mutation observations are available. Arbitrary runner observation and authoritative external authorship cannot be inferred from VS Code notifications. Extend only through verified provider mechanisms. |
| CORE-003 / CORE-004 / CORE-005 / TIME-001/002/003/005 / PERF-001 | Streaming, bounded indexing, inventory, search and checkpoint navigation are implemented. Broader distributions, cold-cache performance and large-history limits need further measured acceptance. Distinct-blob and 5,000-session migration measurements are documented. |
| VER-003/004 | Linked local multi-root comparison, preview and recovery are implemented. Real isolated Windows VS Code windows validated single-root and multi-root preview lifecycle and cleanup. Trust and other extensions remain controlled by VS Code. |
| INTEROP-001 / MEM-001 / EXPORT-001 | Guarded deletion, restore, linked notes, causal reports and opt-in archive evidence are implemented for supported sidecars. Unlinked records and unsupported external sidecars are deliberately excluded. Verify cross-platform transfer and maintenance within supported scope. |
| BLACKBOX-001 / AGENT-002 / EXP-001 | Windows PowerShell shell integration and Codex, Claude and Copilot boundaries have local evidence. Cline and Cursor provider delivery require isolated real-provider checks. Confirmed Codex experiment launch uses a managed copy with no security sandbox. |
| RISK-001 / PRIV-001 | Verified SQL batches, npm policy, credential changes and bounded historical privacy review are implemented. Heuristics cannot guarantee detection of all secrets. Further language-specific policies remain open. |
| INTEROP-002 / CORE-006 / COMPAT-001 | Independent SDK client passed on Windows. Linux and WSL client checks and remaining supported provider lifecycle checks need evidence. |
| AI-001 | Real local model and Ollama checks passed. Additional provider and environment coverage needs access and consent. |
| UI-001 / SHOWCASE-001 | Native Windows keyboard, theme and layout checks passed. Human screen-reader walkthrough remains open. |
| TEST-001 / DEMO-001 / REVIEW-001 / ACCEPT-001 / RELEASE-001 | Run the comprehensive integrated acceptance cycle, independent final review and hosted CI once actionable implementation is finished. No public release or Marketplace publication is authorized. |

## External actions

- Native Windows isolation needs a suitable enforceable facility and approval of
  any system configuration. The existing Windows bridge requires a delegated
  WSL systemd user scope.
- Provider-backed agent delivery requires installed compatible tools and
  authorization for any real model request. Use a local mock where supported.
- A human should complete the Windows screen-reader walkthrough.
- Cold-disk performance needs a controlled cache state and machine.
- The owner must review redistribution obligations before publication.
  Publication requires separate authorization.

## Checkpoint

See [the continuation checkpoint](PAUSED_CHECKPOINT.md) and individual feature
specifications for exact validation scope. Preserve the unrelated
`square-image.jpg` in the working tree. No release acceptance cycle is started
while actionable implementation remains.
