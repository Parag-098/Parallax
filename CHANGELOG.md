# Changelog

## Unreleased

- Export selected closed file-history sessions with a local preview and confirmation.
- Add previewed deletion and restoration of closed sessions, validated event-linked memory notes and linked verification records, with a private backup and guarded recovery.
- Support bounded direct TypeScript imports and configured path aliases across independently configured projects.
- Add explicitly configured Windows-to-WSL causal isolation using delegated systemd user scopes.
- Bound installed-host test cleanup retries and preserve simultaneous host and cleanup failures.
- Bound metadata catalog traversal and defer event reads until a query needs them.
- Label structural historical changes and use bounded Python import hints for causal experiments.
- Verify historical structure navigation and preservation of unrelated edits during isolated recovery.

- Add separately opted-in Codex post-tool category observations to the unified activity timeline.

- Show opt-in debug lifecycle boundaries in the unified session activity timeline.

- Add opt-in debug session lifecycle observations with local metadata-only storage.
- Preserve explicitly selected task-linked notes in portable history archives.
- Link development notes to validated causal reports and historical file bookmarks.

- Improve bounded causal search with dependency hints and failure signatures.
- Add evidence-labeled mutation attribution, generic agent reports and conservative semantic signature continuity.
- Strengthen durable sidecar publication and bounded Claude retention.
- Add opt-in Copilot CLI, Cline and Cursor boundary adapters with unverified provider delivery.
- Coordinate Black Box sidecar maintenance and exclude local hook authorization from copied stores.
- Scope release CI to Windows and Linux; WSL remains covered by local validation.


This changelog records verified repository changes. Planned product capabilities are not release notes.

### Integrated workspace workflows · 2026-12-16

- Add evidence-linked project knowledge and explicit manual agent task checkpoints.
- Add digest-confirmed selected-file reproduction workspace materialization and editable issue drafts with bounded log redaction.
- Extend consented local AI explanations to aggregate project knowledge and historical architecture observations.
- Review repeated failures of configured verification profiles using exact linked evidence, and expose the linked runs.
- Improve narrow sidebar scrolling and keyboard handling. Native visual acceptance remains open.


- Run interactive historical file inspection, comparison, and single-file recovery in one cancellable local worker at a time. Ignore superseded responses and errors, and rebuild missing or corrupt indexes in memory without writing history. Snapshot format and limits remain unchanged; the worker shares process memory.

