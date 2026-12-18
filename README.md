# Parallax

**Supported release platforms** — Windows, Linux and WSL2 within the documented test scope. macOS is outside this release scope and remains unverified.

![Parallax history in the native VS Code dark theme](docs/images/native-accepted-dark.png)

*Installed extension in a disposable Windows VS Code workspace. See the [showcase](SHOWCASE.md) for more views and the [benchmark results](docs/benchmarks/workspaces.md) for measured performance.*

Start with the [first-session guide](GETTING_STARTED.md) for installation, recording controls and safe recovery.

Parallax is a local-first VS Code extension for inspecting text-file development history. History stays under VS Code global extension storage, isolated by a hash of the workspace roots. The extension has no telemetry or cloud service.

**Product vision:** Record development history, investigate regressions and recover selected changes. Parallax supports text-file and Git history, verification, a unified activity view, guarded multi-file recovery, historical search and managed experiment workspaces. Causal Rewind supports restricted Linux execution and an opt-in Windows-to-WSL provider with additional isolation prerequisites. See the [release acceptance record](RELEASE_ACCEPTANCE.md) for verified scope and remaining gates.

Local tools: [read-only CLI and MCP inspection](docs/LOCAL_INSPECTION.md), [generic agent reports](docs/features/generic-agent-reporting.md), and [mutation attribution](docs/features/mutation-attribution.md).

Agent setup and verification limits are listed in the [integration review](docs/research/agent-integration-release-review.md). See [final status](FINAL_STATUS.md) for release gates and hosted verification.

Try the [regression and recovery walkthrough](docs/demos/regression-workflow.md) with `npm run demo:regression` after building. The optional isolated experiment requires a supported Linux environment and a delegated cgroup.

## License

Parallax is licensed under the MIT License.
See the [LICENSE](LICENSE) file for details.

The bundled TypeScript 5.9.3 syntax parser is Apache-2.0. Its license and upstream third-party notices are included in the VSIX under `node_modules/typescript/`.

## Implemented workflows

