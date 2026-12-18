# Optional history sidecar archives

The file-history archive remains version 1. The optional version 2 envelope contains that unchanged archive and explicitly selected verification and development-memory sidecars. Version 3 adds separately selected verification evidence. Version 4 adds [portable causal reports](causal-report-archives.md). Version 5 adds [opt-in task evidence for linked notes](task-note-archives.md). Version 6 adds opt-in terminal and debug evidence for linked notes. Version 7 adds opt-in, explicitly event-linked generic agent reports. Earlier versions remain readable. The file-only commands and readers continue to use version 1.

## Scope and privacy

Export requires a complete, closed, policy-visible file history. Select verification, memory, or both. Verification includes recorded run metadata, workspace fingerprints, optional profile fingerprints and linked endpoint records. It excludes commands, environment values and process output. Memory includes the full text and decision details of notes whose evidence is present in the archive. A verification-linked note is omitted when verification is not selected. Unavailable or private notes and unlinked verification runs are counted as omitted. Review the preview carefully before sharing, since credential detection is heuristic and user-authored notes can contain private information.

Select verification evidence separately alongside verification to include optional host fingerprints, hashed Jest test identities and statuses, and observed mutation counts. Test identity hashes can be guessed from known names. Evidence is linked to completed runs and excludes raw test names, paths and output. Version 2 exports omit this evidence. Selective recovery associations are also omitted.

Task-linked development notes are omitted and counted as omitted memory unless task evidence is selected. Only completed tasks referenced by included notes are exported.

Terminal and debug notes require the separate activity-evidence selection alongside memory. Only completed terminal runs and referenced debug boundaries with their matching starts are included. The records contain identifiers, timestamps, phases and optional terminal exit codes. Commands, output and debugger configuration are excluded. Each activity sidecar is limited to 1,000 records and 4 MiB. Invalid, missing or out-of-session evidence causes the linked notes to be omitted. Import rejects unlinked, duplicate, foreign and malformed records. No recorded activity is executed.

Generic agent reports require a separate opt-in. Only change reports whose session, sequence, event ID and path match the visible archived file event are included. Status-only reports and reports outside the exported history are omitted and counted. Each record is limited to 1 KiB, with at most 2,000 records. Agent labels and relative paths are included, so review them before sharing. A report is an agent statement and does not establish authorship or causation. Import rejects duplicate, unlinked and malformed reports.

The envelope is limited to 32 MiB, 5,000 verification entries, 10,000 endpoint links, 8 MiB of verification data and 500 notes. Invalid references, mismatched workspaces, unsupported fields or exceeded limits fail validation. Historical verification observations do not establish the current state or prove that a file change caused a failure.

## CLI

Use the history archive CLI with the same absolute store, workspace and policy arguments as the file-only commands.

~~~text
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include verification,memory
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include verification,verification-evidence
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include verification,causal
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include memory,task-evidence
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include memory,activity-evidence
sidecar-export-preview --store STORE --workspace ID --policy POLICY --include generic-agent-reports
sidecar-export --store STORE --workspace ID --policy POLICY --include verification,memory --output NEW_FILE --confirm PREVIEW_DIGEST
sidecar-inspect --store STORE --workspace ID --policy POLICY --archive FILE
sidecar-import-preview --store STORE --workspace ID --policy POLICY --archive FILE --output NEW_DIRECTORY
sidecar-import --store STORE --workspace ID --policy POLICY --archive FILE --output NEW_DIRECTORY --confirm PREVIEW_CONFIRMATION
~~~

The include list may contain verification, memory or generic-agent-reports alone. Verification evidence and causal reports require verification. Task and activity evidence require memory. The preview lists selected sidecars and omission counts. Export recomputes the archive and requires the matching digest. A changed source can require a new preview. Import writes only to a new isolated directory. The existing incomplete-import marker remains until the history and sidecars pass validation. Cancellation or failure can leave a marked directory for inspection. Use a private parent directory because pathname operations can race with other local processes.

Closed-session deletion removes only generic reports explicitly linked to the selected sessions. It preserves other reports and retains the selected original slots in the private recovery backup. Restore validates the links again and refuses to overwrite changed slots. The generic report writer lock participates in the maintenance fence. Stop writers and inspect an abandoned lock before manual recovery.

## Windows and WSL round-trip check

On Windows with Ubuntu WSL and an installed VS Code Server Node 22 or newer, run
`npm run compile-tests` followed by `node scripts/sidecar-cross-platform-acceptance.cjs`.
The script requires an NTFS temporary directory and an ext4 Ubuntu home. It uses
the existing server Node runtime without downloading software. It creates and
removes isolated directories on both filesystems and copies only synthetic
archives between them.

The 2026-12-19 run used Windows Node 24.16.0 and Linux Node 22.21.1. It seeded
independent histories on each platform, exported and imported each in both
directions, and checked four imported stores against the original record
fingerprints. Checks include Unicode paths, CRLF and LF content, session events,
baseline hashes, verification entries and links, verification evidence, linked
terminal and debug boundaries, and linked memory notes. Six stricter-policy export or inspection attempts were
rejected. The check covers the selected sidecars and fixture, including their
return trips. It does not cover every sidecar type or arbitrary filesystem
configurations.

Sidecar reads are individually bounded and validated. They do not form one atomic snapshot across independent sidecar writers. References must resolve against the exported history, and a changed source requires another preview if it changes the exported bytes. The digest identifies reviewed bytes and does not authenticate their origin. No data is uploaded.
