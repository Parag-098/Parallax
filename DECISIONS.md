# Engineering Decisions

## D-001 — Preserve current history contracts

- Status: Accepted
- Date: 2026-12-13
- Decision: Keep schema-v1 event identity/order, SHA-256 over UTF-8 bytes, content references, and existing history readable. Use a separate versioned sidecar for a new domain if it can avoid changing event readers; otherwise document and test migration first.
- Rationale: History is user data and core reconstruction already depends on these contracts.
- Consequence: New verification or experiment data must be explicitly versioned and linked to session/state without changing the meaning of old events.

## D-002 — Local-first and privacy defaults

- Status: Accepted
- Date: 2026-12-13
- Decision: New observation sources are opt-in or user-initiated; record minimal metadata only. Never capture raw output, agent prompts, credentials, environment values, or secrets by default. No network or external AI requirement in core workflows.
- Consequence: Some tool activity will remain unobserved; the UI and docs must disclose coverage.

## D-003 — Bound expensive work and execution

- Status: Accepted
- Date: 2026-12-13
- Decision: Keep explicit file, byte, event, duration, concurrency, and experiment limits. Any verification command is user-selected and confirmed; any future Causal Rewind run must be isolated from the active workspace.
- Consequence: Large or unsupported projects can produce partial/inconclusive results rather than unbounded work.

## D-004 — Derive extension UI identity from the active manifest

- Status: Accepted and implemented (`BUG-001`)
- Date: 2026-12-13
- Decision: Construct the settings search query from runtime `ExtensionContext.extension.packageJSON.publisher` and `.name`, with a pure helper and test. Do not hard-code the original publisher or package name.
- Compatibility: Preserves any intentional extension package-name change and follows later renames automatically.

## D-005 — Delay database and parser dependencies until measured need

- Status: Accepted
- Date: 2026-12-13
- Decision: Retain JSONL plus rebuildable indexes for the current small implementation. Benchmark actual search/index requirements before adopting SQLite or a parser framework.
- Consequence: This avoids native packaging and migration costs until evidence justifies them.

## D-006 — Run verification profiles as explicit local processes

- Status: Accepted and partially implemented.
- Date: 2026-12-13
- Decision: Start only user-configured direct executables with an argument array and `shell:false`. Keep profiles machine-scoped and disabled by default; require a trusted workspace and a per-run modal confirmation. Store only profile ID, process outcome/timing, and before/after fingerprints in a bounded versioned local sidecar. Do not store executable path, raw arguments, environment values, stdout, or stderr.
- Rationale: There is no public VS Code API for observing every other extension's arbitrary test run. A documented direct-executable profile is a verifiable user-selected source with a clear consent boundary.
- Consequence: The process inherits the extension host environment and OS permissions. Fingerprints cover only the current bounded eligible-text manifest, not binaries, excluded/generated files, runtime state, or test IDs. Tests are not automatically run.
- Compatibility: The sidecar does not alter schema-v1 history and can be ignored by older extension versions.

## D-007 — Contain Windows verification processes with Job Objects

- Status: Implemented and covered on Windows.
- Date: 2026-12-13
- Decision: Start the configured executable suspended, assign it to a kill-on-close Windows Job Object, and resume it only after assignment succeeds and Parallax sends an explicit start signal. Start the profile timeout after the controller-ready handshake. On root completion, timeout, cancellation, or controller termination, terminate all job members and claim cleanup only after the job reports no active processes.
- Rationale: PID tree snapshots can miss descendants when parents exit, process identifiers are reused, or notifications arrive between scans. Job membership is an operating-system process containment primitive and does not depend on ancestry snapshots.
- Consequence: Windows requires PowerShell and Job Object support. If containment setup fails or cancellation arrives before the start signal, the configured program does not execute. A bounded controller that fails to return a valid completion marker produces an error and unconfirmed execution scope. POSIX remains process-group based and detached descendants can escape.
- Security boundary: A Job Object constrains process membership and cleanup; it does not sandbox filesystem, network, environment, or user permissions.

## D-008 — Keep initial History Search metadata-only and bounded

