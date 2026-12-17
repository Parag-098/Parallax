# Content storage audit

The local audit inventories content filenames and scans the remaining history directory for references. It returns counts and a bounded list of potentially unreferenced hashes. It never writes or deletes files. The result is advisory and cannot establish that a blob is safe to remove.

The default limits are 100,000 entries, 64 MiB of metadata, 32 MiB per metadata file and 100 displayed candidates. Unknown formats, links, escaped Unicode, ambiguous hexadecimal strings, changed files and exceeded bounds make the scan incomplete. Incomplete scans suppress candidate results. Cancellation stops the scan.

The scan does not validate blob contents or coordinate all sidecar writers. It can miss a reference created after scanning. Automatic garbage collection requires a shared maintenance protocol covering every writer, a recoverable quarantine and verified reference schemas. The audit exposes `deletionSupported: false` until those guarantees exist.

`withExclusiveHistoryMaintenance` provides a scoped lease shared with the recorder, archive and serialized history mutations. Call its supplied check between batches and before committing work. Cancellation and ownership changes fail the operation, and the lease is released on exit. Legacy serialized writes acquire a short lease for each operation. Separate content and event calls do not form a transaction, older extension versions may bypass this coordination, and independent sidecar writers do not share the lease. The primitive does not authorize deleting content or guarantee a complete reference inventory. A future deletion workflow needs durable quarantine and recovery, transaction-aware reference publication, coordination with all reference writers, and a tested preview and confirmation protocol.


## Generic agent reports

Copy compaction and journaled garbage collection preserve validated generic agent reports in their original numbered slots. Reports linked to changes must resolve to the exact currently visible history event. Invalid, duplicate, excluded or unavailable evidence blocks maintenance. The generic report writer and in-place maintenance share the .write-lock directory in generic-agent-reports-v1. Copy compaction checks the inventory again before publishing its result. Older writers that bypass this lock must be stopped before maintenance.

## Copy-only compaction

The management CLI can create a compacted copy of a closed store in a new directory. It leaves the original untouched and preserves metadata and referenced content. Every content blob is verified against its SHA-256 name. The preview binds the source inventory, destination and policy to a confirmation token. The operation rechecks the source and policy before publishing the copy.

The copy also requires contiguous retained events ending at the session end. If the start was pruned, an exact snapshot immediately before the first retained event is required. Checkpoints and snapshots must refer to positions available in the session. A failed check stops the copy before the destination is created.

```powershell
node out/manage.js storage-compact-preview --store C:\path\to\store --workspace <workspace-sha256> --policy C:\path\to\policy.json --output C:\private\new-store
node out/manage.js storage-compact --store C:\path\to\store --workspace <workspace-sha256> --policy C:\path\to\policy.json --output C:\private\new-store --confirm <preview-confirmation>
```

Use a private, existing parent directory. Close all Parallax recording windows and other writers first. The destination must not exist and must be outside the source. Copy compaction also supports fully validated canonical verification and development-memory sidecars. Their original bytes are preserved and referenced content is retained conservatively. Unknown entries, active locks, unsupported sidecars or recovery links, excluded paths, missing content, corrupt snapshots and exceeded limits stop compaction. The scan is capped at 100,000 entries, 32 MiB per file and 512 MiB total. The resulting copy contains private history and inherits the destination filesystem's access controls.

An interrupted copy keeps the existing history-import incomplete marker and cannot be opened as a history store. Inspect and remove that new directory manually after checking its location. The source is never deleted or replaced. This workflow does not free space until the operator separately decides what to do with the original. It cannot safely compact a live store. Path-based operations retain the documented concurrent filesystem mutation limitation.

On Linux, copy directory and file creation and marker removal use verified directory handles through `/proc/self/fd`. Windows and other platforms use checked paths and file identities. Concurrent hostile changes can still race path checks on those platforms. Archive preflight retains path-based checks on all platforms. Keep the source and destination parent private and free of other writers. Schema preflight rejects linked or oversized schema files before archive preparation.

## In-place quarantine and collection

The management CLI can quarantine unreferenced blobs from a closed store. It uses the same bounded, strict inventory as copy compaction under the recorder lease. Canonical verification, development-memory and generic agent report sidecars are supported when their complete records and evidence validate against the retained history. The operation takes the verification writer lock, the memory write lock and the generic report write lock, checks their identities throughout the operation, and preserves sidecar bytes. All sidecar hash references are retained conservatively. Unknown entries, unsupported recovery links or sidecars, busy locks, active sessions, missing referenced content, invalid metadata, unsupported links and exceeded bounds stop the operation. Close all older Parallax hosts and other writers first. These locks cannot coordinate older versions or external writers that bypass them.

The operator selects a new private quarantine directory on the same filesystem, outside the store. A preview binds the source inventory, policy, destination and file identities. Confirmation repeats the inventory under the lease. A durable journal is written before moving any blob. Interrupted operations can be recovered by restoring the journaled blobs, including after a partial move. Existing matching blobs are retained and conflicting files stop recovery. Quarantine retains the bytes until a separately previewed and confirmed purge. Purge rechecks the current store for references and verifies each quarantined blob before deletion. An interrupted purge can be resumed or remaining blobs restored; already purged bytes cannot be recovered from the quarantine. Keep a backup before purging.

No event, snapshot, sidecar or content hash is rewritten. The journal contains hashes and local paths, and the quarantine contains private source text. Restrict access to both. Filesystem operations retain the path-based concurrent mutation limitation. Directory synchronization depends on filesystem support. Sidecar records themselves are not pruned. A crash can leave maintenance locks behind. Close all Parallax hosts and CLI processes using the store before inspecting an abandoned lock. Remove only the confirmed abandoned empty `memory-v1/.write-lock` or `generic-agent-reports-v1/.write-lock` directory or the confirmed abandoned `verification/verification-v1.jsonl.lock` file, preserving all other files. Resume using the restore preview when a quarantine journal exists. Never remove a lock held by a live process.

The operations are `storage-quarantine-preview`, `storage-quarantine`, `storage-restore-preview`, `storage-restore`, `storage-purge-preview` and `storage-purge`. Each takes `--store`, `--workspace`, `--policy` and `--quarantine`. Non-preview operations also require `--confirm` from the corresponding preview. Use the same paths and policy for both steps.

Run the restore preview and restore operation against the original store and quarantine to recover an interrupted move. A crash before the journal is published cannot have moved any source blobs. In that case the new directory may contain only an incomplete journal temporary file. Inspect the directory and remove it manually after verifying its location. A completed purge leaves a small journal receipt. A restore after an interrupted purge reports the number of blobs no longer available in either location.
