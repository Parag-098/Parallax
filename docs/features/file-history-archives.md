# File history archives

**Status** — Partial. The extension and local CLI export complete, closed file-history sessions and stage validated archives into a new isolated history directory. The CLI also supports a confirmed additive merge into a stopped history store. The staged directory can be inspected with the local CLI using the original workspace ID.

## Scope

The archive preserves session, event and checkpoint identities, the original baseline snapshot and referenced UTF-8 content. Later snapshots are optional accelerators. Reconstruction can use the retained events after the baseline. Verification, agent, diagnostic, memory and other sidecars are outside this format. Import does not merge history into an active store or open a workspace automatically.

A source must have a complete original event prefix, a valid baseline at sequence 2 and a recorded session end. Export refuses incomplete or pruned sessions, unsupported metadata, excluded paths, likely credentials, ambiguous file lineage and exceeded bounds. It holds the recorder writer lease while reading. Stop recording in every host using the source before export.

## Preview and privacy

The preview lists all included paths, names and distinct metadata values, along with counts, size and a SHA-256 digest. It includes no source text. Names containing path separators or likely credentials are refused. Filename-like tokens in names are checked against current exclusions. Name and credential screening is heuristic, so review the preview and the intended destination before confirming. The archive contains the selected workspace's historical source text. No network request or upload occurs.

The format allows at most 100 sessions, 5,000 events per session, 20,000 events in total, 1,000 checkpoints, 5,000 distinct blobs and 16 MiB of decoded content. Each blob is limited to 2 MiB. Metadata is limited to 8 MiB and the serialized archive to 32 MiB. Exports exceeding these limits fail without publishing an archive.

## Import and failure behavior

Import validates the workspace ID, format, event lineage, current path exclusions, snapshot fingerprints, content hashes and size limits. It creates a new directory and refuses an existing destination or a path inside the protected history store. The preview digest binds the archive and destination. Imported files are checked before the incomplete marker is removed. An interrupted import leaves the marker in place. History readers and writers refuse that directory while the marker exists. Inspect and remove the incomplete directory only after confirming no process is using it.

Use a private parent directory. POSIX permissions are restrictive and Windows permissions inherit the parent ACL. A hostile process concurrently changing path components can still race pathname operations. The digest identifies the reviewed bytes and does not authenticate the sender.

## Entry points and verification

### Selected sessions

**Parallax: Export Selected File History Sessions** lets the user choose up to 100 closed sessions from the latest 5,000 catalog rows. The archive contains the selected sessions, their checkpoints and the content referenced by those sessions. It uses the same validation, exclusion checks, preview and confirmation as the full export. The source history remains unchanged. Import can stage the selected history into a new directory. Sidecars are outside this file-history archive and must be reviewed and exported separately when needed.

The CLI supports `selected-export-preview` and `selected-export` with `--sessions` containing comma-separated session IDs. The export confirmation is the preview digest. Missing, duplicate or invalid IDs stop the operation.

Use **Parallax: Export File History Archive** or **Parallax: Stage File History Archive** in a trusted local workspace. Export asks before stopping recording and leaves it stopped. Both commands display a local preview and require confirmation.

The CLI is available after building the extension. Replace the placeholders with absolute paths and the original workspace ID.

~~~powershell
node out/historyArchive.js export-preview --store '<history>' --workspace '<id>' --policy '<policy.json>'
node out/historyArchive.js export --store '<history>' --workspace '<id>' --policy '<policy.json>' --output '<new.json>' --confirm '<preview-digest>'
node out/historyArchive.js inspect --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<new.json>'
node out/historyArchive.js import-preview --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<new.json>' --output '<new-directory>'
node out/historyArchive.js import --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<new.json>' --output '<new-directory>' --confirm '<import-preview-confirmation>'
node out/historyArchive.js selected-export-preview --store '<history>' --workspace '<id>' --policy '<policy.json>' --sessions '<id1>,<id2>'
node out/historyArchive.js selected-export --store '<history>' --workspace '<id>' --policy '<policy.json>' --sessions '<id1>,<id2>' --output '<selected.json>' --confirm '<preview-digest>'
~~~

The policy file follows [local inspection](../LOCAL_INSPECTION.md). Tests cover round trips, original identities, exclusions, corrupt content, missing lineage, interrupted imports, active writers, destination refusal and the CLI workflow. Native dialog acceptance and cross-platform import remain open.