- Status: Accepted and partially implemented.
- Date: 2026-12-13
- Decision: Search existing event paths/types/names plus checkpoint/session metadata through the current JSONL reader and regenerable sparse offset index. Do not read content-addressed blobs, add an event schema, or persist a second search index in this increment. Cap each query at 25,000 sequence slots and 5,000 retained results, display results 200 at a time, and label results that may be incomplete.
- Rationale: This delivers local path/time/type navigation without changing user history or introducing index migration/recovery risk before representative performance data exists.
- Consequence: Older history can be omitted when the scan cap is reached. The picker pages through the in-memory retained results without rescanning, and scan cancellation is checked between storage reads. A capped query remains incomplete. At this initial decision point, catalog reads were still unbounded; ADR 0003 later adds bounded catalog heads and backfill while leaving beyond-head paging and some maintenance bounds open. Date filters apply only to scanned event ranges.
- Privacy: Current path exclusions are applied before event results are exposed. Search terms and results are transient and are not persisted or sent over the network.

## D-009 — Keep the first historical content search on-demand and event-linked

- Status: Accepted and partially implemented.
- Date: 2026-12-13
- Decision: Add a separate local command that scans a bounded recent event range and reads only event-referenced content blobs after applying current exclusions. Enforce 100 matching sessions, 500 unique blobs, 2 MiB per blob, 32 MiB total, 25,000 event sequence slots, and 200 results. Verify each SHA-256 before matching. Do not persist search text, snippets, or a content index.
- Rationale: This provides useful search of old and deleted versions without a schema migration or an unmeasured index rebuild/retention policy.
- Consequence: Baseline snapshot-only content, large blobs, older ranges beyond the scan cap, sessions past the 100-session search cap, and content whose events were pruned are not searchable in the first increment. The initial implementation enumerated session metadata without a bound; ADR 0003 adds a checksummed 1,000-row head and reports migration/overflow incompleteness. Missing/corrupt/oversized blobs and reached limits mark results incomplete, with the result UI naming reached caps. The initial one-session mixed-event fixture measured 112.98 ms p95 and 135,064 bytes retained heap p95 on Windows x64 with Node v24.16.0; large catalogs and cold storage are not measured.
- Privacy: The command is user-invoked, local-only, and excludes paths before reading their blobs. Snippets live only in memory during the command.

## D-010 — Bound snapshot compatibility reads

- Status: Accepted for the current local extension host; legacy histories above the bound remain a documented compatibility limitation.
- Date: 2026-12-14
- Decision: Read only regular v1 snapshot files no larger than 256 MiB each. A reconstruction may inspect at most 128 newest eligible snapshot candidates and consume at most 256 MiB of snapshot bytes in total. Read candidates incrementally and stop at the first valid anchor; do not materialize every retained snapshot. New snapshot writes use the same 256 MiB file-size ceiling and fail before retention can prune events.
- Rationale: A snapshot is a rebuildable accelerator, but a very large JSON manifest can expand substantially while being decoded and validated inside the shared VS Code Extension Host. Unbounded compatibility reads can exhaust that process. The aggregate byte and candidate limits make the search finite while preserving common v1 snapshots, including the tested 17 MiB required-anchor case.
- Compatibility: Existing v1 snapshots through 256 MiB remain readable. A legacy snapshot above 256 MiB is skipped; if its event prefix was pruned and no other bounded valid anchor covers the requested state, reconstruction fails explicitly. No existing event or snapshot is rewritten to conceal the gap, and no migration for above-bound snapshots is provided in this increment. The master directive authorizes autonomous technical decisions and asks for compatibility wherever feasible; this is the accepted resource-safety exception, with remaining impact visible in `KNOWN_LIMITATIONS.md` and the reconstruction specification.
- Consequence: `snapshotCandidates()` streams the directory while retaining at most 128 candidate names, then reads/validates one candidate at a time within its total byte budget. The unbounded `snapshots()` collection API was removed. Event replay remains authoritative when the needed range is retained.

## D-011 — Validate paths at the restore boundary

- Status: Accepted and implemented after independent review.
- Date: 2026-12-14.
- Decision: Keep the schema-v1 slash-separated path reader permissive enough to preserve existing histories. Apply stricter canonical relative-path validation when a path is used as a restore target. Windows targets also reject drive/ADS syntax, invalid characters, reserved device names, and trailing dots/spaces. Workspace restore uses Unicode simple-case keys on Windows and NFD-normalized expanding case-fold keys on macOS; both choices are conservative for case-sensitive volumes.
- Rationale: Global event-reader tightening could make older POSIX filenames render persisted histories corrupt. Restore is the point where a path can affect the filesystem, so platform-specific rejection belongs there and can fail before writes.
- Compatibility: No event or snapshot schema, identifier, ordering, or content hash changes. Existing paths remain inspectable; restoring a path that cannot be represented safely on the current platform returns an explicit error.
- Security: Existing realpath containment, static symlink checks, conflict preflight, and rollback remain. The path-based parent-directory TOCTOU residual is not eliminated.

