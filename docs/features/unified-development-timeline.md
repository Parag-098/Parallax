# Unified development timeline

## Scope

The investigation timeline combines recorded history, verification runs, VS Code task, terminal and debug observations, diagnostic counts and agent turn boundaries for a selected Parallax session. It reads the existing stores and writes no new records. Each source retains its own schema and retention rules.

It also includes opt-in debug lifecycle boundaries with the exact recorded session ID. Each row represents one observed start or termination. Missing boundaries remain unknown. Debug configuration, paths and process details are omitted. A debug boundary does not establish the cause of a nearby change. An unavailable debug sidecar leaves other sources usable. The existing bounded paging and refresh rules apply.

Opt-in [Codex tool observations](codex-tool-observations.md) appear as workspace observations when their timestamps fall within the selected session window. Only the tool category is displayed. Timing does not establish causation or session membership.

## Evidence and scope

- History rows retain the exact session sequence and event identity. Current path exclusions apply to both ends of a rename. Event content, arbitrary metadata and checkpoint names are omitted.
- Verification rows require a recorded session link on the run. A validated endpoint link supplies its sequence and phase when available. A run without an endpoint link remains visible with no sequence. The status describes the recorded verification evidence.
- Task and diagnostic rows require the exact recorded session ID. Task outcomes preserve unknown and incomplete states. Diagnostic counts cover sampled resources only, and the truncation flag remains visible.
- Terminal rows require the exact recorded session ID. VS Code shell integration supplies start and end boundaries and an optional exit code. An absent exit code is unknown, and an unmatched start is incomplete. The sidecar stores no command text, output, shell name, terminal name, working directory or environment. Terminal capture requires a supported VS Code shell integration API and explicit opt in. It cannot observe terminals without shell integration.
- Agent boundaries have no Parallax session ID. The timeline includes workspace observations whose start falls within the selected session's recorded time window and labels their scope as workspace. The overlap does not establish which task or change an agent caused.
- Sorting uses observed timestamps with deterministic tie breaking. Different sources may have different clocks or delayed observations. A nearby row does not establish causation.

## Bounds and failure behavior

The reader scans up to 5,001 history records to determine whether the newest 5,000 cover the available range. It returns at most 100 rows per page. Existing sidecar readers enforce their own storage limits. When a source fails, the other sources remain available and the response names the unavailable source. A truncated history scan marks the result incomplete.

Terminal metadata is stored in the separate `terminal-events-v1.jsonl` file. The store caps retention at 1,000 records or 4 MiB, removing whole run groups. Writes use a lock and atomic replacement. If a start has been removed by retention before its end arrives, the end is rejected. Capture never reads command text or output. Shell integration cannot establish which file changes a command caused.

The cursor binds the bounded result and source availability to a SHA-256 fingerprint. First-page requests refresh provider boundaries. Cursor pages reuse that bounded boundary view for up to 30 seconds, while other sources are reread. If the resulting data changes, the reader rejects the cursor and the UI should offer a refresh. Cancellation is checked between reads and pages. An in-flight filesystem read can finish before cancellation takes effect.

Only the host supplies the selected workspace and path visibility policy. A webview must validate requests and recheck workspace identity and exclusions before navigation. No raw task commands, output, diagnostic messages, agent prompts or source text are included in timeline rows.

## Verification

The unit suite covers exact session filtering, excluded rename endpoints, workspace scope for agent turns, deterministic paging, changed data, cancellation, source failure and the history cap. Host and webview integration should verify refresh, navigation and changing exclusions while a page is open.