## Combining closed histories

The merge CLI combines a stopped source store with a validated archive into a new isolated directory. It preserves original identities and refuses conflicting sessions, checkpoints or content. Identical sessions are deduplicated. The source and archive remain unchanged. The source must contain complete closed sessions and have no active recorder. Sidecars are outside this file-history merge.

~~~powershell
node out/mergeHistory.js preview --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<incoming.json>' --output '<new-directory>'
node out/mergeHistory.js create --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<incoming.json>' --output '<new-directory>' --confirm '<preview-confirmation>'
~~~

The confirmation binds the source snapshot, incoming archive and destination. Use a private destination parent. An interrupted creation leaves an incomplete marker. This workflow does not modify or merge into an active store.

## Additive merge into a stopped store

The active merge adds closed sessions to the selected store. Stop recording in every Parallax window first. Existing history and sidecars are never replaced. Identical sessions are skipped, conflicting identities fail the preview, and shared content is reused only after byte verification. The preview binds the source files, incoming archive, policy and store identity. The command requires the same confirmation to apply.

~~~powershell
node out/mergeHistory.js active-preview --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<incoming.json>'
node out/mergeHistory.js active-apply --store '<history>' --workspace '<id>' --policy '<policy.json>' --archive '<incoming.json>' --confirm '<preview-confirmation>'
~~~

The merge stages validated archives and a journal before publishing new files with exclusive links. While a pending journal exists, current Parallax versions refuse normal history access and recording. If interrupted, use the same policy to preview and resume the journal.

~~~powershell
node out/mergeHistory.js active-recover-preview --store '<history>' --workspace '<id>' --policy '<policy.json>'
node out/mergeHistory.js active-recover --store '<history>' --workspace '<id>' --policy '<policy.json>' --confirm '<recovery-confirmation>'
~~~

Recovery verifies the original files and resumes only matching additions. Changed source history, conflicting files, an invalid journal or a changed policy stops recovery for inspection. Cancellation before publication removes only stage files whose identities and contents match those created by the operation. A crash or a changed stage can leave an inert `.parallax-history-merge-stage-*` directory, and a crash after completion can leave an inert `.parallax-history-merge-complete-*` directory. These directories contain private history. The workflow requires filesystem support for hard links and atomic directory rename. Stop older extensions and independent sidecar writers before merging. The merge leaves sidecars unchanged.

### Abandoned merge locks and staging

Close all VS Code windows and stop Parallax CLI processes and other writers using this store. Confirm no process on any relevant host still owns a lock before removing anything. A maintenance crash can leave the recorder lock at `<store>/recorder.lock` or its `recorder.lock.reclaim` claim. See the [recorder recovery procedure](content-storage-and-reconstruction.md) for the reclaim claim. Preserve the history and allow the normal recorder lock recovery to run where possible.

The sidecar maintenance locks are `verification/verification-v1.jsonl.lock`, `memory-v1/.write-lock`, `generic-agent-reports-v1/.write-lock`, `cline-task-boundaries-v1/.write-lock`, `copilot-session-boundaries-v1/.write-lock`, `cursor-session-boundaries-v1/.write-lock`, `grok-terminal-session-boundaries-v1/.write-lock`, `causal-results-v1/.write-lock`, and `manual-agent-tasks-v1/.write-lock`. Under `black-box`, the files `agent-observations-v1.jsonl.lock`, `task-events-v1.jsonl.lock`, `terminal-events-v1.jsonl.lock`, `diagnostic-observations-v1.jsonl.lock`, `debug-observations-v1.jsonl.lock`, and `codex-tool-observations-v1.jsonl.lock` may remain, along with the `.claude-boundary-maintenance.lock` directory. Writer reclaim claims may also exist beside their respective lock files.

Inspect the reported lock and remove only a confirmed abandoned lock file or empty lock directory after all writers have stopped. Preserve the pending journal and all history files. If `.parallax-history-merge-pending` exists, use the recovery preview and confirmation commands above with the original policy. If no pending marker exists, inspect the private stage or completion directory offline and retain a secure backup before removing a confirmed abandoned directory. Never remove an active lock or edit a pending journal to bypass validation.
