# Feature: Verification Recorder

## Real historical-copy window acceptance

The separate `scripts/lkw-window-acceptance.cjs` harness opens a real second
VS Code window using an isolated user-data directory, extensions directory,
temporary workspace and temporary directory. It loads the built source
extension with a test-only driver. No VSIX is packaged. The driver runs a
safe Node verification profile in the origin workspace, opens the verified
historical copy through the production locator, and checks the target marker,
file content and recording refusal. It edits only the disposable copy. The
harness checks that history and verification records remain unchanged, closes
the target window, runs the production cleanup command from the origin and
checks that the tracked copy was removed. The test uses a loopback debugging
port to verify the two-window and one-window transitions.

This passed on Windows with VS Code 1.150.0. Build the extension and set
`PARALLAX_VSCODE_EXECUTABLE` to the absolute path of the VS Code executable
before running the harness. For example, in PowerShell

```powershell
npm run build:extension
$env:PARALLAX_VSCODE_EXECUTABLE = 'C:\Program Files\Microsoft VS Code\Code.exe'
node scripts/lkw-window-acceptance.cjs
```

The harness requires a graphical VS Code environment and Node.js. It uses
test-only UI responses for confirmation and does not validate manual dialog
interaction or other operating systems.

## Multi-root working-state comparison and recovery

The locator compares complete linked passing endpoints across up to 64 local workspace roots. Root namespaces use the same URI hashes as recording and inventory. A link must match the current root count, session, workspace and recorded fingerprint. Missing links, unknown namespaces, collisions, incomplete history and changed exclusions suppress path details or recovery. The isolated copy command remains limited to one root.

Recovery uses the existing grouped preview, confirmation, pre-state capture and journal. Before reading historical content, it checks the original bounded event prefix and baseline, verifies the endpoint fingerprint, and rejects visible files whose rename lineage crossed an excluded path. The lineage check requires at most 5,000 events and files. The recovery preview also bounds subsequent events to 5,000. Unrecorded and excluded files remain untouched. Multi-root recovery requires trusted local roots and active recording. Paths are resolved to their current root by the recorded namespace and revalidated before writes.

Excluded names appear in the preview only when authenticated by the full recorded fingerprint. Names with control or formatting characters, likely credentials, or excessive length are withheld. The displayed names have an 8 KiB UTF-8 budget and a 500-name limit. The preview reports the number withheld without exposing their names or reading their content.

The focused locator tests cover root identity, mismatched links and namespace boundaries, and excluded rename origins. Interactive multi-root Extension Host recovery and platform-specific filesystem behavior remain unverified.

