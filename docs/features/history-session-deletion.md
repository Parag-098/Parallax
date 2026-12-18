# Closed session deletion

VS Code and the management CLI can remove selected closed file-history sessions from the current store. It requires an explicit preview token and a new backup directory outside the store. The backup contains the selected history and its referenced text. Keep it private. This operation leaves content-addressed blobs in the store, including blobs used only by deleted sessions. Separately preview and confirm storage garbage collection if those blobs should be removed.

## Scope and safety

- Stop recording in every Parallax window and stop older hosts or other writers before operating. The command acquires the current recorder, sidecar and catalog locks. It refuses active or abandoned locks.
- Individually stored memory notes with a verified event link are included when their session is selected. Unrelated event-linked notes are retained. The preview lists affected note IDs and omits note text. Notes are included in the private backup and restored only after their event links are validated.
- Generic agent reports with exact visible event links are removed with their selected session and restored from their original slots. Unlinked status reports and reports for other sessions remain. The preview lists affected observation IDs.
- Completed verification runs are eligible when they have an explicit session ID, single-root before and after links, and endpoint fingerprints matching the selected history. The preview lists affected run IDs. Associated evidence and links are removed with the run, while unrelated rows are preserved in their original order.
- Diagnostic observations are eligible when their explicit session IDs and timestamps match recorded sessions. The preview lists affected observation IDs. Unrelated diagnostic rows are preserved in their original order.
- Task and terminal runs and debug boundaries are eligible when their explicit session links and timestamps match recorded sessions. Unlinked task runs are retained. The preview lists affected run and observation IDs. Ambiguous, malformed or out-of-session activity stops deletion.
- Causal reports are eligible when their linked verification endpoints and investigation fingerprint match the recorded session. Directly linked notes are included when their report has a visible, validated path plan. The preview lists affected report and note IDs. Unlinked or unverifiable reports and unknown causal note references stop deletion.
- The private backup contains complete original verification files, including unrelated verification rows, to support exact recovery. Keep the backup private. Recovery accepts only the original or the deterministically filtered file and refuses changed files.
- Diagnostic backups also contain the complete original diagnostic file, including unrelated counts and timestamps. Diagnostic messages and paths are never stored in these observations.
- Activity backups can contain complete original task, terminal and debug sidecars, including unrelated metadata. Keep the backup private. Recovery accepts only the original or deterministically filtered sidecars, or missing files while the pending marker exists.
- Other sidecar records, unsupported indirect memory links, verification recovery links, incomplete or unlinked runs are unsupported. Provider boundary hashes and timestamps alone cannot establish ownership by a Parallax session. Unknown storage entries, excluded paths, incomplete history, excessive archive size, or missing content stop the operation.
- The selected sessions must be closed and exportable under the current inspection policy. At most 100 sessions and the existing archive limits apply. Linux and local Windows NTFS with protected storage directories are supported.
- Preview binds the selection, source inventory, policy and backup destination. Confirmation rechecks these values before creating the backup. The backup contains a validated portable archive and exact metadata objects. Deletion preserves content blobs and discards the rebuildable catalog index.
- A durable pending marker blocks ordinary history access during mutation. If interrupted, retain the backup, stop all hosts, inspect any abandoned locks, and use the restore preview and confirmation. Recovery accepts missing history files and identical files. Verification files may also match their filtered version, or be missing while the pending marker exists. Other changes are refused. A completed deletion can also be reversed using the retained backup.
- Verification, diagnostic, generic report and memory writers check the pending marker while holding their respective writer locks. Queued writers recheck their referenced sessions or evidence after acquiring the lock and reject deleted sessions.
- Task, terminal and debug writers also check the pending marker and revalidate linked sessions under their writer locks and before publication. Queued writes for deleted sessions are rejected.
- Causal report writes check the pending marker and linked session under the causal writer lock and before publication. Restore validates the backed-up reports and their note references against the archived history and verification before publishing them.
- A failed backup before the pending marker may leave an incomplete backup directory. It has not authorized deletion. Inspect it before manually removing it. A crash may leave maintenance locks requiring manual inspection after all writers stop.
- On Linux, recovery can remove an exact, verified publication link or an exact completed temporary file. A partial temporary file or any `.gc-removing-*` directory in the store, content, catalog or memory directory requires manual inspection. Stop all writers and retain the backup. Compare the stage's `intent.json`, `content` and any original entry against the journal and file identities before removing a confirmed duplicate link or empty stage. Preserve unexpected or changed data for investigation.

## VS Code

Run **Parallax: Delete Closed History Sessions** from the command palette. Stop recording in other windows and stop older hosts and CLI writers first. Select closed sessions, choose a new private backup directory outside the workspace and store, review the preview, and confirm. Recording in the current window remains stopped.

Run **Parallax: Restore Deleted History** to select a retained backup and preview recovery before confirming. The backup remains in place. Active or abandoned writer locks, policy changes, and unsupported storage state can prevent either operation.

## CLI

Use the management entry point with `storage-delete-preview`, `--store`, `--workspace`, `--policy`, `--backup`, and `--sessions` followed by a comma-separated list of session IDs. Repeat with `storage-delete` and `--confirm` set to the returned confirmation. To restore, use `storage-delete-restore-preview` with the store, workspace, policy and backup flags, then `storage-delete-restore` with the returned confirmation.

## Limits

This is a local maintenance workflow. Older versions can bypass the current locks and must be stopped. The backup itself retains sensitive history until the operator removes it. Physical secure erasure is outside scope. The existing separately confirmed garbage collection workflow handles unreferenced blobs.
