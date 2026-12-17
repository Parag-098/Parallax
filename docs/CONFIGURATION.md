# Configuration and Commands

Settings are contributed by the extension manifest in `package.json` and are owned by VS Code configuration.

## Settings

| Setting | Default | Valid range / behavior |
|---|---:|---|
| `parallax.recordingEnabled` | `true` | Enables recording when the workspace opens; can also be controlled with start/stop commands. |
| `parallax.snapshotIntervalMinutes` | `30` | Minimum 1 minute. |
| `parallax.excludePatterns` | See `package.json` (includes `.npmrc`) | Glob patterns applied to file capture and baseline inventory. |
| `parallax.secretDetectionEnabled` | `true` | Machine-scoped (User) privacy control. Skip likely credentials before capture and restore history writes. Workspace settings cannot override it. Heuristic patterns can miss secrets and can flag examples; disable only when the local privacy tradeoff is understood. |
| `parallax.contentQuotaMiB` | `0` | Machine-scoped content quota in MiB. Zero is unlimited; positive values use 16–16,384 MiB. Existing content is never automatically deleted. |
| `parallax.riskSignals.migrationSqlSeverity` | `warning` | Machine-scoped severity for bounded lexical migration SQL review. |
| `parallax.riskSignals.repairProfileIds` | `[]` | Profiles to inspect for consecutive exact verification failures. |
| `parallax.riskSignals.repeatedFailureSeverity` | `warning` | Machine-scoped severity for repeated failures. |
| `parallax.maxEventsPerSession` | `10000` | Minimum 100; retention waits for a safe reconstruction anchor. |
| `parallax.debounceMs` | `1000` | Minimum 0; coalesces file watcher notifications. |
| `parallax.verificationEnabled` | `false` | Machine-scoped opt-in; verification commands are never run automatically. |
| `parallax.verificationProfiles` | `[]` | Machine-scoped profiles; each specifies a direct executable, argument array, workspace-relative working directory, and timeout. |
| `parallax.blackBoxTaskCaptureEnabled` | `false` | Machine-scoped opt-in for supported VS Code task lifecycle metadata in trusted local workspaces. Task names and command details are never stored. |
| `parallax.blackBoxDiagnosticsCaptureEnabled` | `false` | Machine-scoped opt-in for bounded severity counts from changed eligible workspace URIs in trusted local workspaces. Paths and diagnostic content are never stored. |
| `parallax.blackBoxAgentCaptureEnabled` | `false` | Machine-scoped opt-in for the partial Codex turn-boundary pilot. Requires a trusted local single-root workspace and a user-installed Codex hook; only hashed session/turn references and observed boundary times are stored. |
| `parallax.riskSignals.massDeletionThreshold` | `10` | Machine-scoped number of distinct deleted paths needed for an advisory signal; valid range 2–500. |
| `parallax.riskSignals.largeChangeThreshold` | `40` | Machine-scoped number of distinct changed paths needed for an advisory signal; valid range 10–1,000. |
| `parallax.riskSignals.*Severity` | Rule-specific | Machine-scoped severity for each rule: `off`, `info`, `warning`, or `high`. Defaults: deletion `high`, large change `warning`, test removal `warning`, dependency change `info`, security-sensitive path `warning`, migration-like path `warning`, potential secret exposure `warning`. See the contributed setting names in `package.json`. |

Risk review is manual and read-only. It evaluates at most 2,000 of the selected session's latest retained events and reports when that bound is reached. The reverse page reader may parse newer rows again while seeking an earlier page, so the 2,000 bound is the number of distinct events analyzed, not an exact bound on raw JSONL parsing. Path/event signals do not inspect content. The separately configured secret-exposure rule reads verified text blobs only during this explicit command and only for paths allowed by current exclusions; it reports paths/event IDs, never values, and reads at most 500 unique blobs, 2 MiB per blob, and 32 MiB total. Reaching a content cap is reported as incomplete; missing, corrupt, or invalidly encoded content fails the review. Secret detection is heuristic and does not guarantee credential discovery. Distinct path counts are case-sensitive; filename, security-path, and migration-path patterns are case-insensitive. Other rules cover distinct-path deletions, large distinct-path changes, test-like path removal, dependency manifests/lockfiles, selected security-sensitive paths, and recognized migration-like paths. Migration signals do not assess migration contents or destructiveness. Evidence lists exact event IDs, sequences, operations, and paths, with at most 20 rows per signal.

Verification profiles are restricted to User/machine settings, require a trusted workspace, and require confirmation for every run. The command starts the configured executable with `shell:false`; it does not interpret shell strings. The process inherits the extension host's environment and can access local files, so review the profile before approving a run. Parallax discards command output and does not persist the executable path, raw arguments, or environment values. Use a non-secret profile ID because that identifier is retained with each result.

Example User settings:

```json
{
  "parallax.verificationEnabled": true,
  "parallax.verificationProfiles": [
    {
      "id": "typecheck",
      "label": "TypeScript type check",
      "program": "node",
      "args": ["./node_modules/typescript/bin/tsc", "--noEmit"],
      "cwd": ".",
      "timeoutMs": 120000
    }
  ]
}
```

## Commands