- Start and stop recording from commands or the sidebar.
- Capture text file creation, modification, deletion, saves, renames, and supported Git activity.
- Inspect and switch between persisted sessions without changing the active recording session.
- Navigate named checkpoints and move through a session timeline.
- Reconstruct historical text using verified content-addressed blobs, sparse sequence indexes, and the nearest valid snapshot. Indexed reads are bounded to 64 MiB and 100,000 events per operation.
- Compare two historical points using actual reconstructed content and line statistics.
- Inventory eligible existing UTF-8 text files at session start (up to 5,000 files / 64 MiB total, 10 MiB per file; scanning stops after 50,000 directory entries) and fingerprint them into a baseline snapshot. A complete baseline enables preview and confirmation of historical workspace restoration, including pre-existing files and later creates, deletes, and renames. Restore reports unavailable text paths from the bounded omission list, checks conflicts before writes, captures current contents, and attempts rollback if an apply fails.
- Choose historical text hunks or review a multi-file selective recovery. The three-way planner preserves disjoint later edits, refuses conflicts and journals confirmed writes. The multi-file workflow supports up to 32 files and 2 MiB per file.
- Capture multiple workspace roots with stable root prefixes and isolated workspace storage.
- Reconfigure workspace storage, session, watchers, and Git observers when workspace roots change. A saved `.code-workspace` integration test exercises adding/removing roots, switching roots, final-root removal, and capture/disposal behavior. A changed root set receives a different history identity; histories are preserved under each identity and are not automatically merged. One live recording owner per workspace is coordinated with a local lease; appends verify lock ownership and stale same-machine process locks can be reclaimed.
- Load timeline events in 100-event pages. Historical inspection and comparison seek through a sparse event index from the nearest valid snapshot. Full workspace restoration is capped by the reconstruction range safety limits.
- Use a responsive, VS Code theme-aware timeline with keyboard replay, event details, line-aligned historical comparisons, and a read-only historical editor that keeps VS Code syntax services.
- Search locally recorded event paths/types, checkpoint names, and session metadata with **Parallax: Search History**, then focus a selected result in the matching session timeline. Metadata search never reads stored source contents. It traverses up to 5,000 sessions and checkpoints, scans up to 25,000 event positions, and marks incomplete results when a limit is reached.
- Search earlier recorded file versions, including deleted text, with **Parallax: Search Historical Content**. Exclusions are checked before bounded SHA-256-verified blob reads, and results open in the read-only historical editor.
- Find an exact declared name in the viewed or active session with **Parallax: Search Historical Symbol**. Bounded TypeScript, JavaScript and Python parsing runs in a worker; results include exact event/hash/location evidence and open the read-only historical editor.
- Explore structural symbol history and bounded relative-import impact analysis for supported TypeScript/JavaScript files. Historical checker bindings provide evidence for continuity and rename candidates, including bounded direct imports and configured path aliases across independently configured projects.
- Investigate a failed verification from Development activity. On supported Linux x86-64 hosts with Bubblewrap and delegated cgroup v2, or local Windows with an explicitly configured WSL distribution and delegated systemd user scope, a confirmed isolated experiment can identify a repeatable file or text-hunk set and offer a selective recovery preview. Unsupported hosts fail closed.
- Create named experiment copies from verified endpoints. Manage, compare, archive and selectively merge their text changes from the source workspace. Manual copies are editable directories and do not provide execution isolation.
- Summarize recorded sessions or local calendar days. Optional automatic checkpoint triggers and local AI explanations are disabled by default.
- Open Parallax settings directly from the sidebar; settings remain owned by VS Code configuration.
- Run a manually selected and confirmed verification profile from a direct executable and argument array. Parallax stores outcome metadata and eligible-file fingerprints. Optional settings add hashed Jest test IDs, extension-host fingerprints and counts of observed workspace changes. Command arguments, environment values and output are discarded.
- Locate the latest complete passing endpoint state for each verification profile and compare its fingerprint with the current eligible-file manifest. When a complete single-root history link is available, inspect bounded changed-path names, open a marked editable copy, or preview and confirm guarded recovery.
- Optionally record coarse VS Code task start/end metadata and inspect it with **Parallax: Show Task Activity History**. The machine-scoped setting is off by default; the sidecar stores only an allowlisted task category, timing, outcome, available exit code, workspace hash, and optional session ID.
- Enable `parallax.blackBoxDebugCaptureEnabled` in User settings to record trusted workspace debug start and termination boundaries. **Parallax: Show Debug Activity History** displays the local observations. Debug names, configurations, variables and output are excluded.
- The timeline can show up to 100 task summaries linked to its selected session, filter them by category and outcome, and link to up to three loaded file/Git events inside a completed task window. Time overlap does not establish causation; tasks without a linked session remain available through task history.
- Optionally capture bounded diagnostic severity counts for changed eligible workspace URIs using VS Code's public diagnostics API. The machine-scoped setting is off by default; paths, messages, sources, codes, ranges, related information, and contents are never stored. The timeline shows up to 100 exact-session observations with local severity filtering; zero counts do not establish that workspace diagnostics are resolved.
- Optionally enable the partial Codex turn-boundary pilot with **Parallax: Copy Codex Hook Setup**. After a consent prompt, Parallax copies a user-reviewed snippet for three Codex lifecycle events; the user installs and trusts the hooks manually. Only hashed turn correlation keys and locally observed boundary times are stored in a separate bounded sidecar. Prompts, responses, tool data, transcript paths, and raw workspace paths are omitted. An offline Codex 0.169.0 exercise verified start, stop, interrupt and declined-permission behavior within the tested fixtures.

The built-in Git extension's public API reports commits and checkouts explicitly; Parallax also records ambiguous HEAD changes as `git-head`. A HEAD transition alone is not proof of a commit operation.

## Current limits

