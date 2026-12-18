# Feature: Development Black Box

- Status: Partial.
- Related features: [Verification Recorder](verification-recorder.md), [Event Capture](event-capture-and-recording.md), [Causal Rewind](causal-rewind.md).
- Related architecture: [Authorized product expansion](../../ARCHITECTURE.md#16-authorized-product-expansion-target-not-implementation).

The optional [debug lifecycle observer](debug-activity.md) records only local start and termination boundaries for trusted workspace debug sessions.

## Problem

File history alone cannot show whether a user-initiated build/test task passed, when a diagnostic appeared, or what supported activity surrounded a failure.

## Goals

- Correlate explicitly supported observations in a local timeline.
- Capture task start/end, exit status, duration, VS Code diagnostics, Git observations, and verification outcomes where public APIs expose them.
- Bind verification to a bounded workspace manifest fingerprint and report incomplete or changing states.
- Filter by observed event type, severity, file, session, task, and time when those fields are available.

## Non-goals

- Claiming that Parallax sees every terminal command, test runner, debugger, process, or health check.
- Capturing terminal output or command arguments by default.
- Inferring which process caused a file edit without evidence.
- Claiming that a passing test profile proves the project correct.

## User workflow

The user enables supported sources separately or explicitly runs a configured verification. The opt-in task recorder uses `parallax.blackBoxTaskCaptureEnabled` and **Parallax: Show Task Activity History**. In the main timeline, a separate panel displays up to 100 task summaries linked to the selected session, with category/outcome filters and links to up to three loaded file/Git events inside a completed task's observed time window. The panel states that time overlap does not establish causation. A separate opt-in diagnostics recorder can show aggregate severity counts for resources whose VS Code diagnostics changed, without persisting diagnostic text or paths.

## Data and integration changes

Implemented observation sources are VS Code task process events, public Git API events, manually invoked verification, and opt-in diagnostics collections. Public APIs do not necessarily expose runs initiated by another extension, so unsupported sources remain out of scope. Any future source needs an explicit versioned contract and field-level privacy review. The task sidecar deliberately stores no task name, source label, definition, or state fingerprint.

### Approved first increment: VS Code task lifecycle metadata

The first increment is limited to `vscode.tasks.onDidStartTask`, `onDidEndTaskProcess`, and `onDidEndTask`. A machine-scoped setting is disabled by default. When enabled in a trusted local workspace, Parallax records task start and end metadata in `black-box/task-events-v1.jsonl` under that workspace's local extension storage. The payload contains a generated run ID, workspace hash, optional active session ID, timestamps, a coarse allowlisted task category, outcome, and an exit code only when VS Code supplies one. Unrecognized task types map to `other`.

The recorder does not persist task names, task definitions, source labels, command strings or arguments, process IDs, output, environment values, workspace paths, or file contents. A process end with exit code zero is `passed`; nonzero is `failed`; VS Code's undefined exit code for a terminated process is `cancelled`; a task without process lifecycle evidence is `unknown`. A start record without a completion remains incomplete and may mean the task is active or the extension stopped before observing its end. The timeline overlay is a display-only join against the existing sidecar and loaded history page; it adds no event or sidecar fields.

The sidecar has its own schema and bounded retention. It does not modify schema-v1 events or verification sidecars. If it cannot be read, the history command shows a generic error; capture write failures are reported as generic extension-host warnings without recording the failed event. Atomic replacement leaves the last good sidecar intact. Old extension versions ignore it. Only tasks whose starts are observed while the extension is active, the setting is enabled, the workspace is trusted, and all workspace roots use local file URIs are covered. **Parallax: Show Task Activity History** presents all retained records; the timeline panel presents only tasks linked to the selected session.

### Implemented increment: session-scoped timeline overlay

The main timeline displays a separate task-activity panel for the selected history session. The extension reads the existing validated sidecar and includes only task summaries whose persisted `sessionId` exactly matches the selected session. Tasks without a session link remain available through **Show Task Activity History** and are omitted from the session panel. The webview shows at most the 100 newest linked summaries and offers local filters by the recorded task category and outcome. Failed, cancelled, unknown, and incomplete outcomes remain distinct; no missing result is converted into a pass.

For a completed task with a linked session, the panel may list up to three supported file/Git events in that task's observed start/end time window from the currently loaded history page. Each item links to its exact history event. The UI labels this as time overlap and states that timing does not show which activity caused a change. Incomplete tasks have no inferred end time or event window. This is a display-only join: it adds no schema-v1 event, task-sidecar field, workspace fingerprint, or causal claim. If the task sidecar is corrupt or unavailable, the main history still loads and the panel shows a generic unavailable state.

### Implemented increment: bounded diagnostic count observations

The diagnostics observer uses `vscode.languages.onDidChangeDiagnostics` and `vscode.languages.getDiagnostics(uri)` only. Capture is controlled by the machine-scoped `parallax.blackBoxDiagnosticsCaptureEnabled` setting, disabled by default. It runs only in a trusted local workspace with an active matching Parallax history session, and ignores excluded or out-of-workspace URIs. Notifications are coalesced for 500 ms; the observer inspects at most 200 URI candidates across that window, and an observation samples at most 50 changed eligible URIs, at most 200 diagnostics per URI, and at most 5,000 diagnostic objects total. Caps mark any nonempty sample as truncated; a window with no eligible sampled URIs produces no sidecar record.

The separate `black-box/diagnostic-observations-v1.jsonl` sidecar stores only a generated observation ID, workspace hash, exact session ID, observation time, number of eligible URIs sampled, counts by error/warning/information/hint severity, and the truncation flag. It never stores URIs or paths, diagnostic messages, source labels, codes, ranges, related information, file contents, task identifiers, or inferred resolution/cause. An observation reports current counts on the touched eligible resources; zero counts do not prove that all workspace diagnostics were resolved. The timeline reads at most 100 newest observations for the exact selected session and offers a severity filter. A corrupt diagnostics sidecar leaves task and file history usable and shows a generic unavailable state.

### Partial increment: Codex turn-boundary pilot

The separate AGENT-002 pilot accepts Codex `UserPromptSubmit`, `Stop`, and `Interrupt` hooks only when the user has enabled its default-off machine setting and installed/trusted the user-level hook snippet. It stores hashed session/turn correlation keys and local observation times in a bounded workspace-wide sidecar; it does not link turns to the selected Parallax history session or infer file-change causation. The helper omits prompt, response, tool, transcript, and path payloads. Fixture, sidecar, webview-contract, and Windows Extension Host checks pass, and an offline Windows Codex CLI 0.169.0 exercise verifies discovery, trust and start/stop delivery. Interrupt, timeout failure behavior, and permission non-interference remain unverified. See [Agent Observability and Risk](agent-observability-and-risk.md).

This additive sidecar does not change schema-v1 events, the task sidecar, verification records, or older-reader behavior. Retention is capped at 1,000 observations / 4 MiB. Older extension versions ignore the new file. No migration is required. Local diagnostic counts and timestamps still reveal compiler/linter activity, so the setting remains opt-in and machine-scoped.

## Privacy and security

The unified investigation reader and its evidence, scope and paging rules are documented in [Unified development timeline](unified-development-timeline.md).

The optional terminal sidecar records only shell execution boundaries, the selected history session and any reported exit code. Shell integration is required. Commands, output, terminal names and directories are omitted. Missing exit codes remain unknown.

New sources default off or require explicit configuration. Store locally. Never persist output, environment values, secrets, or raw prompts by default. A task execution uses the user's process permissions and is not isolated; any runner must show the task and require user action.

## Failure behavior

For task capture, a task end without a process-end event is `unknown`; VS Code's undefined process exit code is `cancelled`; and a persisted start without an observed end is `incomplete`. A corrupt sidecar fails closed. Diagnostic observations report counts only for sampled changed eligible URIs at observation time; caps set `truncated`, and zero counts do not imply workspace-wide resolution. A corrupt diagnostic sidecar leaves file and task history available. Pending diagnostic batches are discarded when recording stops, capture is disabled, roots change, or the extension host shuts down. Future fingerprint-bound sources must use `inconclusive`, `interrupted`, or `unverified` when state evidence is missing, and never synthesize an exit code or complete manifest.

## Acceptance criteria

- [x] A documented supported capture source records start/end and available exit status without storing raw output.
- [x] Configuration permits pause/disable and explains coverage.
- [x] The initial VS Code task lifecycle recorder is opt-in, stores only allowlisted task category/timing/outcome/session metadata, and treats absent process outcomes as unknown or cancelled only when VS Code explicitly reports termination.
- [x] Task metadata uses a bounded versioned sidecar and leaves schema-v1 and verification records readable and unchanged.
- [ ] A bounded deterministic manifest fingerprint includes a completeness indicator and respects exclusions.
- [ ] Any workspace mutation during a run prevents the run from being shown as evidence for one exact stable state.
- [ ] Missing/cancelled/interrupted events persist as unknown or interrupted, not as success.
- [x] Session summaries and filters use observed metadata and do not claim unsupported attribution.
- [x] The selected-session timeline overlays at most 100 linked task summaries, filters by recorded outcome/category, and navigates to up to three loaded file/Git observations that overlap a completed task window while explicitly disclosing that timing does not prove causation.
- [x] Unlinked tasks are omitted from session overlays; corrupt task history does not prevent file history from loading.
- [x] Task capture and the timeline overlay work offline; sidecar reopen and the overlay's filtering/error/navigation behavior have unit and webview coverage.
- [x] A two-process Extension Host restart test reopens prior exact-session task summaries through the same bounded reader used by the timeline provider.
- [x] Diagnostic capture is machine-scoped and off by default, requires a trusted local workspace and active matching session, coalesces public diagnostics API changes, and enforces workspace exclusions and sample caps.
- [x] Diagnostic observation is separately opt-in, bounded, exact-session-linked, exclusion-aware, and stores severity counts only with no path/message/source/code/range data.
- [x] The timeline filters diagnostic observations by severity and isolates corrupt diagnostic history from task and file history.

## Test strategy

The Windows terminal host probe uses an isolated VS Code user-data directory
and a disposable workspace. On Windows, build the extension and compile tests
with `npm run build:extension` and `npm run compile-tests`, then run
`node out/test/integration/runTerminalHost.js`. The runner uses the cached
VS Code 1.150.0 executable, or the path in `PARALLAX_VSCODE_EXECUTABLE`.
The probe exercises real PowerShell shell-integration start/end events, default-off
and disabled capture, stopped recording, two history sessions, reported success
and failure exit codes, and sidecar metadata redaction. It disposes the terminal
and stops recording. The probe never reads the shell execution output stream.
Other shells, missing shell integration, and terminal interruption remain outside
this host check. VS Code may report a shell-level failure code rather than the
underlying process's exact exit code.

The unified activity timeline includes recorded Claude Code, Copilot CLI, Cline and Cursor boundaries within the selected session's time range. These remain workspace observations and do not establish session membership or authorship. A provider failure is reported while healthy provider rows remain visible. Refresh reloads boundaries immediately. Cursor pages reuse the bounded view for up to 30 seconds, after which a changed result requires a refresh.

Unit tests cover task and diagnostics sidecar validation, ordering, redaction, bounds, corruption, retention, concurrency, and reopening. The Extension Host covers task capture/redaction and diagnostic collection capture, default-off setting, severity counts, excluded URI suppression, and omission of diagnostic fields. Webview tests cover task filters/navigation and diagnostic exact-session/severity/unavailable-state handling. The diagnostic reader and renderer limit the selected-session page to 100 rows. Actual webview rendering after restart, diagnostic cancellation during host shutdown, and workspace mutation remain unverified. Workspace fingerprints belong to the separate Verification Recorder and are not part of either activity sidecar.

## Rollout and compatibility

Do not change schema-v1 file events to encode new task data without migration tests. A versioned sidecar is preferred initially; older extension versions may ignore it safely. The task sidecar is capped at 1,000 records / 4 MiB per workspace and retains whole run groups. Future manifest-based sources must cap entries and bytes explicitly.

## Open questions

- Which task events are emitted early enough to capture a genuine pre-run state?
- Can test-run results from other VS Code extensions be observed through public APIs?
- Should verification be limited to user-selected tasks or include an explicit Parallax runner?