- Add partial **Parallax: Search Historical Symbol** for exact declared names in the viewed/active session. It searches verified event-linked TypeScript/JavaScript versions with current exclusions, likely-credential skipping, and bounded worker/runtime limits; results open exact read-only history locations. Unsupported syntax, unsupported extensions, and reached caps report incomplete coverage. It does not claim semantic identity or persist symbol data. Source-host checks on VS Code 1.85 and 1.150, rc69 installed-VSIX worker/navigation validation, and archive/notice inspection pass. Independent review approved with non-blocking follow-ups; separate legal review remains open. The local candidate is unpublished.
- Reduce duplicate allocation during indexed single-file reconstruction by applying later events to the already validated ephemeral snapshot file record. Prototype-named paths and rename behavior are covered; snapshot bytes and schema-v1 hash semantics are unchanged. The full manifest is still synchronously parsed, so peak memory/host latency and streaming validation remain open. rc70 passes build, full unit suite, source Extension Host, and isolated packaged-host checks and remains local/unpublished.
- Record TEMP-001 parser research and a reproducible local syntax-parse benchmark. The first syntax-only model is limited to TypeScript/JavaScript declarations; persistent indexing, semantic resolution, other grammars, and development memory are not implemented.
- Add a partial **Parallax: Review Session Risk Signals** command. It scans at most 2,000 recent events and applies deterministic path/event rules for deletions, change volume, tests, dependency/security/migration paths. A separately configurable rule checks up to 500 SHA-verified, non-excluded text blobs (2 MiB each / 32 MiB total) for credential-like patterns; it shows only event/path evidence and never values. Migration matches remain path-only and do not claim destructiveness. Findings are read-only, temporary, and do not trigger actions; broader policy coverage and manual UI review remain open.
- Add a partial, default-off Codex turn-boundary pilot with an explicit setup consent dialog and user-reviewed hook snippet. It records only local observation time and hashed session/turn correlation keys in a separately bounded workspace-wide sidecar; prompts, tool data, transcripts, and raw paths are omitted. Stale writer recovery is serialized; abandoned reclaim claims fail closed and the manual recovery path is documented to prevent overlapping writes. Fixture, sidecar, webview-contract, Windows Extension Host, and isolated packaged-host tests pass; independent review approved the data-integrity fix. Real Codex discovery/trust/event/timeout/permission behavior and visual setup review remain unverified; this is not a supported provider integration.
- Add a separately opt-in, machine-scoped VS Code diagnostic count sidecar and session-scoped timeline panel. Capture reads only current diagnostics on changed eligible local URIs and stores severity counts, generated/workspace/session IDs, timestamp, sampled URI count, and truncation state. Candidate scans share a 200-URI budget per 500 ms window; observations cap at 50 eligible URIs, 200 diagnostics per URI, and 5,000 objects, with a 1,000-record / 4 MiB sidecar. No URI/path, message, source, code, range, related information, or contents are stored. Corrupt diagnostic history leaves file and task history usable. Unit, webview, and Extension Host tests cover caps, coalescing, exclusion, privacy, exact-session filtering, and failure isolation; independent review approved after bounded-work and coordinator-test follow-ups.
- Add a session-scoped Development Black Box timeline overlay. It shows up to 100 exact-session-linked task summaries, filters by allowlisted task category and outcome, and links to up to three loaded file/Git events inside a completed task's observed time window. The panel states that time overlap does not establish causation; no schema-v1 event or task-sidecar fields were added. Task timestamps outside JavaScript's valid `Date` range fail closed. Unit/webview and two-process restart-reader tests pass; independent review approved after the timestamp-boundary and restart-probe follow-ups. rc60 passed source and packaged Extension Host suites on Windows / VS Code 1.150.0. Actual webview rendering after restart, detailed diagnostic content, arbitrary terminal/test capture, and error histories remain unsupported or unverified.
- Add prerequisite Causal Rewind infrastructure: versioned local links from complete verification endpoints to observed history sequences, plus bounded hash-checked materialization of a complete single-root state into a disposable temp directory. This does not run verification in the materialized directory, provide an OS sandbox, match failure signatures, or minimize changes; the feature remains Research / Planned.
- Add bounded single-file selective text-hunk recovery from the timeline. Users choose hunks, preview the proposed diff, and confirm; exact source/workspace/exclusion revalidation and a pre-write save event protect current work. Current and historical endpoints are read with a 2 MiB bound, symlinked/out-of-root workspace files are refused, and patch calculation is capped at 256 hunks and two seconds. The preview formats the already bounded patch, adjusts destination lines when earlier hunks are omitted, and watcher deduplication advances only after the result event is recorded. Unit and Windows Extension Host tests cover preserved unrelated edits, decline, malformed patches, preview-time races, exclusion changes during confirmation, external symlinks, oversized endpoints, and event-append retry. Local candidate rc54 passed archive inspection and packaged-host validation after the final restore-path and live-exclusion checks. Symbol-aware, multi-file, three-way, and automatic-verification recovery remain incomplete.
- Close the confirmed `.npmrc` credential gap: recognize registry `:_authToken=` assignments, exclude `.npmrc` by default, and add baseline, watcher, and saved-document regressions. Unit (142 passing, 1 Windows-only pending), source Extension Host, and rc46 packaged-host runs passed; targeted independent review approved.
- Validate both the empty-manifest and 925,000-entry manifest snapshot reads at the exact 256 MiB limit; document local latency/memory samples and their cold-storage/key-distribution limits. Extend source and rc45 packaged-host coverage to compare the Last Known Working State without launching a second process or changing verification history.
- Verify reordered same-path watcher batches, duplicate deletes beyond the one-second queue window, delete-state reset across workspace and recording-session boundaries, and root-close listener disposal in the Windows Extension Host. Skip queued file reads when a workspace transition has already removed that URI, preventing an out-of-scope read or history write into the remaining roots' store.
- Verify raw schema-v1 session, checkpoint, event, snapshot, and content compatibility when opening a store with no schema marker, catalog, or sparse event index; the upgrade adds rebuildable metadata without rewriting history.
- Add a bounded checksummed restore journal and explicit restart recovery: preview completion/rollback diffs, verify journaled endpoint hashes and deterministic staging artifacts, guard single-file and workspace restores against root changes, and clear the journal only after resulting history events are durable when recording is enabled.
- Preserve create semantics when a new file's initial watcher notifications coalesce to a `modify` event before its first content capture; reconstruct the final bytes captured within a non-zero debounce window.
- Include the affected relative file, session, sequence, and content hash in missing/corrupt historical reconstruction errors.
- Drain timer-fired and pending file captures before explicit stop and extension shutdown append `session-end`; reject activity after an explicit stop.
- Propagate content-store/event-append failures to lifecycle draining, reconcile append outcomes by event identity, avoid sequence gaps, and update duplicate-suppression state only after a durable event.
- Test recovery when post-append index maintenance fails and when a malformed partial JSONL tail is reconciled.
- Serialize concurrent event appends per session; verify durable, absent, and ambiguous append outcomes and reserve a terminal sequence for `session-end`.
- Preserve explicit VS Code document saves as `save` events, suppress the corresponding watcher duplicate, and verify prior sessions/content after a second Extension Host process restarts on the same storage.
- Exercise create/modify/rename/delete reconstruction, confirmed duplicate notifications, non-zero debounce coalescing, and contextual missing/corrupt blob errors in automated coverage.
- Package rc24 as a local-only prior VSIX (53 archive entries, 955,357 bytes; SHA-256 `A760620ABF32F54B382B957EAA5D15D0157170C6068B3A203B01AEF546BFF3A2`), verify archive exclusions and runtime hashes, install into an isolated extension directory, and pass the Windows 1.150.0 packaged-host probe.
- Package rc25 as a local-only VSIX (53 archive entries, 955,378 bytes; SHA-256 `DF38A1F6B28BAEF8A2900CDDBDADCD8CC80FBB46A9FC29F00813709C0DE27F20`), verify archive exclusions and runtime hashes, install into an isolated extension directory, and pass the Windows 1.150.0 packaged-host probe with post-exit pending-capture verification. The candidate remains unpublished.
- Package rc27 as a local-only VSIX (54 archive entries, 957,068 bytes; SHA-256 `8C6365C1B87C5A99C2D35756325341B2F55F9C8B17BDB54F1B0E5A9292728F84`), inspect exclusions and six archive/source hashes, install in an isolated extension directory, and pass the Windows 1.150.0 packaged-host probe with post-exit capture verification. The candidate remains unpublished.
- Add a checksummed, rebuildable session/checkpoint catalog with ordered pages, direct-ID lookup, bounded 32-record legacy backfill calls, and explicit migration/overflow incompleteness. Keep source metadata JSON authoritative; expose only the newest 1,000 catalog references per record type in this increment.
- Bound timeline and search consumers through catalog pages; keep exact historical navigation addressable by ID. Record remaining flat-directory discovery, checkpoint-retention, and beyond-head paging limits.
- Rerun warm-cache search fixtures after catalog fixes: History Search p95 140.29 ms with 1,502,504 bytes retained-heap p95; Historical Content Search p95 240.54 ms with 139,200 bytes retained-heap p95 on Windows x64 / Node v24.16.0.
- Package rc23 as a local-only VSIX (53 files, 955,184 bytes; SHA-256 `50FC4CB3188FF1536F84B24C052E55E24705971059E775215736C7530627AAD6`), verify archive exclusions and runtime hashes, install into an isolated extension directory, and pass the Windows 1.150.0 packaged-host probe.
- Add partial **Parallax: Search Historical Content** for bounded on-demand searches of verified event-linked text versions, with current exclusions and read-only historical navigation.
- Report incomplete historical-content queries when session, event, blob, byte, or result bounds are reached or a referenced blob cannot be verified; do not persist query terms, snippets, or an index.
- Preserve leading UTF-8 BOMs during hash verification; make root-prefix normalization aware of actual multi-root workspaces; recheck single-root prefix-shaped exclusions both before blob reads and after picker selection. Independent review approved the corrections with non-blocking test-harness follow-ups.
- Verify exact historical-content navigation and exclusion behavior in the source Extension Host; initial pre-catalog measurement was 159.01 ms p95 and 138,176 bytes retained-heap p95 on the 25,000-event fixture.
- Package rc22 (53 files, 950,580 bytes), inspect archive contents and runtime hashes, install in an isolated directory, and pass the packaged-host lifecycle/history-provider probe on VS Code 1.150.0.
- Add partial local **Parallax: Search History** for recorded paths, event types, checkpoints, and session metadata; queries respect current exclusions, reuse sparse-index recovery, and expose bounded/incomplete results without reading source content.
- Reveal History Search matches 200 at a time from an in-memory capped result set, support cancellation between storage reads, and add a reproducible 25,000-slot JSONL latency/heap benchmark.
- Verify query parsing, bounds, exclusion behavior, content non-search, checkpoint/session targets, sparse-index rebuild, webview focus, and Extension Host command registration.
- Keep equal-start-time session ordering deterministic when multiple sessions are created within the same clock tick.
- Add partial, machine-scoped opt-in VS Code task lifecycle capture in a bounded local sidecar with coarse task categories and exit outcomes; command text, output, paths, and task labels are omitted.
- Add a partial, opt-in Verification Recorder for manually confirmed direct executables, with bounded local sidecar records, cancellation/timeouts, and eligible-text endpoint fingerprints.
- Add a profile-aware Last Known Working State locator that compares a saved complete passing endpoint fingerprint with the current bounded eligible-file manifest without changing stored history or restoring files.
- Add tests for profile validation, direct process execution, output omission, pass/fail/cancel/timeout handling, tracked descendant cleanup, Windows helper fallback, profile-specific last-working-state comparison, restart persistence, interrupted runs, partial JSONL recovery, and run-group retention.
- Retry transient Windows file locks while cleaning VS Code integration-test profiles; wait for the actual process to exit before removing disposable test data.
- Build the VS Code settings search from the extension's runtime manifest so a publisher or package rename does not open another extension's settings.
- Began an evidence-based master specification, task inventory, repository audit, test matrix, release checklist, and progress checkpoint for the authorized product expansion.
- Baseline validation on 2026-12-13: `npm run build` passed; `npm test` passed 29 tests.

## File-history archive and storage safety

- Add previewed, confirmed offline file-history export and isolated staging through VS Code and the local CLI.
- Add an opt-in content quota with serialized recorder ownership and fail-closed interrupted imports.
- Add bounded lexical migration SQL advisories and repeated verification failure evidence.