Inventory is a bounded scan of eligible UTF-8 text files; binary, excluded, oversized, inaccessible, and over-limit files are not included. A baseline that hits scan errors or limits is marked incomplete and cannot be used for full-workspace restoration. Files created while recording is stopped or otherwise unobserved remain outside history. Selected-hunk recovery is limited to eligible current files up to 2 MiB, 256 patch hunks, and a two-second diff calculation; the hunk picker is textual and single-file. The separate multi-file planner supports bounded three-way recovery with a journal and conflict checks. Restore rejects symlinks and uses anchored directory operations on Linux and local Windows NTFS. Linux still permits a same-user process to move a pinned directory or modify an accessible inode. See [ADR 0009](docs/architecture/decisions/0009-anchored-workspace-restore.md). Capture and inventory reject static symlinks, open canonical paths, use O_NOFOLLOW where available, and recheck resolved targets; Windows and Node path APIs cannot eliminate every concurrent filesystem swap race. The schema marker is migrated atomically from unversioned/legacy storage; it does not transform historic event records. Indexed reconstruction fails safely if its event range exceeds 64 MiB or 100,000 events. Root changes have been exercised in a saved multi-root Extension Development Host workspace; histories remain isolated by root-set identity and are not automatically merged when roots change.

Verification fingerprints cover the bounded eligible text manifest. Optional configured Jest reports provide hashed test IDs and statuses, and optional environment evidence fingerprints the extension host OS and Node version. Optional change notifications can reveal activity between matching endpoints. Notification silence cannot establish an unchanged workspace. Arbitrary VS Code Testing API runs and process output remain unsupported. Verification profiles run only in trusted local workspaces, after confirmation, and inherit the extension host environment. Task and diagnostic activity are limited to public VS Code events observed while Parallax is active in a trusted local workspace with their separate opt-in settings enabled. Task names, definitions, commands, arguments, process IDs, output, paths, and file content are omitted. Diagnostic paths and diagnostic fields other than severity counts are omitted; each observation samples changed eligible URIs and is not a workspace-wide resolution report. The Codex pilot records only turn boundaries when its machine-scoped setting is enabled and a user-installed hook is trusted. Offline start, stop, interrupt and declined-permission behavior were verified on Windows within the tested fixtures.

**Parallax: Search History** is metadata-only: it scans at most 25,000 sequence slots, reads up to 1,000 session and checkpoint records from a checksummed catalog head, retains at most 5,000 results, and reveals 200 results per page. Legacy backfill opens at most 32 source records per call; migration and overflow are reported as incomplete. A separate **Parallax: Search Historical Content** command searches retained, event-linked UTF-8 text blobs with SHA-256 verification and current exclusions. It reads up to 1,000 session metadata records, then processes at most 100 matching sessions, 25,000 event positions, 500 blobs, 2 MiB per blob, 32 MiB total, and 200 results. Original baseline snapshots are searched within bounds. Pruned events remain unavailable. Latest warm-cache fixtures measured 177.84 ms p95 for metadata search and 256.97 ms p95 for content search on 25,000 event positions. Content search can discover sessions beyond the catalog head within its work limits. Flat-directory migration discovery cost, checkpoint-retention enumeration bounds, cold storage, and manual accessibility review remain open. The [headless webview harness](docs/WEBVIEW_ACCEPTANCE.md) checks simulated themes and keyboard interactions. Virtual workspace restore is unavailable. Binary content is not recorded. The Codex turn-boundary pilot has been verified with real offline delivery within the documented fixtures. Causal Rewind requires a documented isolated provider. Terminal capture and local AI are opt-in. Cloud sync remains out of scope.

**Parallax: Search Historical Symbol** searches bounded recorded TypeScript, JavaScript and Python declarations, including the verified original baseline of the viewed session. Results link to historical content and apply current exclusions. The worker limits file size and memory, with a 15-second startup deadline and a 3-second per-file deadline after readiness. A cooperative search budget bounds work between operations. Unsupported syntax and missing history make coverage incomplete. **Parallax: Compare Declaration Move Candidates** compares 2–12 selected TypeScript or JavaScript files for matching top-level declarations. Matches are syntactic candidates with linked evidence and explicit ambiguity. They do not establish semantic identity. Selective recovery offers bounded syntax-based hunk grouping with a textual fallback. Parser results are never persisted.

