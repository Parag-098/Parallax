# Parallax Architecture

Historical semantic analysis uses TypeScript configuration matching against a virtual inventory of recorded files. Separately configured subtrees are analyzed independently using bounded `files`, `include` and `exclude` selectors. Direct imports and explicit re-exports in a consumer project can reference a standalone recorded target in another project. Named default function and class imports can supply bounded continuity evidence. No live filesystem or package resolution is added. See [semantic symbol lineage](docs/features/semantic-symbol-lineage.md).

## Recent local workflows

Historical impact analysis can compare bounded TypeScript checker bindings across recorded endpoints. Results retain source and consumer provenance and remain continuity or rename candidates. Unsupported resolution and ambiguous declarations are excluded. See [change impact](docs/features/change-impact.md).

Verification can optionally collect hashed Jest IDs, extension-host fingerprints and counts of delivered workspace notifications. Observed changes make matching endpoints inconclusive. The notification stream cannot prove that no changes occurred. These records use an additive local sidecar and are included in an archive only by explicit selection. See [verification](docs/features/verification-recorder.md) and [sidecar archives](docs/features/history-sidecar-archives.md).

Closed file-history-only stores support preview-confirmed quarantine and separately confirmed purge of unreferenced blobs under the shared writer lease. Recovery uses a durable journal. Independent writers and concurrent path changes remain limitations. See [storage maintenance](docs/features/content-storage-audit.md).

## Implementation status (2026-12-15)

The implementation includes multi-session browsing, indexed snapshot-assisted reconstruction with retention anchors, historical comparisons, bounded baseline inventory and guarded workspace restore, public Git API event capture, multi-root storage identity, writer leases, schema marker migration, paginated timeline queries, a partial configured Verification Recorder, opt-in VS Code task lifecycle metadata, opt-in privacy-bounded diagnostic count observations, and a fixture-backed, default-off Codex turn-boundary pilot. A saved `.code-workspace` Extension Development Host integration test exercises folder addition, removal, root switching, final-root removal, watcher behavior, identity-specific storage, the read-only historical document provider, verification registration, task lifecycle persistence, diagnostic count capture, and Codex hook setup/control lifecycle. A changed set of workspace roots has a distinct workspace identity and therefore a distinct history store. Local Linux and Windows NTFS restores use anchored traversal and journal-derived staging; residual filesystem limitations are documented in ADR 0009.

The extension also provides partial metadata-only History Search. It reads bounded sequence ranges through the existing sparse JSONL index, searches event paths/types/names and paged session/checkpoint metadata, observes current path exclusions, and returns session/sequence targets without reading content blobs. Search reads at most 1,000 rows of each catalog, scans 25,000 sequence slots, and retains 5,000 in-memory result records; the QuickPick reveals 200 at a time without rescanning. A checksummed sidecar retains the newest 1,000 catalog references. Legacy backfill advances in batches of up to 512 records and reports incomplete coverage until complete. A reproducible one-session fixture measurement is recorded in `RELEASE_ACCEPTANCE.md`. Manual interactive verification remains open.

The separate **Parallax: Search Historical Content** command is a partial on-demand query over event-linked content hashes. It applies current exclusions before blob access, then performs a bounded strict UTF-8 read and SHA-256 verification before matching. Search work is capped at 100 matching sessions from the newest 1,000 indexed sessions, 25,000 event sequence slots, 500 unique blobs, 2 MiB per blob, 32 MiB total, and 200 results. Matched snippets and terms remain in command memory only; selection opens the existing read-only `parallax-history` provider at the exact event sequence, with the current exclusion checked again. The rebuildable catalog sidecar stores timestamps and IDs only; catalog migration/overflow is surfaced as incomplete. Baseline-only snapshot contents and pruned events are outside scope. Manual keyboard/theme interaction remains unverified.

The separate **Parallax: Search Historical Symbol** command is a partial syntax-only lookup in the viewed or active session. It examines at most 2,000 recent event records, 500 unique SHA-256-verified content blobs, 32 MiB total, and 512 KiB per source file, returning up to 200 exact declaration hits. A serial Node worker runs the pinned TypeScript 5.9.3 parser with a 96 MiB old-generation heap limit and a hard 3-second per-file timeout after a separately bounded 15-second worker startup. Search processing has a cooperative 30-second work budget checked between bounded local-store reads and parser operations. An in-flight storage read or worker startup can extend elapsed time beyond that budget. The worker returns only exact-name matches; the command keeps source and results in memory and never writes an index or changes event/content schemas. Current exclusions and the likely-credential detector apply before parsing, and exclusions are checked again before navigation. Results link the syntactic declaration to its session, sequence, path, content hash, and source location; they do not prove semantic identity across versions. Unsupported languages/forms, parse diagnostics, corrupt or unavailable content, likely credentials, and reached limits produce incomplete coverage. The 512 KiB worker benchmark passed on the minimum supported Windows VS Code 1.85.0 / Node 18.15.0 host; broader platform performance and manual visual interaction remain unverified.

The historical-content search benchmark fixture contains one session with 25,000 create/modify/save records sharing one verified blob. Current measurements on Windows x64 / Node v24.16.0 are recorded in `RELEASE_ACCEPTANCE.md`. The fixture enforces 500 ms and 8 MiB; it does not measure cold storage, large catalogs, or migration discovery time.

> This document describes the intended logical architecture based on the current product description. Confirm concrete class names, file paths, serializers, and storage layout against the source code before changing them. Where the implementation detail is not established by the repository documentation, it is explicitly described as a logical responsibility rather than a claim about a particular module.

## 1. Goals and non-goals

### Goals

- Capture meaningful supported development activity inside VS Code.
- Represent recorded activity as typed, identifiable, timestamped events.
- Fingerprint text-file contents with SHA-256.
- Persist history locally and survive VS Code restarts.
- Reconstruct historical file states and compare versions.
- Provide timeline, checkpoint, and replay experiences.
- Complement Git with finer-grained local history.
- Keep core functionality offline-capable and independent of hosted services.

### Non-goals for the current implementation