- **Parallax: Start Recording** — starts a recording session for the current workspace.
- **Parallax: Stop Recording** — stops adding new activity to the active session.
- **Parallax: Open Timeline** — focuses the Parallax History view.
- **Parallax: Create Checkpoint** — asks for a name and records a checkpoint when recording is active.
- **Parallax: Run Verification Profile** — choose and explicitly confirm a configured direct executable; results are bound to before/after file-state fingerprints.
- **Parallax: Show Verification History** — inspect local profile results, state relation, and interruption status.
- **Parallax: Locate Last Known Working State** — choose the latest complete passing endpoint for a profile and compare its bounded fingerprint with the current workspace. For a linked, complete single-root endpoint, choose to open a bounded copy in a new VS Code window. For stale state, review changed path names or preview and explicitly confirm recovery through the existing restore journal. The copy is editable and is not a sandbox; no verification profile runs automatically. Close its window before using the cleanup command. Missing or invalid links retain fingerprint-only status.
- **Parallax: Clean Up Isolated Last Known Working State** — after closing the separate preview window, explicitly confirm removal of the tracked temporary copy. Parallax validates the generated temp path and marker before deleting it.
- **Parallax: Show Task Activity History** — inspect coarse categories, times, available process outcomes, and session references for tasks observed while capture was enabled. It does not show task names, commands, or output.
- **Parallax: Copy Codex Hook Setup** — after a consent prompt, copy a snippet for `UserPromptSubmit`, `Stop`, and `Interrupt` into the user's Codex `hooks.json`. Parallax does not edit Codex files. Review and trust the exact hook in Codex, ensure Node is on its `PATH`, and remove the three definitions manually to uninstall. Capture is limited to one trusted local workspace root; prompts, outputs, tool payloads, transcript paths, and raw workspace paths are omitted. This is a fixture-backed pilot; a real Codex session has not verified compatibility, so it is not a supported provider integration.
- **Parallax: Recover Interrupted Workspace Restore** — review a validated local restore journal, preview its affected files, then explicitly complete or roll back the interrupted operation. Any path that no longer matches either journaled endpoint blocks recovery; Parallax does not overwrite that concurrent edit.
- **Parallax: Search History** — search locally recorded paths, event types, checkpoint names, and session metadata, then focus a result in the timeline. Query terms can use `path:`, `kind:`/`type:`, `session:`, `checkpoint:`, `after:`, and `before:`; quote values with spaces. Results use a bounded recent-history scan and indicate when older history may be omitted. File contents are not searched.
- **Parallax: Search Historical Content** — search literal text in recorded, SHA-256-verified file versions and open a result in the read-only historical editor. Text terms are ANDed; `path:`, `kind:`/`type:`, `session:`, `after:`, and `before:` are supported. It searches the newest 100 matching sessions and at most 25,000 event sequence slots, 500 unique blobs, 2 MiB per blob, 32 MiB total, and 200 results. Exclusions apply before blob reads; missing, corrupt, invalid-UTF-8, oversized content, and reached limits make results incomplete. Original baseline snapshots are searched within a bounded budget. Pruned or unavailable events remain outside coverage.
- **Parallax: Search Historical Symbol** — enter one exact, case-sensitive declared name in the viewed/active session. It checks at most 2,000 recent events, 500 unique content hashes / 32 MiB total, 512 KiB per file, and 200 results. A serial worker has a 96 MiB old-generation heap limit and hard 3-second per-file timeout; the 30-second search work budget is checked between bounded local reads and parser operations, so an in-flight storage read is not preempted. Current exclusions and a likely-credential heuristic apply before parsing; selecting a hit opens the exact read-only historical version at its declaration line. Unsupported languages/forms, syntax diagnostics, bad blobs, and reached caps are reported as incomplete coverage. Results are syntactic evidence, not semantic identity; source and symbol data are not persisted.
- **Parallax: Review Session Risk Signals** — review deterministic, advisory path/event patterns in the currently viewed session or active session. The read-only command evaluates at most 2,000 recent retained events, cites exact event evidence, and does not run commands or edit files. No match is not an overall safety assessment.

Additional workflows include **Parallax: Investigate Failed Verification**, **Parallax: Analyze Historical Change Impact**, **Parallax: Explore Structural Symbol History**, **Parallax: Create Experiment Workspace**, and **Parallax: Manage Experiment Workspaces**. The investigation view can run an isolated experiment on a supported local Linux host with the configured delegated cgroup. See [Causal Rewind](features/causal-rewind.md) for prerequisites and limits.

**Parallax: Summarize Development Session** and **Parallax: Summarize Development Day** produce bounded summaries of recorded activity. Machine-scoped `parallax.automaticCheckpointTriggers` selects optional automatic triggers from `before-recovery`, `after-recovery`, `before-experiment`, and `interval`. It defaults to an empty list. The interval uses `parallax.checkpointIntervalMinutes`.

For optional local AI explanations, set the machine-scoped `parallax.localAiModel` to an installed Ollama GGUF model. `parallax.localAiPort` defaults to 11434. **Parallax: Explain Development Session with Local AI** previews the exact aggregate observations and asks for consent. Remote extension hosts are refused. See [Local AI](features/optional-ai-intelligence.md).

Arbitrary VS Code test runs and per-test identifiers remain unsupported. The read-only CLI and optional stdio MCP server are standalone tools; see [Local inspection](LOCAL_INSPECTION.md).

## Exclusion guidance

Add project-specific patterns for generated data, credentials, customer data, or large files. Exclusions reduce exposure but cannot guarantee that secrets are never recorded. See `PRIVACY.md` for capture boundaries and size limits.