For closed file-history-only stores, [storage maintenance](docs/features/content-storage-audit.md) supports previewed quarantine, restoration and separately confirmed purging of unreferenced blobs. Close other writers and retain a backup before purging.

Development notes can link to validated historical files and checkpoints. The local CLI also supports preview-confirmed additive merging of closed histories into a stopped store, with journaled recovery. The extension and CLI can also export selected closed sessions after reviewing their included paths and metadata. Sidecars are excluded. Confirmed [closed-session deletion](docs/features/history-session-deletion.md) retains a private backup and leaves content blobs for separate collection. It can include validated event-linked notes and exact completed verification runs. The backup may contain unrelated verification metadata. See [file history archives](docs/features/file-history-archives.md) for the commands and limitations.

## Local storage

Data is written beneath `ExtensionContext.globalStorageUri/<workspace-hash>/`:

- `session-<id>.json`: independent session metadata.
- `events-<id>.jsonl`: ordered events.
- `events-<id>.idx`: regenerable sparse event sequence/byte-offset index (one entry per 64 events).
- `content/<sha256>`: deduplicated UTF-8 text blobs.
- `checkpoint-<id>.json`: named history positions.
- `catalog-v1/state.json`: checksummed, rebuildable timestamp/ID heads for bounded session/checkpoint listing; source JSON remains authoritative.
- `snapshot-<session>-<sequence>.json`: fingerprinted path-to-content-reference manifests.
- `verification/verification-v1.jsonl`: bounded profile start/completion records and before/after eligible-file fingerprints, when verification capture is enabled.
- `black-box/task-events-v1.jsonl`: bounded opt-in task start/completion metadata; it contains no task names or command data.

Snapshots may carry `inventoryComplete`, up to 500 unsupported/symlinked relative paths, and an omission-truncated flag. Excluded paths are not persisted in this list.

Event writes are serialized within an extension host. A local `recorder.lock` lease prevents simultaneous recording sessions for one workspace; windows can browse while another window records. Appends verify the owning token, and stale same-host process locks are reclaimed. Incomplete final JSONL records are repaired before the next append; malformed interior records fail reads. Retention creates snapshot anchors before pruning events, and checkpoint snapshots are preserved. Content blobs are not garbage collected. Storage schema metadata is upgraded atomically without rewriting v1 event/content records. Timeline pages read backward from the JSONL tail; the sparse index is rebuilt by streaming old event files when needed.

Review exclusions before recording sensitive projects. Exclusions reduce recording exposure but cannot guarantee that secrets are never captured.

## Build and run

Requirements: Node.js `^20.19.0 || >=22.12.0` for development/test commands (matching the locked Mocha toolchain), VS Code 1.85+, and npm. The packaged extension runtime remains governed by the VS Code engine compatibility above.

```sh
npm install
npm run build
npm test
npm run test:integration
```

To install a local build, run `npm run package`, then use VS Code's **Install from VSIX...** command on the generated `.vsix` file. This project does not publish automatically.

Press **F5** to launch the Extension Development Host, open a project folder, then select the Parallax Activity Bar view. `npm run test:integration` launches the official VS Code test host on an isolated workspace. `npm test` includes core and browser-DOM webview interaction tests. Run `npm run package` to create a VSIX. The project is licensed under the MIT License; see [LICENSE](LICENSE).