- Replacing Git or acting as a remote source-control host.
- Recording arbitrary binary files.
- Uploading history to a server or synchronizing devices.
- Requiring an AI model, API key, or account.
- Capturing terminal output, arbitrary test runs, debugger sessions, or AI-agent prompts. Opt-in VS Code task and diagnostic sidecars record coarse metadata outside schema-v1 events. The fixture-backed Codex pilot records only provider-reported turn boundaries in a separate sidecar; it does not observe prompts or establish file-change causation. The task timeline overlays exact session-linked summaries and temporal observations without rewriting history.
- Automatically executing historical commands or modifying a developer's workspace during replay.

## 2. System context

Parallax runs as a VS Code extension. Its principal runtime boundary is between the extension host and the webview UI.

```mermaid
flowchart TB
    subgraph VSCode[Visual Studio Code]
        FS[Workspace file system]
        DOC[Text document and editor events]
        GIT[Built-in Git extension]
        HOST[Parallax extension host]
        WEB[Parallax webview]
    end

    FS --> HOST
    DOC --> HOST
    GIT --> HOST
    HOST <--> WEB
    HOST --> CAP[Capture and event normalization]
    CAP --> STORE[Local history storage]
    STORE --> CONTENT[Content-addressed content records]
    STORE --> EVENTS[Event and session records]
    STORE --> SNAP[Snapshots and checkpoints]
    EVENTS --> RECON[Historical reconstruction]
    CONTENT --> RECON
    SNAP --> RECON
    RECON --> DIFF[Diff and replay services]
    DIFF --> HOST
```

### Main responsibilities

| Responsibility | Description |
|---|---|
| VS Code integration | Detect workspaces; subscribe to supported file, document, and Git activity; register commands, views, and configuration. |
| Capture and normalization | Convert external notifications into Parallax's typed event model; apply exclusions and debounce/coalescing rules. |
| Event/session history | Assign stable identities and timestamps, associate events with a workspace/session, and persist the history. |
| Content storage | Store text content by SHA-256 fingerprint and resolve content references during reconstruction. |
| Diff service | Generate and apply supported unified patches and calculate change statistics. |
| Snapshot/checkpoint service | Create periodic or user-requested recovery points. |
| Reconstruction/replay | Resolve historical file state and move through the event sequence. |
| Webview | Present timeline, file history, diffs, checkpoints, and replay controls. It should not own persistence or reconstruction logic. |

## 3. Workspace and session lifecycle

1. VS Code activates the extension for a supported workspace.
2. Parallax resolves a workspace identity using the implementation's established workspace rules. Do not assume a folder name alone is unique.
3. The recorder checks configuration and recording state.
4. A development session is created. Before queued file notifications are processed, Parallax captures a bounded baseline inventory of eligible UTF-8 text files, skips likely credentials when the default-on detector is enabled, and writes a fingerprinted snapshot. A baseline with detector omissions is marked incomplete and cannot authorize full-workspace restoration.
5. Supported sources emit activity notifications.
6. Notifications pass through exclusion, normalization, and debounce/coalescing logic.
7. Accepted events are assigned stable identifiers and timestamps, then persisted.
8. Content references and diffs are stored as required by the event type.
9. Snapshot scheduling may create a reconstruction checkpoint.
10. When stop or shutdown begins, the recorder rejects new watcher activity, cancels debounce timers for accepted pending paths, queues those captures, and waits for timer-fired and queued capture work before appending `session-end` and releasing the writer lease. Workspace-root changes use the same stop path before replacing watchers and storage. Because VS Code reports a folder change after the new root set is active, a queued text capture whose file no longer belongs to an active local root is skipped before disk access; it is not redirected to the retained root set's store. Event appends are serialized within a session. A file that disappeared before it could be read, or a directory, symlink, or unsupported file type, is skipped; content-store and event-append failures reach the drain. If an append reports failure, the recorder checks the event stream for that exact event ID and sequence. It reuses the sequence only after confirming the event is absent; if durability cannot be determined, later event writes in that session are blocked. Duplicate-suppression state updates only after the event is durable. Explicit text-document saves create a `save` content event, and a matching watcher notification is deduplicated. Unit tests exercise concurrent sequencing, durable append plus index-maintenance failure, contiguous sequence handling, malformed-tail repair, and reordered watcher batches. The source Extension Host checks save capture, explicit stop, post-exit shutdown persistence, removed-root capture isolation, root-close subscription disposal, and prior-session/content visibility after a second host process opens the same storage.

Session boundaries must be explicit and tested. VS Code restarts, workspace reopening, multi-root workspaces, and overlapping windows can expose lifecycle edge cases.

## 4. Logical event model

The following is a conceptual envelope to communicate the information an event system generally needs. It is **not a declaration of the current TypeScript interface**. Inspect the implementation before changing or copying its schema.

```typescript
interface LogicalParallaxEvent {
  eventId: string;          // stable identity
  schemaVersion: number;    // persisted-event compatibility
  workspaceId: string;
  sessionId: string;
  sequence: number;         // deterministic ordering within its defined scope
  occurredAt: number;       // event time, normally Unix milliseconds
  recordedAt: number;       // persistence/observation time if available
  type: string;             // typed event discriminator
  payload: unknown;         // type-specific, validated data
}
```

### Event design requirements

- **Identity:** event IDs must remain stable once persisted.
- **Ordering:** timestamps alone may not uniquely order events. Use the existing sequence or tie-breaking contract; do not introduce ambiguous ordering.
- **Time semantics:** distinguish when activity occurred from when it was observed or persisted if delayed notifications matter.
- **Schema evolution:** persisted event schemas need a versioning and compatibility strategy.
- **Payload minimization:** store content references and essential metadata rather than duplicating large source contents in every event.
- **Truthfulness:** an event should describe what Parallax observed. Inferred intent or causal explanations must be represented separately and labeled as inference.

### Current documented event families

- File creation
- File modification
- File deletion
- File rename
- File save
- Basic Git activity, including supported commit and checkout events
- Session and checkpoint records as supported by the current implementation

