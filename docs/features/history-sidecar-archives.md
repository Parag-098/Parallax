# Optional history sidecar archives

The file-history archive remains version 1. The optional version 2 envelope contains that unchanged archive and explicitly selected verification and development-memory sidecars. Version 3 adds separately selected verification evidence. Version 4 adds [portable causal reports](causal-report-archives.md). Version 5 adds [opt-in task evidence for linked notes](task-note-archives.md). Earlier versions remain readable. The file-only commands and readers continue to use version 1.

## Scope and privacy

Export requires a complete, closed, policy-visible file history. Select verification, memory, or both. Verification includes recorded run metadata, workspace fingerprints, optional profile fingerprints and linked endpoint records. It excludes commands, environment values and process output. Memory includes the full text and decision details of notes whose evidence is present in the archive. A verification-linked note is omitted when verification is not selected. Unavailable or private notes and unlinked verification runs are counted as omitted. Review the preview carefully before sharing, since credential detection is heuristic and user-authored notes can contain private information.

Select verification evidence separately alongside verification to include optional host fingerprints, hashed Jest test identities and statuses, and observed mutation counts. Test identity hashes can be guessed from known names. Evidence is linked to completed runs and excludes raw test names, paths and output. Version 2 exports omit this evidence. Selective recovery associations are also omitted.

Task-linked development notes are omitted and counted as omitted memory unless task evidence is selected. Only completed tasks referenced by included notes are exported.

The envelope is limited to 32 MiB, 5,000 verification entries, 10,000 endpoint links, 8 MiB of verification data and 500 notes. Invalid references, mismatched workspaces, unsupported fields or exceeded limits fail validation. Historical verification observations do not establish the current state or prove that a file change caused a failure.

## CLI

Use the history archive CLI with the same absolute store, workspace and policy arguments as the file-only commands.

~~~text
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include verification,memory
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include verification,verification-evidence
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include verification,causal
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include memory,task-evidence
sidecar-export --store STORE --workspace ID --policy POLICY --include verification,memory --output NEW_FILE --confirm PREVIEW_DIGEST
sidecar-inspect --store STORE --workspace ID --policy POLICY --archive FILE
sidecar-import-preview --store STORE --workspace ID --policy POLICY --archive FILE --output NEW_DIRECTORY
sidecar-import --store STORE --workspace ID --policy POLICY --archive FILE --output NEW_DIRECTORY --confirm PREVIEW_CONFIRMATION
~~~

The include list may contain verification or memory alone. Verification evidence and causal reports require verification. Task evidence requires memory. The preview lists the selected verification records, links, optional evidence and memory text. Export recomputes the archive and requires the matching digest. A changed source can require a new preview. Import writes only to a new isolated directory. The existing incomplete-import marker remains until the history and sidecars pass validation. Cancellation or failure can leave a marked directory for inspection. Use a private parent directory because pathname operations can race with other local processes.

Sidecar reads are individually bounded and validated. They do not form one atomic snapshot across independent sidecar writers. References must resolve against the exported history, and a changed source requires another preview if it changes the exported bytes. The digest identifies reviewed bytes and does not authenticate their origin. No data is uploaded.