- **Status:** Partial.
- **Related architecture:** [Verification records and Causal Rewind](../../ARCHITECTURE.md#12-verification-records-and-causal-rewind)

## Node JUnit compatibility

The configured JUnit reader also accepts test cases directly inside the root
`testsuites` element, as emitted by Node's built-in JUnit reporter for top-level
tests. These cases use a distinct root identity namespace and bind the reported
file identifier when supplied. A changed file identifier changes the test ID.
Duplicate identities,
missing names, malformed XML and oversized reports remain incomplete. Only hashed
identities and statuses are retained. Existing suite-based identities and stored
records are unchanged. No reporter is enabled automatically.

For reporters that include a `file` attribute on every case, set
`junitFileIdentity` alongside `junitReport` to include the bounded, checked file
identifier in suite-case hashes as well. Missing or unsafe file identifiers make
the report incomplete. This option changes identities, so comparisons with runs
made without it may show different cases. File identifiers are never stored raw.
Some Node versions omit the file attribute. File identity is unavailable for those reports.

## Problem

A test result is meaningful only in relation to the code and environment that were tested. A passing test from an earlier workspace state must not be presented as verification of the current state.

## Implemented scope

The first vertical slice runs a configured executable only after a user invokes the command and confirms a modal prompt. The process receives an argument array without a shell, runs from a workspace-contained directory, has a bounded timeout, and sends standard output and error to the operating system's null device. On Windows a small PowerShell controller creates the configured process suspended, assigns it to a kill-on-close Windows Job Object, and reports that it is ready. Parallax sends an explicit start signal only if the run has not been cancelled; the configured timeout begins after this handshake. Descendants inherit job membership, including processes launched with Node's `detached` option. When the root exits, the controller terminates remaining job members and waits for the job's active process count to reach zero before returning a result. Cancellation and timeout signal the controller; if it cannot finish within the bounded shutdown interval, Parallax terminates the controller, which closes the Job Object and causes Windows to terminate its members. A missing or incomplete controller result is an error with an unconfirmed execution scope. If Job Object setup fails, or cancellation arrives before the start signal, the configured program is not resumed. POSIX cleanup follows the dedicated process group; a process that deliberately detaches from that scope may survive. This is process containment, not a filesystem or environment sandbox. The command runs with the extension host's environment and current user's OS permissions. VS Code Workspace Trust and machine-scoped settings prevent an untrusted repository from supplying a profile or enabling runs.

Parallax fingerprints the bounded set of eligible text files before and after the process using the current exclusion rules. `exact` means the two complete endpoint manifests match; it does not prove that files were unchanged between scans, so a change that is reverted before the final scan can be missed. A passing run with matching endpoint manifests is labeled `passed-same-endpoints`, not as proof of the precise state seen by every test. A completed pass over different endpoint manifests is `stale`; incomplete inventories, observed workspace-root changes, or interrupted runs are `inconclusive`. A process failure is reported as `failed` only when its before/after endpoint manifests match; otherwise its process outcome remains visible but the evidence status is inconclusive.

Version-1 sidecar records are stored under local VS Code extension storage at `<workspace-hash>/verification/verification-v1.jsonl`. Start records without a completion are shown as interrupted after restart. Writes use a workspace-local lock across VS Code windows, atomic replacement, and stale-lock recovery. Retention is bounded and removes whole runs so it cannot leave completion records without their starts; abandoned temporary files are cleaned during the next write. Existing schema-v1 history is not modified.

### History endpoint links (prototype infrastructure)

When recording is active, verification endpoint capture first drains pending Parallax event work, then captures the eligible-text manifest inside the event pipeline and records the current session ID, sequence, and logical workspace root count in the separate `verification-history-links-v1.jsonl` sidecar. A before link is written only after the verification start record is durable; an after link is written only after the completion record is durable and only when both endpoints refer to the same session. Incomplete capture, unavailable recording, or a session change leaves the corresponding link absent. These links add no source text, command arguments, or process output and do not alter the schema of `verification-v1.jsonl`. Older prototype links without a root count remain readable but cannot be used by the single-root materializer.

The Causal Rewind materializer requires both the persisted verification run and a matching endpoint link, then verifies the reconstructed manifest before creating files. It currently accepts one logical root and bounds snapshot reads to 8 MiB, references to 5,000 files, each file to 10 MiB, and total content to 64 MiB. New workspace captures preserve a leading UTF-8 BOM in the existing content hash; older blobs captured by builds that stripped BOMs remain readable but cannot regain bytes that were not stored.

Links are candidate provenance, not proof that a concurrent filesystem scan exactly observed the event-stream state. Before a linked endpoint is used for causal work, Parallax must reconstruct its sequence and compare the resulting manifest fingerprint with the verification record. The current reconstruction/materialization helper performs that check. A link alone is insufficient evidence, and an edit that is reverted before it is captured can still evade the event stream.

## Goals

Verification inventories share a limit of 64 roots, 5,000 inspected file candidates and 64 MiB of reserved file bytes across the workspace. Exceeding a limit, an unreadable root, a symbolic link, or another uncertain omission makes the result incomplete. Known unsupported binary files are outside the text manifest. Multi-root namespace collisions prevent capture. These limits also apply when checking the endpoint after a run.

- Capture manually confirmed verification processes and associate the result with a bounded workspace manifest fingerprint.
- Detect workspace-manifest differences visible between the before and after scans and avoid presenting a stale result as validating the current endpoint state.
- Locate the newest complete passing endpoint state per profile and compare it with the current bounded manifest.
- When a matching, complete single-root history endpoint link is available, compare eligible path/hash entries and show a bounded added/removed/modified path list.
- Keep verification metadata local and available after restart.
- Make timeout, cancellation, incomplete inventory, and interrupted execution visible.

## Non-goals for this slice

- Observing arbitrary VS Code Testing API runs. Per-test results require explicitly configured Jest JSON or JUnit XML reports.
- Automatically running tests when a workspace opens or files change.
- Running shell command strings, replaying recorded terminal commands, or capturing raw output.
- Automatic profile execution, regression minimization, or unattended restoration.
- Showing path-level changes when the verification run lacks a matching complete single-root history link or the linked historical manifest cannot be reconstructed safely; those cases retain fingerprint-only status.
- Claiming reproducibility or correctness beyond the selected profile's exit status and recorded file manifest.

## Settings and workflow

The user enables `parallax.verificationEnabled` and configures `parallax.verificationProfiles` in User settings. Both settings are machine-scoped and default to disabled/empty. A profile has a stable non-secret ID, label, executable, argument array, optional workspace-relative working directory, and timeout between 1 second and 1 hour. Workspace/folder overrides are not accepted.

The user runs **Parallax: Run Verification Profile**, selects a profile and workspace root, reviews the confirmation, and may cancel from the progress notification. **Parallax: Show Verification History** lists local records and their evidence status. The command does not read test output or infer per-test details.

After a successful selective recovery, the user may choose **Run verification**, select a configured profile, and confirm the same execution prompt. Recovery is already complete and remains in place if verification is declined, cancelled, or fails. Parallax requires complete matching history and workspace evidence for every recovered path before starting this associated run. It records the result event sequences and target hashes (or deletion markers) alongside the verification start, without copying paths or source into the verification record. The history view identifies runs requested after selective recovery. If recording, exclusions, workspace identity, or recovered contents change, the associated run is refused. A regular verification can still be requested separately. Matching endpoints do not prove that the test observed an unchanged state throughout execution.

Recovery associations are stored in the bounded `verification-recovery-links-v1.jsonl` sidecar after the matching before-endpoint link is saved. The original verification records remain compatible with strict version-1 readers. Missing, corrupt or unmatched recovery links leave ordinary verification history readable without an association. History bundles currently omit this optional sidecar, so imported runs retain their verification results without the recovery label.

### Last Known Working State locator and recovery (partial)

**Parallax: Locate Last Known Working State** lists each profile's newest complete passing endpoint record, then compares the current bounded eligible-file fingerprint with the selected record. It reports `matches`, `stale`, or `inconclusive` and includes the verification time and fingerprint prefix. For a stale result, if the run has a matching complete single-root after-link and its history can be reconstructed to the recorded fingerprint, the command also compares path/hash entries and can show up to 100 added, removed, or modified eligible paths. It uses current exclusions, reports excluded historical paths, and displays names without file contents. If no valid link exists, the workspace is multi-root, or reconstruction is incomplete, path details are unavailable while fingerprint comparison remains. This comparison writes no verification or event records.

For a matching or stale result with a validated complete single-root endpoint, the user can choose **Open passing state** to materialize a bounded copy (up to 5,000 files / 64 MiB total / 10 MiB per file) in an OS temporary directory and open it in a new VS Code window. Current exclusions and likely-credential detection apply. Workspace identity and exclusions are rechecked after any prior-copy cleanup prompt and after materialization, before the copy is opened. A marker disables Parallax file and task recording in the preview copy. Activation checks only direct-child roots under OS temporary storage, and reads a marker only as a regular non-symlink file capped at 1 KiB. This is a separate editable copy, not a sandbox: Parallax does not run the verification profile or any recorded command, grant workspace trust, or prevent other VS Code extensions and user actions from running code. The copy remains until the user closes its window and runs the cleanup command; its path is tracked in local extension state. Cleanup refuses a path that fails its temporary-root and marker checks.

For a stale result with changed eligible paths, the same action list offers **Review recovery**. It uses the existing full-workspace restore planner against the verified endpoint and active workspace. Current files are read through the bounded workspace-containment and symlink checks used by restore, so an external symlink target is refused before its contents can appear in the diff. Exclusion settings are rechecked during planning and immediately before the diff is displayed; a settings change aborts the preview. The user sees the bounded diff and omitted/excluded paths, then a separate modal confirmation before any write. On confirmation, existing safeguards store pre-state content, verify unchanged workspace identity and paths, write the durable restore journal, apply with rollback support, and record resulting events when recording is enabled. Canceling either dialog leaves files, event history, and the journal unchanged. Missing/mismatched links, multi-root workspaces, unsafe or incomplete history, exclusion changes, likely credentials, or unavailable restore prerequisites fail closed. No new verification schema or history event type is introduced.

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

## Data and compatibility

### Optional environment and test evidence

Each machine-scoped verification profile can opt into `"evidence": {"environment": true, "jestReport": true}`. Either option can be used independently. For Jest reporting, add exactly one `{parallaxReport}` placeholder to the argument array, for example `"--json", "--outputFile={parallaxReport}"`. Parallax supplies a fresh temporary report path and reads it after the configured process scope stops. A missing, oversized, unsafe, malformed, or incomplete report produces incomplete test evidence. The runner must support Jest's JSON format. The report is an assertion by the configured runner and is not independent proof that a test executed.

### Configured JUnit XML reports

Set `"evidence": {"junitReport": true}` and include exactly one `{parallaxReport}` argument placeholder. For pytest, use `"-m", "pytest", "--junitxml={parallaxReport}"`. Choose either JUnit or Jest reporting for a profile. Parallax reads a bounded local XML report after the process scope stops and stores only hashed suite/class/test identities and statuses. It rejects document type declarations, malformed XML, excessive nesting and ambiguous identities. Skipped cases are pending and errors are failed. Incomplete reports cannot establish complete per-test coverage. Raw names, messages and captured output are never persisted by this evidence path. Existing Jest evidence remains readable. Configured reports remain assertions made by the runner.

JUnit evidence adds a new basis value to the evidence sidecar. Older Parallax versions may reject that sidecar until upgraded. The underlying verification history remains readable. Preserve a copy before opening the same storage with an older version.

The optional `"mutations": true` setting counts delivered VS Code file and document change callbacks during the verification window. Counts may include duplicate notifications and do not establish which process changed a file. Watchers can miss or coalesce changes, including changes reverted between endpoint scans. Zero callbacks never proves that the workspace stayed unchanged. Subscription failures and the 100,000-callback cap mark coverage incomplete. No raw paths or document contents are stored in this evidence.

For per-path counts, also set `"mutationPaths": true` in the same evidence object. This requires `mutations: true`. The sidecar stores at most 500 SHA-256 path IDs with separate file-notification and document-change counts. IDs hash the versioned, validated manifest-relative path, including the URI-derived root namespace for multiple roots. Windows IDs use the filesystem path comparison rules for case folding; distinct paths in a case-sensitive Windows directory can therefore share an ID. POSIX IDs preserve case. Path IDs can be guessed from known paths and should be treated as sensitive local metadata. They are not cryptographic proof of a particular writer or of file contents. Notifications for deleted files, directories, or files outside the eligible text manifest may lack a corresponding current manifest entry.

The path coverage becomes incomplete when the path limit is reached or a delivered path cannot be represented. A workspace or exclusion change discards collected IDs and stops further path collection for that run. The total callback counts remain available. Existing count-only records remain readable. Older Parallax versions may reject the additive path field until upgraded.

Environment evidence fingerprints the extension host's OS platform, architecture, OS release, and Node version at the two endpoints. It does not identify the tested program's runtime or capture environment variables. Matching fingerprints do not establish identical dependencies or execution environments.

Test identities are SHA-256 hashes of the reported suite name and full test name. Names and failure messages are not stored. Hashes can still be guessed from known names. Duplicate identities, unknown statuses, mismatched counts, and limits of 5,000 cases or 4 MiB of report data mark evidence incomplete. Evidence is kept in the additive bounded `verification-evidence-v1.jsonl` sidecar and linked to a completed run. Older version-1 readers ignore it. Temporary cleanup removes only the expected regular report and its original directory. Replaced directories or unexpected files are left for inspection. This is not a security sandbox against another process running as the same user.

History sidecar archive version 3 includes this evidence only when `verificationEvidence` is explicitly selected alongside verification history. Version 2 archives remain readable and omit the evidence. Import validates the evidence schema, workspace and completed run references, uniqueness, and archive size limits. The archive contains the same opaque hashes and counts as the local sidecar.

- Sidecar schema version 1 stores run identity, workspace identity, optional active history session ID, profile ID, timestamps, duration, exit/result metadata, before/after fingerprints, completeness, file/omission counts, and the state relation.
- A separate version-1 history-link sidecar stores run ID, endpoint phase, workspace/session IDs, event sequence, manifest fingerprint, and link time. It is bounded and uses the same local cross-window lock; old versions ignore the additive file.
- It does not store executable paths, raw arguments, environment values, stdout/stderr, file contents, or raw test identifiers.
- Corrupt or unknown sidecar records fail explicitly. An incomplete trailing JSONL append is ignored and repaired before the next append.
- The sidecar is bounded to 5,000 entries / 8 MiB by default. Retention removes complete run groups.
- Old extensions continue to read existing history because the v1 event stream and content storage are unchanged.
- The Last Known Working State locator stores no additional schema fields; profile-specific candidates and current-state comparisons are derived from existing v1 run summaries.
- Path-level differences are derived from the existing endpoint link and reconstructed event history. No new event, verification field, or sidecar is written. If the link is absent or does not match the selected run, the command falls back to fingerprint-only status.

## Privacy and security

- Capture is disabled by default. Each command is user-selected and requires confirmation.
- Profile settings are machine-scoped so workspace files cannot supply an executable or enable verification.
- The workspace must be trusted. Executable and working directory are resolved without a shell; the working directory must remain beneath the selected local workspace root, including after symlink resolution.
- Windows containment uses a kill-on-close Job Object rather than PID enumeration, so PID reuse, parent exit, and process-table snapshot timing do not determine which descendants belong to the run. The target is not resumed until Job Object assignment succeeds. A failed assignment prevents execution. Controller shutdown is bounded; forced controller termination closes the Job Object, while a result without the completion marker remains an error and does not claim the scope was confirmed. POSIX cleanup waits for the dedicated process group. A deliberately detached process can escape that scope; this command runner is not a filesystem or environment sandbox.
- Process output, arguments, executable path, and environment values are not persisted. The configured process inherits the extension host environment and has the current user's OS permissions; review profiles before use.
- File-state fingerprints include only files accepted by the existing bounded text inventory and exclusion rules. An incomplete inventory cannot be marked exact.
- Endpoint equality is not a continuous mutation log; a file changed and reverted during execution may not be detected.

## Acceptance criteria

- [x] A manually invoked, confirmed profile creates a start record and a completion with time, duration, process outcome, and exit status where available.
- [x] A canonical fingerprint represents the eligible file manifest observed before execution.
- [x] Before/after comparison marks changed workspaces as `spanned` and incomplete inventories as `incomplete`.
- [x] A passing result with complete identical before/after fingerprints is labeled `passed-same-endpoints`; a changed pass is stale.
- [x] The latest complete passing endpoint record can be located per profile and compared with the current eligible-file fingerprint; changed/incomplete current states are reported as stale/inconclusive.
- [x] The source and packaged Extension Host suites drive profile selection, decline the modal confirmation without launching or recording, then confirm a safe direct executable and verify its persisted `passed-same-endpoints` start/completion pair and argument/output omission.
- [x] The source and packaged Extension Host suites select the Last Known Working State candidate, verify the current manifest matches, and confirm the locator neither reruns the process nor changes verification history.
- [x] On a stale single-root result with a valid linked endpoint, the locator verifies the reconstructed manifest fingerprint and reports bounded added, removed, and modified eligible paths without writing history or file contents; source Extension Host coverage verifies all three kinds, current exclusions, exclusion changes and a simulated workspace-identity change while the path prompt is open, no workspace file mutation, and no sidecar/event writes.
- [x] A missing history link retains stale fingerprint status and shows no partial path list; code guards also omit path detail for mismatched links, multi-root workspaces, excluded paths, and failed reconstruction. Corrupt sidecars cannot produce path rows.
- [x] Opt-in configured Jest JSON and JUnit XML reports provide bounded hashed test identifiers and reported statuses. Arbitrary VS Code test runs remain unsupported.
- [x] A stale candidate with a validated complete single-root endpoint can be opened as a bounded temporary copy in a new VS Code window; the preview is marked to disable Parallax file and task recording and does not run the profile or grant workspace trust. Cleanup is explicit and validates the tracked temp path and marker.
- [x] Preview activation checks only managed direct-child roots under OS temporary storage and accepts only bounded regular non-symlink marker files; unit coverage checks unmanaged roots, oversized markers, and symlinks where supported.
- [x] The candidate action list can invoke the existing full-workspace restore preview for the linked endpoint. The complete diff and explicit confirmation precede journaled application; cancel and workspace/exclusion races leave active files and history untouched.
- [ ] Recovery is unavailable for multi-root or unlinked/incomplete endpoints; the isolated copy is not a security sandbox, and extensions/user actions in VS Code may run code. Cleanup requires closing the preview window first.
- [x] Command output, raw arguments, executable paths, and environment values are not persisted.
- [x] Local sidecar persistence, interrupted-run recovery, bounded retention, cross-window append serialization, stale-lock recovery, and restart reads are unit-tested.
- [x] When capture is complete and recording is active, separate endpoint links persist the logical root count without changing the original verification schema; unit and Extension Host checks require both phases and materialize both persisted endpoints against their recorded manifests.
- [x] The materialization helper reconstructs a linked history point and checks its complete manifest fingerprint before creating a disposable directory.
- [x] Missing, partial, cancelled, timed-out, and interrupted results are not fabricated as passing.

## Test strategy and current gaps

Unit tests cover canonical ordering, content-sensitive fingerprints, profile bounds and path traversal rejection, direct process execution without shell/output capture, refusal to run when the Windows controller cannot start, cancellation before the controller start handshake, Windows detached and nested descendant termination, timeout and cancellation of all job members, forced controller termination when it ignores cancellation (with the result remaining an unconfirmed error), and survival of an unrelated process outside the job. Other tests cover profile-specific Last Known Working State selection, deterministic bounded path-manifest comparison, preview marker/root validation and the recording-disable policy, pass/fail/timeout/cancel results, persistence, incomplete-tail repair, interrupted runs, and whole-run retention. Source and packaged Extension Host suites verify activation from a marked temporary root with task capture enabled and assert that neither file history nor task sidecars are written. The source Extension Host suite verifies stale linked-endpoint path counts and list bounds, current exclusion filtering, exclusion/workspace races, missing-link fallback, no file contents, and no writes/reruns. It intercepts the new-window command, verifies the reconstructed temporary copy's bytes/marker and explicit cleanup, checks stale context refusal during copy preparation, rejects an external junction before opening a full-workspace diff, checks exclusion changes during recovery planning, and cancels recovery without changing active files/history/journal. The second VS Code window is not actually launched by the locator test; target-window startup and trust behavior remain manual verification. Source and packaged Extension Host suites drive profile selection and modal confirmation, prove decline does not spawn or write records, confirm a safe executable whose records omit executable, arguments, and output, and select the latest passing state without rerunning or changing the sidecar. A POSIX-only test documents that deliberately detached descendants escape the tracked process group; it is skipped on Windows. Existing inventory tests verify manifest-only hashing does not retain file contents. Endpoint matching can miss an edit reverted before the after-scan. Multi-root profile selection remains outstanding.

## Rollout

This slice is additive: an extension upgrade does not rewrite old history. Users must explicitly enable and configure it in machine-scoped settings. Disable `parallax.verificationEnabled` to stop launching profiles; existing local verification records remain available in history.

## Historical copy tracking

The Last Known Working State preview tracks its temporary copy in the extension's local global storage using a revisioned file. The first access imports any older global-state value. Windows compare the revision before publishing or clearing tracking, so a stale operation cannot clear a newer record. The previous global-state value is retained for older extension versions. Avoid using an older version to manage copies created by this version.

### Multi-root preview materialization

The bounded multi-root materializer verifies the workspace identity, passing run, endpoint links, original history lineage and current exclusions before reading historical content. It limits the manifest to 5,000 files, each file to 10 MiB and the total to 64 MiB. It rejects unsafe paths, filesystem aliases, missing or corrupt content and credential-like text when secret detection is enabled.

It creates separate root folders and a relative VS Code workspace file under a marked temporary directory. The returned copy is editable and has no security sandbox. The caller must obtain confirmation before materializing, track the marker before opening, suppress Parallax recording in the preview and use guarded cleanup. Original workspace paths are never written. Cancellation is checked between operations, and failed cleanup reports the generated directory for recovery.

The real-window test runs with an isolated VS Code profile. Build the extension, set `PARALLAX_VSCODE_EXECUTABLE` to the absolute VS Code executable path, and run `node scripts/lkw-multiroot-window-acceptance.cjs`. Set `PARALLAX_LKW_BUILD_DIR` to use an alternate compiled output directory. The test opens the generated multi-root workspace, verifies recording is blocked, edits only the copy, closes it, and checks cleanup and unchanged source files and history. Workspace trust is disabled in the disposable profile.

Tracking writes take a short exclusive directory lock. If a host crashes during a write, close all Parallax windows before inspecting the extension global storage. Remove an abandoned `lkw-preview-v1.lock` directory only after confirming no host is using it. Preserve `lkw-preview-v1.json` so the cleanup command can validate the tracked copy.

Cleanup verifies the bounded marker and rechecks the directory identity before removing the temporary tree. Recursive deletion still uses a pathname, so concurrent replacement by another process with access to the temporary directory remains a limitation. Close the preview and avoid modifying its directory during cleanup.