Terminal, test, debugger, and AI-agent prompt/tool event families are future work unless verified in source. Diagnostic severity counts are captured in the separate sidecar described in §12.2. A Codex boundary-only pilot is described in §12.3. Neither sidecar changes schema-v1 events.

## 5. Capture pipeline

The capture pipeline should be treated as a boundary between noisy VS Code/workspace notifications and durable history.

```mermaid
flowchart LR
    SRC[VS Code and Git notifications] --> FILTER[Workspace and exclusion filter]
    FILTER --> NORM[Normalize event]
    NORM --> DEBOUNCE[Debounce / coalesce]
    DEBOUNCE --> CONTENT[Read and hash content when applicable]
    CONTENT --> EVENT[Build typed event and diff]
    EVENT --> PERSIST[Persist event and content references]
    PERSIST --> INDEX[Update reconstruction/index state]
```

Important concerns:

- File watchers can emit duplicate or reordered notifications.
- A save, document change, rename, and file-system event may refer to overlapping activity.
- A file can disappear between notification and read.
- A workspace can close while asynchronous work is pending.
- Excluded files must not leak through an alternate capture path.
- Large files should not block the extension host or cause unbounded memory use.

Configured path exclusions apply to baseline inventory, watcher queueing, text-document saves, rename normalization, and historical content access. The default exclusion patterns include `.npmrc`. Before hashing or storing supported text content, the default-on credential heuristic checks common private-key, token, JWT-like, named-assignment, and npm registry `:_authToken=` forms; matching content is skipped, and a matching baseline makes its inventory incomplete without persisting the omitted path. The machine-scoped `parallax.secretDetectionEnabled` user setting cannot be overridden by workspace configuration. When enabled, the heuristic also blocks single-file restore, workspace restore, and interrupted-restore recovery if current or target text matches; validation occurs before preview and before any restore history writes. It remains heuristic and does not guarantee that all secrets are detected. Git transitions additionally require the repository root to resolve inside a current local workspace folder and pass the current exclusion patterns as a directory path. The directory check also tests a trailing slash so a pattern such as `**/secrets/**` excludes a repository rooted at `secrets/` itself. Git metadata for excluded, remote, or out-of-workspace repositories is ignored before an event is written; allowed in-workspace Git metadata remains supported.

The current configured debounce setting is documented as `parallax.debounceMs`. Preserve its observable semantics unless a specification defines a change. A fired debounce callback remains tracked until its serialized capture finishes, so stop and shutdown can drain it even after it has left the pending-timer map.

A pending local-file delete is confirmed against the current workspace path when its serialized callback runs. The check uses `lstat` one path segment at a time and does not follow symlinks. If a delayed delete notification arrives after the file has reappeared, Parallax captures its current state and does not append a false delete. A confirmed absent-path marker suppresses later duplicate delete notifications, including those beyond the one-second queue window; observing the file present again clears that marker. Recent and confirmed delete markers and remembered content hashes are reset when a workspace identity changes or a new recording session builds its baseline. Confirmed-delete markers are held in memory up to the configured per-session event limit, clamped to 256–100,000 paths. Non-file delete notifications retain their metadata-only event path; they are not passed to the local file reader. This records the state observed at processing time for local files; it does not claim when or why the filesystem changed.

## 6. Content-addressed storage

Parallax uses SHA-256 content hashing to identify text-file contents.

Logical model:

```text
File version reference
       |
       +---- SHA-256(content bytes)
                    |
                    v
             Content record
             - hash
             - encoded text content
             - optional storage metadata
```

### Invariants

1. The same content, under the same byte-encoding rules, should resolve to the same hash.
2. A hash identifies content, not a path. A path can point to different content over time; multiple paths may share identical content.
3. Content references must resolve to the expected content or produce an integrity/reconstruction error.
4. Content should be deduplicated where the implementation supports it.
5. File path, file version, and content identity must remain distinct concepts.
6. Excluded files must not be stored merely because another feature requests a snapshot.

Do not silently change encoding, line-ending, or normalization rules. Such a change can invalidate historical fingerprints and requires a migration strategy.

## 7. Diffs, snapshots, and checkpoints

### Diffs

The diff service represents changes between file versions using unified patches and added/removed line statistics. A patch is a derived representation; the content records and event history remain the reliable basis for reconstruction.

The implementation must handle:

- Empty files and empty diffs.
- File creation and deletion.
- Renames, including path changes without content changes.
- Line-ending and encoding edge cases within the supported text-file contract.
- Missing base content or malformed patches.

### Snapshots

Periodic and on-demand snapshots provide recovery/reconstruction anchors. The documented default interval is 30 minutes, configurable with `parallax.snapshotIntervalMinutes`.

Snapshots are fingerprinted path-to-content-reference manifests. A baseline snapshot can identify whether initial eligible-text inventory completed and carries a bounded list of unsupported or symlinked paths (excluded paths are not listed). Decision D-010 bounds snapshots as individual regular files up to 256 MiB, with at most 128 newest candidates and 256 MiB total snapshot bytes inspected per reconstruction. Candidates are read and validated one at a time; the all-snapshots collection API is not available. Snapshot fingerprint validation streams the same canonical JSON bytes into SHA-256 and validates path/hash members without rebuilding a second sorted manifest object or another full serialized fingerprint string; schema-v1 fingerprints are unchanged. Indexed single-file reconstruction applies its bounded event tail directly to the validated ephemeral snapshot file record instead of allocating a second full `Map`; prototype-named paths are accessed as own properties. The JSON parse tree and key-order array still occupy memory, and full-workspace consumers still build their required state maps. An exact-256-MiB padded snapshot benchmark measured the read/decode/parse path with an empty manifest. A second exact-bound benchmark accepted 925,000 generated path keys (220 characters each) in 2.81 s and sampled a 1,075,331,072-byte RSS increase on Windows x64 / Node v24.16.0. Current decode, JSON parse, and validation run synchronously in the caller; the historical document provider uses this path, so the key-heavy result warrants direct Extension Host event-loop and process-peak measurement. These local samples do not establish cold-storage behavior or memory peaks for other manifest shapes; 5 ms sampling can miss synchronous peaks. A schema-v1-compatible streaming/single-file approach is under investigation in `docs/research/snapshot-reconstruction-resource-review-2026-12.md`. Snapshot write APIs validate session IDs, relative paths, and hashes and refuse manifests larger than 256 MiB before event retention can prune history. This preserves v1 snapshots through 256 MiB, including the tested 17 MiB required-anchor case. A raw schema-v1 compatibility fixture verifies that session, checkpoint, event, snapshot, and content records remain readable in a store without the schema marker or rebuildable indexes, with authoritative records unchanged. Legacy snapshots above 256 MiB are skipped; a pruned prefix that depends on one fails explicitly. The project accepts this bounded compatibility gap to protect the shared extension host from unbounded manifest reads; no migration for above-bound snapshots is implemented. The sparse JSONL offset index is regenerable and is not authoritative. Reconstruction validates snapshot fingerprints and blob hashes, seeks from the nearest valid snapshot, and reads only subsequent events. Corrupt accelerators fall back to an earlier snapshot or event replay. Range reads are capped at 100,000 events and 64 MiB; larger ranges fail clearly instead of allocating the full history.