## D-012 — Journal multi-file restores for explicit restart recovery

- Status: Accepted and implemented after independent review.
- Date: 2026-12-14
- Decision: Persist a checksummed, atomically replaced local journal before the first workspace mutation. Bound it to 16 MiB and 10,000 entries. Store only workspace/session/transaction identity, root URIs, canonical relative and deterministic staging paths, and before/target SHA-256 references or absence markers. Capture and revalidate workspace identity across ordinary restore previews and explicit restart-recovery previews. Require a full diff preview and user confirmation for ordinary restore, and explicit recovery command plus choice to complete or roll back after restart. Before mutation, every affected file and staging artifact must match a journaled endpoint; otherwise fail closed and retain the journal. When recording is enabled, persist resulting events before clearing the journal. When recording is disabled, honor the opt-out and clear the journal only after the confirmed file operation succeeds, without appending events.
- Rationale: A host crash during a multi-file restore can leave a mixed workspace. The journal makes recovery reviewable across process restarts without recording another copy of source text or silently overwriting later user edits.
- Compatibility: No event, snapshot, or content-address schema migration. Existing schema-v1 histories remain readable. Journals are a separate versioned local artifact; unsupported, corrupt, oversized, missing-content, or conflicting journals are retained and reported.
- Privacy and security: The journal stores paths and hashes only, no source text, commands, credentials, or environment values. Restore's existing path validation and documented parent-path TOCTOU limitation still apply.

## D-013 — Confirm delayed delete notifications against the current path

- Status: Accepted and implemented; build, unit tests, source and packaged Extension Host checks passed; independent review approved.
- Date: 2026-12-14
- Decision: For local file URIs, keep the last known content hash until a queued delete is processed. Before recording a delete, inspect the current path one segment at a time with `lstat`, without following symlinks. If the path has reappeared, clear the provisional duplicate-delete marker, capture its current supported text bytes, and deduplicate by content hash. Refresh the duplicate-delete marker only when absence is confirmed. Non-file delete notifications retain their existing metadata-only event path and are never passed to the local file reader.
- Rationale: Filesystem notifications can be delayed or reordered. A delete callback delivered after a quick recreation must not make historical reconstruction report a present file as absent.
- Compatibility: No persisted event schema, content hash, or sequence ordering changes. Previously recorded history is not rewritten. A delayed notification describes the state observed during serialized processing; it does not establish the time or cause of the filesystem change.
- Failure behavior: Permission or other path-inspection errors do not become local deletes. Symlinks and unsupported paths are not followed or treated as confirmed absence. Non-file delete events preserve their prior metadata-only behavior.

## D-014 — Apply workspace and exclusions to Git transition metadata

- Status: Accepted and implemented after independent review.
- Date: 2026-12-14
- Decision: Record Git transitions only when the reported repository root resolves to a current local workspace folder and its relative repository directory is not excluded by the current `parallax.excludePatterns`. Match the directory itself as well as its trailing-slash form so subtree patterns exclude repositories rooted at the matched directory. Ignore remote and out-of-workspace repository transitions before writing event metadata.
- Rationale: Git transition events contain repository paths, commit IDs, and ref names. Applying file exclusions only to text capture leaves a metadata path that could disclose an excluded repository location.
- Compatibility: No persisted event schema, event identity, ordering, or content hash changes. Existing histories remain readable; new excluded or out-of-workspace Git transitions are omitted.
- Verification: Core tests cover directory-root glob matching, including the empty workspace-relative root with `**`. Source and rc39 packaged Extension Host probes cover baseline inventory, watcher create/modify/delete, text-document save, rename into and out of an excluded subtree, rejected excluded/out-of-workspace/root-excluded Git transitions, allowed Git metadata in single- and multi-root workspaces, and absence of excluded paths and content blobs. Independent review approved with no findings; the reviewer did not rerun tests or exercise a real Git API event (the test hook routes through the shared filter).
- Failure behavior: If a repository cannot be mapped to a current local workspace folder, no Git transition event is written. No repository files are read by this metadata filter.