For a packaged-extension host probe after installing the VSIX into an isolated extension directory, set `PARALLAX_INSTALLED_EXTENSION`, `PARALLAX_INSTALL_PROFILE`, and optionally `VSCODE_EXECUTABLE`, then run `npm run test:package-host`. The latest isolated local candidate passed this probe on Windows with VS Code 1.150.0, including the npm credential watcher and save regression; the source Extension Host integration also verifies historical-content navigation and selective-hunk preview, decline, apply, race, exclusion-change, symlink, bounded-read, and event-append retry handling. Core tests cover accurate destination lines in partial previews. The packaged-host suite skips picker-driven flows because its API stubs run in a separate extension context. Linux packaged-host and native Windows theme checks passed in the recorded local runs. Manual screen-reader review remains open. The [headless webview harness](docs/WEBVIEW_ACCEPTANCE.md) checks simulated light, dark, and high-contrast layouts at two widths. Browser-DOM tests cover timeline, compare, replay, checkpoint, restore-preview, selected-hunk, and search-result focus requests.

## Settings

| Setting | Default | Purpose |
|---|---:|---|
| `parallax.recordingEnabled` | `true` | Automatically record when a workspace opens. |
| `parallax.snapshotIntervalMinutes` | `30` | Periodic reconstruction snapshot interval. |
| `parallax.excludePatterns` | See `package.json` | Glob exclusions. |
| `parallax.secretDetectionEnabled` | `true` | Machine-scoped privacy control. Skip likely credentials before capture, snapshots, restore previews, and restore-history writes. Heuristic and user-controlled. |
| `parallax.contentQuotaMiB` | `0` | Machine-scoped content quota in MiB. Zero is unlimited; positive values use 16–16,384 MiB. Existing content is never automatically deleted. |
| `parallax.maxEventsPerSession` | `10000` | Target event retention bound; pruning waits for a safe snapshot anchor. |
| `parallax.debounceMs` | `1000` | File watcher debounce interval. |
| `parallax.verificationEnabled` | `false` | Machine-scoped opt-in for manually confirmed verification profiles. |
| `parallax.verificationProfiles` | `[]` | Machine-scoped direct executables and argument arrays; use a non-secret profile ID. See [configuration](docs/CONFIGURATION.md). |
| `parallax.blackBoxTaskCaptureEnabled` | `false` | Machine-scoped opt-in for coarse task lifecycle metadata in trusted local workspaces. |
| `parallax.blackBoxDiagnosticsCaptureEnabled` | `false` | Machine-scoped opt-in for bounded diagnostic severity counts from changed eligible workspace URIs. |
| `parallax.riskSignals.*` | Rule defaults | Machine-scoped thresholds and severities for manual session risk review, including a bounded local credential-pattern scan and a path-only migration heuristic. |

See [architecture](https://github.com/Parag-098/Parallax/blob/main/ARCHITECTURE.md), the [feature status index](https://github.com/Parag-098/Parallax/blob/main/docs/features/README.md), and [independent review protocol](https://github.com/Parag-098/Parallax/blob/main/docs/review/INDEPENDENT_REVIEWER.md) for design details and verification policy. Causal Rewind uses the documented Linux or opt-in Windows-to-WSL provider and remains partially verified. See the feature specification for its prerequisites.

See [contributing](https://github.com/Parag-098/Parallax/blob/main/CONTRIBUTING.md), [security](https://github.com/Parag-098/Parallax/blob/main/SECURITY.md), [code of conduct](https://github.com/Parag-098/Parallax/blob/main/CODE_OF_CONDUCT.md), [privacy](https://github.com/Parag-098/Parallax/blob/main/docs/PRIVACY.md), [configuration](https://github.com/Parag-098/Parallax/blob/main/docs/CONFIGURATION.md), [troubleshooting](https://github.com/Parag-098/Parallax/blob/main/docs/TROUBLESHOOTING.md), [release procedure](https://github.com/Parag-098/Parallax/blob/main/docs/RELEASING.md), [known limitations](https://github.com/Parag-098/Parallax/blob/main/KNOWN_LIMITATIONS.md), and [showcase draft](https://github.com/Parag-098/Parallax/blob/main/SHOWCASE.md). Feature statuses remain indexed in the repository.