### Named checkpoints

Named checkpoints let developers label meaningful points. A checkpoint should unambiguously refer to the state it represents. If the implementation does not currently capture a complete workspace manifest for a checkpoint, do not claim that it can restore the entire workspace.

## 8. Historical reconstruction

At a high level, reconstruction resolves a requested point in the event history and computes the state of a file at that point.

```mermaid
flowchart TD
    TARGET[Requested path and historical position] --> LOCATE[Locate nearest usable snapshot or baseline]
    LOCATE --> RESOLVE[Resolve required content and events]
    RESOLVE --> APPLY[Apply ordered changes]
    APPLY --> VERIFY[Validate resulting content/hash]
    VERIFY --> RESULT[Historical file state]
    VERIFY --> ERROR[Explicit reconstruction error]
```

### Required properties

- Deterministic output for the same valid history and target position.
- Clear ordering semantics for events sharing a timestamp.
- Explicit handling of missing content, corrupt records, and unsupported file states.
- No writes to the active workspace during inspection or replay.
- Reproducible tests for create/modify/delete/rename sequences.

The documented current capability is historical **file-state** reconstruction. Do not describe it as exact whole-workspace reconstruction until a complete workspace manifest and all relevant file states are captured and validated.

Interactive file inspection, comparison, and single-file recovery use a serialized worker. It opens the local history store read only and returns only the requested text or an error. Cancellation and extension shutdown terminate the active worker; newer inspection and comparison requests supersede older requests in the same session. The webview correlates responses with request IDs. Checkpoint file browsing uses the same worker and returns pages of at most 250 paths, keyed by snapshot sequence and fingerprint. The worker shares process memory; workspace reconstruction and other direct callers still parse snapshots on their caller thread.

### Restore path boundary

Restore treats paths as untrusted filesystem targets. D-011 keeps schema-v1 event parsing backward compatible, then applies canonical slash-separated relative-path validation before historical reconstruction, exclusion checks, workspace reads, or restore writes. Full-workspace reconstruction validates snapshot and event paths before reading referenced blobs; unsafe-path errors abort restore instead of falling back to a different snapshot. Exclusions skip historical blob reads during planning and are rechecked in the serialized apply path before current-file reads, pre-state storage, or journal writes. Restore exclusion matching also folds case on Windows and case plus Unicode normalization on macOS to match filesystem aliases. Windows restore rejects drive/ADS syntax, invalid filename characters, reserved device names, and trailing dots/spaces, and compares target keys using one-code-point Unicode casing. macOS restore keys use NFD normalization and expanding case-fold mappings to catch filesystem aliases; this is conservative for case-sensitive volumes. Existing realpath containment, static symlink checks, conflict preflight, atomic replacement, cancellation checks between files, and in-process rollback remain in the restore layer. Single-file and full-workspace restore capture store/session/root identity and revalidate it after preview confirmation. REC-002 adds a bounded, checksummed, atomically written local transaction journal containing only identity/path/hash references and deterministic staging paths. The explicit recovery command previews completion or rollback, accepts only journaled endpoint contents, guards workspace-root changes, validates orphan staging files, and, while recording is enabled, clears the journal only after resulting events are durable. When recording is disabled, confirmed recovery honors the opt-out and clears the journal after the file operation succeeds without appending events. Deterministic tests cover restart across two Extension Host processes and failure injection. Linux uses pinned directory descriptors and Windows uses handle-relative NTFS operations for no-clobber publication and verified staging. Linux same-user directory moves and inode modifications remain residual risks described in ADR 0009. Recovery checks current exclusions before reading or changing journaled paths.

The timeline's **Choose changes to recover** action builds a bounded textual patch from the exact current file to the selected historical file. The persisted path is validated before event lookup and reconstruction, preventing dot-segment aliases from bypassing canonical exclusions. Current and historical reads stop at 2 MiB before decoding; current filesystem reads also require a contained, non-symlink file. The user selects hunks, reviews a diff formatted from the already calculated bounded patch, and confirms before the extension records the current content and atomically applies the selection with zero fuzz. Destination line coordinates in a partial preview account for omitted earlier hunks. Patch calculation is limited to 256 hunks and two seconds, and the current file hash, live exclusion settings, and workspace/store/session identity are rechecked in the serialized write path. A concurrent edit, unsupported endpoint, excluded path, likely credential, missing historical content, or malformed patch fails before applying selected changes. If the resulting modify event cannot be recorded, last-hash deduplication is left unchanged so a later watcher capture can record and reconstruct the file state. This is a single-file textual slice; it does not perform symbol-aware selection, directory/workspace selection, three-way merging, or automatic verification. It reuses schema-v1 content hashes and ordinary save/modify events.

## 9. Replay engine

Replay navigates the recorded event sequence and exposes historical state through controls such as step backward, step forward, play, and scrub.

A replay position must map to a well-defined event order and historical state. The webview should request state from the extension-side history/reconstruction services rather than attempting to recreate durable storage semantics in browser code.