## D-015 — Skip likely credential content before history storage

- Status: Accepted and implemented; independent review approved.
- Date: 2026-12-14
- Decision: Apply a bounded set of local, deterministic detectors for common private-key headers, provider token formats, JWT-like strings, and every credential-named assignment before eligible text is hashed or persisted. Enable detection by default and expose `parallax.secretDetectionEnabled` as a machine-scoped User setting that workspace configuration cannot override. When enabled, block restore flows whose current or target text matches before preview or history writes. Skip the entire matching file content rather than store a redacted version whose hash would no longer represent the original file.
- Rationale: Path exclusions do not catch credentials accidentally committed to an ordinary source file. Content must be checked at both baseline and live capture boundaries.
- Compatibility: No event or content schema change. A matching baseline file is omitted without storing its path in the omission list, and the baseline snapshot is marked incomplete with omission details flagged incomplete; full-workspace restore therefore fails closed. Live matching content adds no content event or blob. A later safe version can be recorded normally. Restore and interrupted recovery stop before preview/write when enabled detection finds a likely credential. Old history is not scanned or rewritten.
- Privacy and limits: Detection runs locally with no external service. False positives skip legitimate source examples; false negatives remain possible for novel, encoded, split, or unrecognized credentials. A user can disable detection, while workspace configuration cannot; path exclusions remain active. This feature is a conservative heuristic, not a secret scanner or guarantee. Unit and Extension Host coverage spans baseline, watcher, save, user opt-out, workspace override rejection, subsequent safe content, preview-time path changes, and restore/recovery paths. Independent review approved; see `docs/review/independent-review-priv-001-secret-detection-2026-12.md`.

## D-016 — Link verification endpoints to history without changing schema v1

- Status: Accepted as prerequisite infrastructure; Causal Rewind remains Research / Planned.
- Date: 2026-12-15.
- Decision: Preserve the existing `verification-v1.jsonl` schema. When recording is active and a complete endpoint scan follows a successful event-pipeline drain, write a separate bounded `verification-history-links-v1.jsonl` record with run ID, before/after phase, workspace ID, session ID, exact sequence, logical workspace root count, manifest fingerprint, and link time. Write before links only after the start record is durable; write after links only after completion is durable and when the endpoint remains in the same session. Materialization requires the persisted verification run and matching endpoint link, reconstructs the linked sequence, and compares its manifest fingerprint with the verification record.
- Materialization: Permit only complete single-root endpoints with canonical non-aliased paths, no currently excluded paths, verified bounded content blobs, no likely credentials while detection is enabled, at most 5,000 files, 10 MiB per file, 64 MiB total content, and an 8 MiB aggregate snapshot-read bound. Enforce file-count and snapshot bounds before a candidate manifest becomes a reconstruction map. Validate everything before writing to a unique temporary directory; return explicit cleanup. Never copy environment data, install dependencies, or mutate the active workspace.
- Compatibility and retention: The new local JSONL sidecar is additive, versioned, bounded, atomic, and protected by the same cross-window lock. Older version-1 endpoint links without root-count metadata remain readable but cannot be used for materialization; new links require the count. Existing verification v1 rows and event/content/snapshot formats remain unchanged; older extensions ignore the sidecar. A missing or mismatched link makes the endpoint unavailable for causal work.
- Rationale: Optional fields in the existing verification rows would require compatibility behavior for older readers and writers. A separate sidecar keeps the known run format stable while providing exact event provenance for later reconstruction checks.
- Security and limitation: A temporary directory is filesystem separation, not an OS sandbox. Any future process still runs with user permissions and inherited environment unless a separately approved platform isolation design is implemented. Current process output is discarded, so its exit code cannot establish same-failure reproduction. No experiment or minimization is authorized by this decision.

## D-017 — Preserve leading UTF-8 BOM bytes in workspace history

