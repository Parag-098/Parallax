# Parallax Showcase

Suggested repository topics include `vscode-extension`, `developer-tools`, `local-first`, `typescript`, `debugging`, `development-history` and `ai-agents`.

Parallax is a local-first VS Code extension for inspecting text-file history, comparing recorded states, and previewing guarded recovery. It complements Git and keeps its history in local extension storage.

## Native VS Code sidebar

![Parallax sidebar in VS Code dark theme](docs/images/native-accepted-dark.png)

*Recorded file history in a disposable Windows VS Code 1.150 workspace using the installed VSIX. The light, high-contrast and wide views below come from the same acceptance run.*

![Parallax sidebar in VS Code light theme](docs/images/native-accepted-light.png)

![Parallax sidebar in VS Code high-contrast theme](docs/images/native-accepted-high-contrast.png)

![Parallax wide sidebar in VS Code high-contrast theme](docs/images/native-accepted-wide.png)

The [native acceptance harness](docs/WEBVIEW_ACCEPTANCE.md#native-vs-code-webview) checks keyboard navigation and automated accessibility in the real sidebar. Screen-reader review remains open.

## Simulated webview previews

![Wide light-theme Parallax webview with synthetic history](docs/images/webview-light-wide.png)

*Wide layout, light theme. The production React bundle and stylesheet run in a simulated VS Code host with synthetic data.*

![Narrow dark-theme Parallax webview with synthetic history](docs/images/webview-dark-narrow.png)

*Narrow layout, dark theme. The same simulated host supplies synthetic history and theme variables. These previews are not screenshots of the VS Code application.*

The [headless acceptance harness](docs/WEBVIEW_ACCEPTANCE.md) also checks high-contrast variables, keyboard navigation, loading and error states, and automated accessibility rules. Native theme checks passed on Windows. Screen-reader behavior still needs manual verification.

## Résumé and interview material

- Designed a TypeScript VS Code extension with content-addressed storage, verified historical reconstruction, and bounded event indexing.
- Implemented preview-confirmed selective recovery with conflict checks and durable recovery journals.
- Built read-only local CLI and MCP inspection tools with workspace-scoped policies, bounded reads, and privacy checks.

Discuss how snapshots accelerate reconstruction, why reads verify content hashes, and how recovery handles conflicts. Explain the remaining filesystem race limitations and why timing overlap does not establish causation.

## LinkedIn draft

I’m building Parallax to make work between Git commits easier to inspect. It records eligible text-file history locally in VS Code, opens earlier versions, and previews selective recovery. The project includes tests for reconstruction, storage integrity, and workspace lifecycle. I’m continuing to validate platform-specific isolation and accessibility.

## Five-minute demo

1. Open a disposable text workspace and review recording and exclusion settings.
2. Edit a file, open History, and inspect an earlier version.
3. Compare versions and show a selective recovery preview. Cancel unless working in the disposable fixture.
4. Open a verification result or a development note to show its evidence link.
5. Explain local storage, bounded capture, and platform limitations. Follow the [regression walkthrough](docs/demos/regression-workflow.md) for a repeatable source-checkout demonstration.

Use the [first-session guide](GETTING_STARTED.md) for installation.

## Scope and limitations

- Supported text-file and public Git activity are recorded locally. Binary files and arbitrary activity remain outside the history stream.
- Verification profiles require explicit confirmation. Task and diagnostic observations and the Codex turn-boundary pilot have separate opt-in controls.
- Causal Rewind uses a restricted Linux provider with additional isolation prerequisites. Broader runtime validation remains open.
- CLI and MCP inspection are local and read-only. Optional local AI explanations require a configured local service.
- Restore uses previews, checks, and journals. Concurrent filesystem path changes remain a documented risk.


## Marketplace description draft

Parallax helps you inspect the development work between Git commits. Browse locally recorded text-file history, compare earlier versions and preview guarded recovery inside VS Code. Optional verification, evidence-linked notes and local inspection tools support investigation. Recording and history work without a hosted service. Supported capabilities and platform limits are documented in the first-session guide and requirement matrix.

## Hackathon demonstration

1. **0:00–0:45** — Open a disposable workspace, review exclusions and show the sidebar.
2. **0:45–1:30** — Edit and save a text file twice. Open the earlier recorded version and compare it.
3. **1:30–2:30** — Preview a selective recovery. Show the confirmation boundary and cancel.
4. **2:30–3:30** — Run the source-checkout regression demo and inspect the verification evidence.
5. **3:30–4:00** — Explain local storage, Git coexistence and the limits of timing-based attribution.

The [regression walkthrough](docs/demos/regression-workflow.md) provides the repeatable fixture. The [interview guide](docs/INTERVIEW_GUIDE.md) covers architecture and tradeoffs. The [release record](RELEASE_ACCEPTANCE.md) lists verified scope and remaining gates.

## Regression demonstration

The [regression walkthrough](docs/demos/regression-workflow.md) includes an optional isolated Linux experiment. Its fixture records a transient failure followed by two interacting changes, tests candidate subsets, and previews recovery that preserves an unrelated change and a later edit. The recorded run completed 18 experiment calls. This is evidence for the fixture and its configured test.