Replay is observational. It must not execute commands, mutate the actual project, or change Git branches.

## 10. VS Code integration

The extension integrates with VS Code for:

- Workspace detection and lifecycle.
- Supported file/document activity observation.
- Built-in Git extension awareness.
- Commands: start recording, stop recording, open timeline, create checkpoint, search local history metadata.
- Activity Bar/sidebar presentation.
- Webview communication.
- Extension-managed local storage and configuration.

The README documents the minimum VS Code engine as 1.85 or later. Validate APIs against the project's actual `engines.vscode` and TypeScript types before relying on newer functionality.

### Webview contract

Treat all messages as untrusted. Validate message type, required fields, identifier shape, and allowed operations on the extension host. Do not accept arbitrary file-system paths or arbitrary commands from the webview.

The compiled React webview uses a shared CSS token layer backed by VS Code theme variables, a paginated chronological event list, session/checkpoint navigation, replay controls, event details, and line-aligned historical comparisons. Search results are handed to the host, which sends a session-scoped `history-focus` message containing a bounded event page and exact sequence target. Historical contents open through a `parallax-history` text-document provider; the custom URI is read-only and uses the file suffix for VS Code language services. The webview's inline code panel remains a read-only monospace preview. Its layout collapses to stacked panes in narrow widths, honors reduced motion, and includes high-contrast borders/focus indicators. Browser-DOM tests exercise the production bundle and message actions. Session-scoped request validation and response guards reject stale pages/content/comparisons after a session switch; checkpoint responses also carry a per-selection token. Workspace reconfiguration refreshes the open provider after initialization. Theme/width appearance has not been manually screenshot-reviewed in this environment.

Full-workspace restore obtains historical references through a cancellable, read-only local worker. The host validates the bounded response, checks current exclusions and verifies eligible content before displaying the preview. See [workspace reconstruction responsiveness](docs/features/workspace-reconstruction-responsiveness.md) for limits.

## 11. Persistence and recovery

The documented history location is VS Code-managed local extension storage. The precise subdirectory and serialization layout must be verified in source.

Metadata search uses `catalog-v1/state.json`, a checksummed rebuildable head index with at most 1,000 timestamp/ID rows per catalog. The source session/checkpoint JSON remains authoritative; search opens only bounded source pages and event ranges through the existing sparse byte-offset index. Legacy backfill advances up to 512 source rows per batch, with at most 16 concurrent metadata reads per store. Identical page requests share work, and migrations are serialized per store. Coverage remains explicit while backfill is incomplete. A completed head carries a source-directory change stamp; a change triggers incomplete status and a bounded rescan, including when an older extension version added authoritative metadata without updating the sidecar. The catalog sidecar contains no paths or content, and metadata search never opens content-addressed blobs. Snapshot retention streams source checkpoint metadata and snapshot directory entries, retaining the newest 20 names, the current write, and extant checkpoint/event anchors; working memory scales with snapshots present rather than full checkpoint objects or all filenames. An unreadable, malformed, mismatched, nonpositive, or over-16-MiB first event record prevents cleanup for that pass. The scan still opens every checkpoint record and directory entry, so maintenance time remains linear in store size and has no hard latency bound. A 1,200-checkpoint regression fixture verifies anchor preservation and stale cleanup; a separate regression covers the event-prefix-pruned cutoff snapshot. `npm run benchmark:snapshot-retention` measured a 10,000-checkpoint/1,001-snapshot fixture at 3.23 s p95 with a 14,132,200-byte sampled heap high-water delta on Windows x64 / Node v24.16.0. `npm run benchmark:snapshot-read-bound` accepted an exactly 256 MiB padded snapshot in 180.11 ms with a 537,079,808-byte sampled RSS increase on the same host; this empty-manifest fixture does not measure large parsed-manifest/key-array memory, and cold storage remains unmeasured.

Storage changes must consider:

- Atomicity of writes where practical.
- Partial writes and process termination.
- Corrupt or missing records.
- Storage growth and retention.
- Version upgrades and backward compatibility.
- Workspace identity collisions and moved folders.
- Multiple VS Code windows accessing related workspaces.

Do not promise database-grade transactions unless the implementation provides them.

## 12. Verification records and Causal Rewind

Verification capture is partially implemented for user-configured direct executable profiles. The extension requires machine-scoped opt-in, a trusted workspace, and a per-run confirmation. It starts the configured program with an argument array and `shell:false`, bounds its timeout, and discards stdout/stderr. Its process inherits the extension host environment and current-user permissions.

The extension fingerprints eligible text files with the same bounded inventory and exclusion rules used by history capture, but requests hashes only to avoid retaining a second copy of file contents. The sidecar is stored under `<workspace-hash>/verification/verification-v1.jsonl`; started/completed entries link by run ID and optionally by the active history session ID. The records are local and bounded, and do not change schema-v1 events. A passing run is labeled `passed-same-endpoints` when both complete endpoint manifests match; this does not establish that no intermediate edit was reverted before the final scan. Before taking the after-scan, the process runner waits for the tracked execution scope: Windows creates the configured executable suspended, assigns it to a kill-on-close Job Object, and waits for an explicit start signal from Parallax before resuming it. The selected profile timeout begins after the controller-ready/start handshake. On root completion the controller terminates remaining members and confirms the job's active process count reaches zero. A bounded PowerShell controller handles Windows process creation; cancellation before start aborts the suspended target, and cancellation or timeout afterward signals the controller. Forced controller termination closes the job handle. POSIX uses a dedicated process group; a process deliberately detached from that group may outlive the run. Missing or incomplete Windows controller results are errors and do not claim cleanup was confirmed. Active runs are cancelled during extension shutdown, and cleanup failures make the after-state inconclusive. The Last Known Working State locator compares the latest complete passing endpoint fingerprint per profile with the current manifest. For stale single-root results, it can verify a matching after-link against reconstructed history and show up to 100 added, removed, or modified eligible path names; current exclusions apply, and file contents are not displayed. A validated endpoint may be opened as a bounded marked copy in a new VS Code window, with Parallax recording disabled there; this is workspace separation, not a security sandbox. The user may instead review a full-workspace recovery diff and explicitly confirm the existing journaled restore flow. Both actions require a valid complete single-root link. Missing links, multi-root workspaces, changed exclusions, workspace-context changes, or failed reconstruction suppress path details while retaining fingerprint-only status where possible. This remains a fingerprint of eligible text files, not the entire runtime environment or every workspace file.