- Status: Accepted and implemented; compatibility limitation documented.
- Date: 2026-12-15.
- Decision: Decode supported workspace text with fatal UTF-8 validation while preserving a leading BOM as content. Hashing, inventory capture, live capture, restore conflict checks, and historical materialization use that same text representation, so BOM and line-ending bytes round-trip through UTF-8 storage.
- Compatibility: Persisted event, content, and snapshot schemas do not change. Older history remains readable. Older builds stripped the BOM while decoding workspace files, so historical blobs captured from BOM-prefixed files may already omit those three bytes; this change cannot infer or restore them. Newly captured versions include the BOM in the existing SHA-256 content contract.
- Validation: Unit coverage verifies inventory hashes/captured text and Causal Rewind materialization against the exact original UTF-8 bytes. Existing histories are not rewritten.

## D-018 — Store only bounded, pathless diagnostic severity observations

- Status: Accepted and implemented (BLACKBOX-003); independent review approved after bounded-candidate follow-up.
- Date: 2026-12-15.
- Decision: Add a separate machine-scoped opt-in diagnostic observer using VS Code's public `languages.onDidChangeDiagnostics` event and `languages.getDiagnostics(uri)`. Coalesce updates and count only error, warning, information, and hint severities on changed local workspace URIs that are not excluded. Require workspace trust and an active matching history session. Store bounded counts, the sampled URI count, timestamp, exact session ID, workspace hash, and a truncation flag in `black-box/diagnostic-observations-v1.jsonl`.
- Privacy: Never persist URIs, paths, diagnostic messages, sources, codes, ranges, related information, task identifiers, or file contents. Co-occurrence and empty counts are observations; they do not prove a cause or that workspace diagnostics were resolved. The setting is machine-scoped and disabled by default because timestamps and counts still reveal development activity.
- Compatibility: Do not change schema-v1 events, task activity, verification records, or other sidecar formats. Cap the new sidecar at 1,000 observations / 4 MiB. Older extension versions ignore it; no migration is required. Corruption in this sidecar leaves task and file history available.
- Bounds: Coalesce notifications for 500 ms; inspect at most 200 changed URI candidates across that window; process at most 50 eligible URIs, 200 diagnostics per URI, and 5,000 diagnostic objects per observation. Mark nonempty capped samples explicitly; a window with no eligible sampled URIs produces no record.
- API reference: [VS Code Extension API](https://code.visualstudio.com/api/references/vscode-api) documents `DiagnosticChangeEvent`, `languages.onDidChangeDiagnostics`, and diagnostic severity/message/source fields.

## D-019 — Use an explicitly installed Codex hook for turn boundaries

- Status: Accepted; bounded fixture-backed implementation is present, while provider-runtime support remains unverified.
- Date: 2026-12-15.
- Decision: Start agent observations with Codex's documented `UserPromptSubmit`, `Stop`, and `Interrupt` command hooks. Treat them as provider-reported turn boundaries and store local observation time plus hashed session/turn correlation keys. Keep prompts, responses, tool payloads, transcripts, paths, environment, model/account identifiers, and process IDs out of persistent history.
- Consent and trust: A machine-scoped default-off control and reviewable hook snippet are implemented. The user adds it to Codex settings and trusts the exact definition through Codex's hook review UI. Parallax does not modify provider configuration or project hook files.
- Storage and presentation: Use a separate bounded versioned sidecar. Display observations at workspace scope with a clear statement that they are not attached to the selected Parallax history session and do not establish which file changes Codex caused.
- Failure behavior: Invalid, oversized, disabled, stale, untrusted, or wrong-workspace input is ignored by the implemented helper. Hook output is neutral and must not approve, deny, rewrite, or add context to agent operations. Provider-specific synchronous latency and timeout behavior still needs runtime measurement.
- Compatibility: No schema-v1 or existing sidecar migration. Copilot-in-VS-Code hooks remain deferred while preview; other providers require their own fixtures and runtime verification.
- Design and research: ADR 0008 and `docs/research/agent-hook-compatibility-2026-12.md`.


## D-016 — Portable Python syntax and advisory dependency graphs

The Python parser uses the pinned pure JavaScript @lezer/python grammar. No Python executable is required for syntax analysis. Historical graph caches contain bounded path and edge metadata, use current exclusion policy and verified references in their keys, and can be rebuilt. They never authorize changes. A transient source read failure prevents caching.

## D-017 — Evidence-aware development memory

Categorized notes use schema v2 while schema v1 remains readable. Original event lineage is checked before note text is displayed or searched. Export and pruning require explicit user action. The read-only inspection interface never mutates memory.
