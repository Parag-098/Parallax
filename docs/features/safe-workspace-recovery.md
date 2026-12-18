# Feature: Safe Workspace Recovery

- **Status:** Partial. Bounded eligible-text baseline inventory and full-workspace preview/restore are implemented when the snapshot is complete. In-process cancellation and best-effort rollback are covered by deterministic fault injection. A bounded checksummed local restore journal and explicit restart recovery are implemented. The first single-file selective text-hunk slice is implemented with 2 MiB bounded current and historical reads, exact endpoint hashes, zero-fuzz patching, and refusal of symlinked/out-of-root files. Broader recovery remains incomplete. Unsupported, excluded, unobserved, or over-limit files remain unavailable; the anchored restore layer has the filesystem limitations documented in ADR 0009.
- **Related architecture:** [Historical reconstruction](../../ARCHITECTURE.md#8-historical-reconstruction), [Persistence and recovery](../../ARCHITECTURE.md#11-persistence-and-recovery)

## Problem

Inspecting a historical file is different from safely restoring a project. Developers need a controlled way to recover selected recorded files or a complete workspace state without losing current work.

## Goals

- Preview the difference between current and selected historical content.
- Restore selected files or, when a complete manifest exists, a selected workspace state.
- Create a recoverable pre-restore backup/checkpoint.
- Make restoration undoable where technically possible.
- Prevent writes outside the intended workspace.

Restore rechecks the live target after staging and refuses unsupported or binary files. A previously absent target is published with a same-directory hard link so a file created concurrently is never overwritten. Filesystems without hard-link support fail closed. Existing-file replacement and deletion stage the original in a private journal-derived directory. Linux uses pinned directory descriptors and Windows uses handle-relative NTFS operations. See ADR 0009 for residual same-user filesystem risks.

## Non-goals

- Rewriting Git history or changing branches.
- Restoring ignored, excluded, binary, or otherwise unrecorded content as if it were available.
- Silent destructive restoration.

## Functional requirements

1. The user selects the target historical point and restore scope.
2. Parallax previews all planned file additions, replacements, deletions, and path changes.
3. Parallax identifies files that cannot be restored because they were excluded, unsupported, or unavailable.
4. Before applying changes, Parallax records a recoverable representation of the current affected files.
5. Restoration requires explicit confirmation.
6. Paths are canonicalized and checked to remain within the intended workspace boundary.
7. Conflicts caused by concurrent edits are detected and surfaced; they are not silently overwritten.
8. The operation produces a result summary and supports rollback from its recovery point where possible.
9. Single-file selective recovery derives a textual patch from the exact current file to the selected historical file, applies only user-selected hunks with zero fuzz, previews the proposed result, and revalidates the current file before a confirmed write. It does not merge over a concurrent edit.

## Acceptance criteria

- [x] A user can preview restoration of one file without changing it.
- [x] A user can restore a selected file to a historical version after confirmation.
- [x] The current file state is stored in history before restoration.
- [x] Complete workspace restore is offered only when a complete, valid inventory snapshot exists at or before the target. The initial scan is limited to 5,000 files / 64 MiB total / 10 MiB per file; excluded and unsupported paths are left untouched.
- [x] Excluded paths are reported and left untouched; unsupported current text files block the operation. Missing/corrupt historical content fails reconstruction before writes.
- [x] Full-workspace restore validates persisted snapshot and event paths before loading referenced historical blobs. Unsafe-path errors are fatal in restore mode and are not silently bypassed through snapshot fallback. Exclusions filter historical content reads during reconstruction and are rechecked in the serialized apply path after preview, before current-file reads, pre-state storage, or journal writes.
- [x] Traversal and static symlinked/non-file targets or parents are rejected. Directory-relative operations protect against parent-link substitution; Linux same-user directory moves and concurrent inode modification remain limitations.
- [x] Restore targets use canonical slash-separated relative paths. Restore commands validate persisted event paths before reconstruction, exclusion checks, or workspace reads, so dot and empty segments cannot alias a canonical excluded file. On Windows and macOS, restore exclusions also match filesystem case and Unicode normalization aliases. Windows restore additionally rejects drive-relative/absolute forms, alternate data streams, invalid Windows filename characters, reserved device names, and trailing dot/space components. Windows and macOS restore plans reject duplicate aliases before writes; macOS comparison covers case-folding and Unicode NFD normalization aliases. Persisted event parsing remains backward compatible.
- [x] Concurrent modifications are detected before replacement.
- [x] The preview lists every planned path and diff; the Windows Extension Host test derives changed paths from the complete target plus later events and checks each preview heading and the confirmation count. The test verifies workspace bytes, affected-path history, and the journal remain unchanged before confirmation and after cancellation. All conflicts are preflighted before writes, current files are preserved for rollback, and rollback is attempted after partial failure.
- [x] Cancellation before the first write leaves the workspace unchanged; cancellation during application triggers rollback of completed writes.
- [x] Deterministic injected failure after a completed write verifies rollback; injected rollback failure is reported with the affected path.
- [x] A durable local restore journal supports explicit recovery after an extension-host/process restart without overwriting concurrent user changes.
- [x] Parallax does not execute Git reset/checkout or rewrite commits as a side effect.
- [x] From the selected timeline file and historical point, a user can choose one or more textual hunks to restore. The proposed content preserves unrelated current edits, is shown in a diff preview, and is applied only after confirmation and exact current-hash/workspace-context revalidation. Persisted event paths are validated before event lookup or content reconstruction. Current and historical content reads are capped at 2 MiB before large buffers/decoding; workspace reads require a real, contained non-symlink file. The preview formats the already bounded patch rather than running a second diff and adjusts destination lines when earlier hunks are omitted. Conflicting, malformed, missing-endpoint, oversized, or timed-out patch operations fail before file or history writes. Patch work is limited to 256 hunks and a two-second calculation timeout. The current file hash, live exclusion settings, and workspace/store/session identity are checked again in the serialized write path. The pre-state save is recorded before replacement, and event deduplication state advances only after the resulting modify event is durable. Tests cover noncanonical persisted paths that alias excluded files, exclusion changes during confirmation, and an injected result-event failure followed by watcher reconstruction. The slice is limited to eligible single files; symbol-aware recovery, directory/workspace selection, full three-way merge, and automatic verification remain out of scope.

## Test strategy

Use temporary workspaces to test baseline inventory, additions, replacements, deletions, renames, conflicts, exclusions, path traversal, symlinks, missing content, cancellation, partial failure, and rollback. Automated tests cover cancellation before writes and during multi-file application, deterministic apply/compensation failures, restore journal bounds/checksums/atomic writes, endpoint classification, unexpected temporary-file conflicts, and explicit recovery across two separate Extension Host processes. Selective-hunk unit and host tests compare a proposal to later current content, verify unrelated edits remain, and prove decline and preview-time mutations do not write files or history; malformed patch application fails closed. A host restart leaves the journal and workspace state intact until the user reviews and confirms recovery. The platform-aware path acceptance tests run their Windows and POSIX lexical cases on every host; filesystem restore tests run on the host platform.

## Safety requirements

Workspace restore and interrupted-restore recovery show a cancellable notification while checking current files and applying the reviewed plan. Progress counts successfully applied files across all roots. Cancellation during application triggers the existing compensation path. If compensation fails, the journal remains available for review. Progress reports contain counts only and do not include file contents or paths.

The active workspace must never be changed by preview. Destructive writes require a preview and explicit confirmation. Both single-file and full-workspace restores revalidate workspace identity after confirmation before applying the old plan. In-process partial workspace restore attempts compensation and reports any affected paths that could not be restored. Before the first workspace write, the extension persists all needed content references, pre-restore save events, and the journal. When recording is enabled, the journal remains until target events are durable. If recording is disabled, recovery honors the opt-out, appends no history events, and clears the journal only after the confirmed file operation succeeds. After restart, recovery is user-invoked and offers completion or rollback with a full diff preview. Recovery fails closed if any target is neither its journaled pre-state nor target state, if a staging file has unexpected content, if content is missing/corrupt, or if workspace roots change during confirmation/application. The journal remains after conflicts or incomplete recovery for another review.

## Durable interrupted-restore design

REC-002 adds one local transaction journal per workspace history store. The version-1 journal contains a transaction ID, workspace identity, session ID, creation time, and bounded rows containing each workspace-folder URI, canonical relative path, deterministic transaction staging path, pre-restore SHA-256 reference (or absence), and target SHA-256 reference (or absence). Source text remains in the existing content-addressed store; the journal contains no file contents, commands, or environment values. No schema-v1 event or content-addressing migration is required.

The journal is checksummed and atomically replaced only after all required content references and pre-restore history events are durable, and before the first workspace write. The ordinary restore and restart-recovery flows capture workspace identity before preview and revalidate it after confirmation, before journal/application work, and during filesystem operations. This prevents an old root plan from using a new root set's history store. The journal is capped at 16 MiB and 10,000 entries, validates path and staging-path uniqueness, and, while recording is enabled, remains until all target events are durable. Recovery honors the recording opt-out: when recording is disabled, it writes no history events and clears the journal only after the explicitly confirmed file operation succeeds. A corrupt, oversized, mismatched, or missing-content journal must fail closed and remain available for diagnosis. Staging writes use exclusive creation and are synced; a failed owned staging write is removed without touching a pre-existing path.

After restart, Parallax does not change files automatically. The contributed `Parallax: Recover Interrupted Workspace Restore` command offers an explicit review with a full preview and confirmation to either complete the selected historical restore or roll back to the pre-restore state. Before either action, every affected file must match exactly one of its journaled pre-state or target hashes (or the journaled absence). A third value is a concurrent edit; any such conflict blocks recovery and leaves the journal intact. Recovery validates deterministic staging artifacts against the journaled endpoint hashes, rechecks affected files after preview, revalidates workspace identity/root generation before mutation, and uses the existing restore path checks. When recording is enabled, it persists resulting events before journal cleanup; when disabled, it clears the journal after the confirmed file operation succeeds without appending events. If the operation or its compensation is incomplete, the journal remains for another review.

If the journal exceeds either bound, restore stops before filesystem mutation and reports that recovery metadata could not be prepared. If the process is forcibly terminated during a staging write, a partial staging artifact may remain; because its contents do not match either journaled endpoint, recovery fails closed and leaves it and the journal for manual inspection. Tests cover atomic write/reopen, corruption and bounds, pre-state/target classification, third-value conflicts, explicit completion/rollback, cancellation, failed partial staging writes, partial failure, root changes during confirmation, and restart between filesystem mutation and journal cleanup.

Implementation note: Linux and local Windows NTFS restores use anchored directory traversal and no-clobber publication. An existing file is staged in a journal-derived backup directory before replacement or deletion. Recovery validates the staged endpoints and offers explicit completion or rollback. Current exclusion settings are checked before reading or changing journaled paths, and changes during a batch defer compensation when the workspace policy is no longer current. See ADR 0009 for compatibility and remaining filesystem limitations. D-011 tightens lexical path rules without changing the event parser, so persisted histories remain readable.

Windows retries deletion of a pinned backup directory for up to one second when NTFS reports a sharing violation or a nonempty directory. It never repeats publication or deletes additional children. If cleanup still fails, the journal remains and the error identifies the bounded recovery phase and native error code where available.