Sidecar writes are serialized per extension host and guarded by a short-lived workspace-local writer lock across windows. Writes use unique temporary files and atomic replacement; stale same-host locks can be reclaimed, and orphaned temp files are removed on the next write.

When active recording can provide an exact endpoint capture, the extension drains queued capture work and fingerprints the workspace within the event pipeline, then records the session ID, current sequence, and logical workspace root count in the additive `verification-history-links-v1.jsonl` sidecar. The existing `verification-v1.jsonl` schema is unchanged. Before and after links are stored only around durable start/completion records and only share a session when that session remains active. These links do not prove that the filesystem scan observed precisely the linked event state: materialization requires the persisted run and matching endpoint link, reconstructs the sequence, and compares the canonical manifest fingerprint before use. The link sidecar is bounded, uses the same cross-window lock, and is ignored by older versions. Prototype links without a root count remain readable but are not eligible for materialization.

The causal materializer verifies a complete single-root endpoint, its event provenance, current exclusions and content hashes before creating a bounded copy. Snapshot reads are limited to 8 MiB, 5,000 file references, 10 MiB per file and 64 MiB total. Manual experiment copies are ordinary directories. The separate opt-in Linux execution provider uses bubblewrap, a delegated cgroup v2 and syscall restrictions. It supports one selected Python unittest or [pytest node](docs/features/causal-pytest.md) and refuses unsupported environments. Results describe repeatable file-level evidence under the tested conditions. See the Causal Rewind specification for the trust boundary and limitations.

ADR 0005 defines the fail-closed execution gate. The Linux provider supplies a bounded structured test outcome without storing output. Cooperative tests can forge the result, and a failure category cannot distinguish individual assertions within the same test. The ordinary verification runner is never used as an isolation fallback. Full delegated-cgroup and additional platform validation remain open.

The extension does not observe arbitrary VS Code Testing API runs, collect per-test identifiers, capture environment fingerprints, or keep raw output. This is not implemented functionality.

## 12.1 Opt-in task lifecycle metadata

When the machine-scoped `parallax.blackBoxTaskCaptureEnabled` setting is enabled, global extension subscriptions observe VS Code task start, process end, and task end events. Capture is limited to trusted local workspaces and starts observed while Parallax is active and the setting is enabled. A generated run ID correlates events in memory; persistence is written beneath `<workspace-hash>/black-box/task-events-v1.jsonl`.

The versioned bounded sidecar stores only task category from a fixed allowlist, workspace hash, optional active Parallax session ID, start/end timestamps, duration, outcome, and exit code supplied by VS Code. Unrecognized task types become `other`. Task labels, definitions, source strings, commands, arguments, PIDs, paths, output, environment values, and file contents are excluded. A completed process with exit code 0 is a pass; nonzero is a failure; an undefined process exit code is a cancellation as documented by the VS Code API; absence of process completion evidence remains unknown. Starts without completions are reported as incomplete because they may represent a running task or an extension interruption.

Writes are serialized within the extension host and coordinated across windows with a local lock, bounded retries, validation, and atomic file replacement. Retention removes whole run groups. Unknown or corrupt records fail closed. The sidecar does not change schema-v1 events or verification data, and older versions ignore it. **Parallax: Show Task Activity History** reads all retained summaries. The main timeline displays up to 100 summaries whose persisted session ID exactly matches the selected session. Outcome/category filters are local to the webview; completed tasks may link to up to three file/Git observations in the currently loaded event page between their observed start/end timestamps. The UI states that time overlap does not establish causation. Incomplete tasks have no inferred end time or observation window. A corrupt sidecar leaves file history usable and shows a generic task-activity warning. No task data is added to schema-v1 history, fingerprints, or causal analysis.

## 12.2 Privacy-bounded diagnostic observations (implemented; partial feature)

BLACKBOX-003 uses the public VS Code diagnostics change event and reads current diagnostic objects only to count severity on changed workspace resources. Capture is separately opt-in through the machine-scoped, default-off `parallax.blackBoxDiagnosticsCaptureEnabled` setting. It requires a trusted local workspace, an active matching Parallax session, and current exclusion checks. Notifications are coalesced for 500 ms; at most 200 URI candidates are inspected across that window, and each observation samples at most 50 eligible URIs, 200 diagnostics per URI, and 5,000 diagnostic objects total.

The additive `black-box/diagnostic-observations-v1.jsonl` sidecar stores only a generated observation ID, workspace/session identity, timestamp, sampled URI count, severity counts, and an explicit truncation flag. It stores no paths or URIs, messages, sources, codes, ranges, related information, contents, or task identities. Empty counts do not prove that all diagnostics were resolved. Retention is bounded to 1,000 records / 4 MiB. Writes use a local cross-window lock and atomic replacement. This sidecar does not change schema-v1 events or existing sidecars; corruption is isolated from file and task history. Source-host integration verifies the default-off setting, severity aggregation, exclusion filtering, and omission of diagnostic fields; webview tests verify exact-session filtering, severity filtering, and unavailable-state isolation. Manual visual review and diagnostic capture across extension-host restarts remain unverified. See D-018 and ADR 0007.

## 12.3 Codex turn-boundary observations (implemented; partial and runtime-unverified)

The default-off, machine-scoped `parallax.blackBoxAgentCaptureEnabled` setting enables a local hook observer only for a trusted, local, single-root workspace in a local Extension Host. **Parallax: Copy Codex Hook Setup** presents the three Codex lifecycle hooks and their data contract, then copies a user-reviewed snippet. It does not write Codex configuration. The user merges the snippet into the user-level Codex `hooks.json`, reviews/trusts the hook with `/hooks`, and can remove the three definitions manually. Node.js must be available on the hook process `PATH`.

The helper accepts only `UserPromptSubmit`, `Stop`, and `Interrupt` observations. It bounds stdin at 32 KiB, checks a fresh enabled control record and the exact configured workspace root, hashes the provider session/turn IDs, records local observation time, and returns a neutral empty JSON result. Prompts, responses, tool fields, transcript paths, raw workspace paths, environment values, model/account identifiers, and process IDs are not persisted. The separate `black-box/agent-observations-v1.jsonl` sidecar is capped at 2,000 entries / 4 MiB and does not change schema-v1 events. The timeline shows up to 100 workspace-wide summaries independently of the selected history session and omits correlation hashes; rows indicate provider-reported boundaries and do not establish causation.

Cross-process appenders use an exclusive local claim while replacing the bounded JSONL file. If a process crashes during stale-lock recovery, both the stale writer lock and the `.lock.reclaim` claim can remain. Later stale-lock recovery fails closed rather than removing a possibly replaced claim by pathname, which could let two writers overlap and lose an observation. If this occurs, close all Parallax hosts using the storage directory before removing the abandoned claim; the history file is left untouched.

Unit tests cover redaction fixtures, malformed/oversized/wrong-root/stale/disabled input, event ordering, concurrent writes, retention, and corruption isolation. Windows Extension Host integration covers the default-off setting, trusted local single-root gate, fixture helper invocation, workspace root changes, and shutdown cleanup; webview tests cover the workspace-wide row contract. Visual setup-flow review and a disposable real Codex session remain outstanding. The adapter is not supported until Codex hook discovery, trust, event delivery, timeout behavior, and unchanged permission flow are verified. See ADR 0008 and the AGENT-002 feature specification.

## 12.4 Session risk review (implemented first slice; partial)

**Parallax: Review Session Risk Signals** reads the currently viewed session (or the active session when none is selected) from the current local workspace. It validates the session metadata against the current workspace identity and rechecks workspace generation, root set, and session selection after storage reads. At most 2,000 latest distinct events are returned to and analyzed by the evaluator, using at most two 1,000-event `eventPage` requests. The reverse page reader may parse rows from a newer page again while seeking the older page, so this is an analysis/input bound rather than an exact bound on JSONL records parsed. If the cap is reached, the UI says older events may be omitted; it does not request an extra event to determine whether more history exists. Corrupt reads, malformed file-event paths, duplicate event identities, and invalid page ordering fail with a generic incomplete-history message.

The pure evaluator inspects only schema-v1 event kind and canonical relative paths. It reports: distinct deleted paths at or above a configurable threshold (default 10, high); distinct changed paths at or above a configurable threshold (default 40, warning); deletion or rename-away of a path under `test`, `tests`, `__tests__`, `spec`, or `specs`, or matching a filename beginning `test_` or ending in a delimiter plus `test`/`spec` and one or two extensions (warning); changes to recognized package/dependency manifests and lockfiles (info); paths beneath `.github/workflows`, files named `SECURITY.md` or `CODEOWNERS`, or paths containing `auth`, `authorization`, `security`, or `permissions` segments (warning); and event paths under a segment named `migration`, `migrations`, or `migrate`, `alembic/versions`, `db/changelog`, `liquibase/changelog`, or a filename whose final stem token is `migration` (preceded by start-of-name, `.`, `_`, or `-`) and whose extension is `.sql`, `.ts`, `.tsx`, `.js`, `.jsx`, `.py`, or `.rb` (warning). The migration rule is a case-insensitive path heuristic: it does not read contents or determine whether a change is destructive, valid, reversible, or deployment-compatible. The recognized manifest basenames are `package.json`, `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `Cargo.toml`, `Cargo.lock`, `go.mod`, `go.sum`, `requirements.txt`, `pyproject.toml`, `poetry.lock`, `Pipfile`, `Pipfile.lock`, `composer.json`, `composer.lock`, `Gemfile`, `Gemfile.lock`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `gradle.lockfile`, `pubspec.yaml`, `pubspec.lock`, `Package.swift`, and `Package.resolved`. Pattern matching is case-insensitive; distinct path counts use the exact canonical relative-path string so case-distinct files remain distinct on case-sensitive filesystems.

Each rule has a machine-scoped severity (`off`, `info`, `warning`, or `high`); thresholds and severities cannot be overridden by workspace settings. The QuickPick shows advisory severity, event-count summary, suggested review, and up to 20 exact evidence rows per rule (sequence, event ID, operation, and path). Findings are not stored and trigger no edit, checkpoint, restore, command, or enforcement. The secret-exposure rule reads only verified content blobs referenced by eligible events during this explicit command, honoring current exclusions and caps of 500 unique blobs, 2 MiB per blob, and 32 MiB total. It reports paths and event references only, never matching text or credential values. The secret matcher is heuristic; capped reads are incomplete, corrupt/missing blobs fail the review, and a no-match result applies only to the content actually inspected. No rule infers agent/task activity. Broader §14 goals still absent include declared-scope deviations, disabled test execution, migration-content/destructiveness analysis, and arbitrary-rewrite analysis.

### Verification records

A future verification expansion may observe supported VS Code Testing API results, test identifiers, and safe runtime metadata. The current locator compares stored endpoint fingerprints, can show bounded stale-path names when verified history links are available, and can materialize a validated endpoint as a marked bounded copy under system temporary storage. Activation checks only managed direct-child roots under OS temporary storage and accepts only regular, non-symlink marker files up to 1 KiB; ordinary workspace roots are not probed for marker files. It rechecks workspace identity and exclusions after asynchronous preparation; the preview disables Parallax file and task recording but is not a security sandbox. The locator's second VS Code window startup and trust behavior still require manual verification. Any extension must retain endpoint-state checks, distinguish them from continuous mutation evidence, and not claim that a pass validates a different workspace state.

A logical record may include:

- Verification ID and timestamp.
- User-approved command or VS Code test identifier.
- Exit status and duration.
- Workspace manifest/fingerprint before and after execution.
- Runtime/tool versions where available.
- Output references only when explicitly enabled and safely redacted.
- Reproducibility status and limitations.

### Causal Rewind

Causal Rewind follows this bounded experiment workflow:

1. Select a known-good and a reproducibly failing state.
2. Confirm that the relevant baseline and failure can be reconstructed.
3. Extract candidate recorded changes between the states.
4. Create an isolated experiment workspace.
5. Apply subsets of candidate changes and run an explicitly approved verification command.
6. Minimize the changes while preserving the failure.
7. Report the minimal failure-inducing set found, all experiment outcomes, and limitations.

This is not proof of a unique root cause. Delta debugging and regression bisection are established techniques. Parallax applies controlled minimization to its own fine-grained, local development history, including uncommitted changes.

### Experiment and history integration

Managed manual workspaces use ownership markers and a separate catalog. They support archive, comparison and confirmed journaled selective merges. Pair reports use bounded text and package.json dependency comparisons, recorded verification outcomes and any diagnostic samples. They do not provide execution isolation.

The unified activity view joins local sidecars to history without asserting causation. Historical configuration and dependency review uses bounded metadata scans and opens content through the validated historical reader. Optional local AI receives only consented aggregate observations and cannot initiate workspace changes.

### Safety requirements for experiments

- Never run experiments in the user's active workspace.
- Never replay arbitrary recorded terminal commands automatically.
- Require explicit approval of the test command and any environment setup.
- Use a disposable, isolated workspace with explicit boundaries.
- Do not copy secrets by default. Make environment dependencies explicit.
- Detect workspace mutation during test execution.
- Detect or flag flaky/non-deterministic tests.
- Bound runtime, disk use, number of experiments, and concurrency.
- Stop safely on cancellation, process failure, or storage exhaustion.
- Preserve a complete experiment log and the original workspace state.

## 13. Observability and error handling

The extension should make operational failures understandable without leaking sensitive content. Prefer structured diagnostic metadata such as operation, event ID, workspace ID, elapsed time, and error category. Avoid logging file contents, tokens, environment values, or raw terminal output.

Failures should be explicit: missed event, storage error, missing content, reconstruction failure, unsupported file, Git provider unavailable, and cancelled operation should not collapse into a generic success state.

## 14. Architecture decision records

For consequential changes, add an ADR under `docs/architecture/decisions/` using this structure:

- Context and problem.
- Decision.
- Alternatives considered.
- Consequences and trade-offs.
- Security/privacy implications.
- Data migration and compatibility implications.
- Status and date.

## 15. Open questions to verify against source

Before making architecture-level changes, confirm:

- The actual persisted event schema and ordering guarantee.
- Whether content blobs are stored separately from events and whether deduplication is global or workspace-scoped.
- How snapshots represent workspace/file state.
- Whether checkpoints represent one file or the entire workspace.
- How workspace identity is generated and how multi-root workspaces are handled.
- How rename detection works and what happens for ambiguous file-system events.
- How writes are made durable during shutdown.
- What test coverage exists for corrupted/missing history and concurrent VS Code windows.

## 16. Authorized product expansion (target, not implementation)

The product direction in `MASTER_SPECIFICATION.md` is authorized, but the capabilities in this section are not claims about current source. Their implementation statuses live in `docs/features/README.md` and `TASKS.md`.

```mermaid
flowchart LR
    VS[VS Code supported sources] --> AD[Opt-in capture adapters]
    AD --> VAL[Validation, exclusions, provenance]
    VAL --> HIST[Existing v1 event/content history]
    VAL --> SIDE[Versioned verification and activity records]
    HIST --> RECON[Verified bounded reconstruction]
    SIDE --> IDX[Rebuildable local indexes]
    HIST --> IDX
    RECON --> EXP[Approved isolated experiments]
    IDX --> UI[Timeline, search, evidence UI]
    EXP --> PLAN[Previewed recovery plan]
    PLAN --> REC[Confirmed guarded recovery]
    SIDE --> IO[Local CLI / read-only MCP boundary]
```

### Target boundaries

- Keep existing schema-v1 history and content-addressing as the source of reconstructed file states. Verification, terminal/task summaries, agent observations, and experiment logs use separate explicit versioned data contracts that older versions can safely ignore.
- Every verification result must reference the manifest identity actually observed and say whether the manifest was complete and stable. It cannot validate a later state by timestamp alone.
- Supported process/diagnostic adapters must distinguish tool-reported facts from inferred associations. Raw commands, output, prompts, credentials, and environment variables are excluded unless a separate explicit feature proves safe need and consent.
- Causal Rewind experiments require a disposable Parallax-managed workspace, explicit command approval, runtime/disk/experiment limits, cancellation, result provenance, and no active-workspace mutation. A local temp directory is not a security sandbox; disclose that project code still runs with the user's OS permissions.
- Recovery plans reuse guarded preview/confirmation and pre-state capture. Agent or model suggestions cannot bypass the deterministic safety checks.
- Search/indexes are rebuildable accelerators, not sources of truth. Deleting or corrupting them must not silently change historical meaning.
- CLI/MCP are optional local interfaces. Read operations are the default; mutation requires validated identifiers and explicit user authorization.
- Agent adapters and optional model calls are independent integrations. Core storage, reconstruction, search, and recovery remain offline-capable.

See [ADR 0001](docs/architecture/decisions/0001-local-sidecars-for-new-domains.md) for the proposed compatibility direction and [ADR 0005](docs/architecture/decisions/0005-causal-experiment-isolation.md) for the fail-closed Causal Rewind execution gate. Each future architecture change still needs its own tests and review.

## Offline file-history archives

The archive service validates bounded closed sessions, original baseline fingerprints, ordered event lineage, current path visibility and content hashes. Export holds the recorder lease. Import writes only to an exclusively created directory and keeps an incomplete marker until staged data is verified. The common history store refuses marked directories. The file-only archive excludes auxiliary sidecars. A separate preview-confirmed CLI merge can add closed sessions to a stopped store under the writer lease. A pending journal gates current store access until resumable publication completes. Existing history and sidecars are preserved. See [the feature specification](docs/features/file-history-archives.md).
