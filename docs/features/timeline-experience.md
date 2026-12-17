# Feature: Timeline Experience

## Timeline pages

The timeline renders up to 200 loaded events at once. Earlier and later controls, the replay slider, and keyboard navigation select the corresponding page. The selected event retains its position in the loaded history, and loading older events preserves the selection. Loaded event data remains in webview memory until the session changes or refreshes.

Run `node scripts/benchmark-timeline.cjs` with `PARALLAX_CHROMIUM_EXECUTABLE` set to an absolute Chromium executable path to measure synthetic rendering at 100, 1,000 and 5,000 loaded events. The benchmark measures the message through two animation frames and reports the rendered row count and browser heap where available.

- **Status:** Partial. The production webview implements the recorded-history workflows and a responsive VS Code theme-token design; real Windows themes have been checked at the sidebar width, while wider native layouts remain unverified.
- **Related architecture:** [VS Code integration](../../ARCHITECTURE.md#10-vs-code-integration), [Replay engine](../../ARCHITECTURE.md#9-replay-engine)

## Problem

Developers need a compact, trustworthy view of what Parallax is recording, which session they are inspecting, what changed, and how to inspect or recover a prior file version.

## User experience

- A compact project header shows recording state, current project identity, elapsed session time, and access to Parallax's real VS Code settings.
- The timeline presents loaded events in chronological order with date dividers, event type, file identity, and time. History is loaded in 100-event pages.
- Session and checkpoint selectors navigate persisted history. Replay supports previous/next, play/pause, scrubbing, and arrow/space keyboard controls.
- Selecting a recorded file requests its content from the extension host. The webview labels the panel as historical and read-only. **Open in Editor** opens a read-only `parallax-history:` document that receives the filename suffix for VS Code language services.
- Comparison reconstructs both actual historical contents and displays line-aligned additions/removals, timestamps, counts, and a unified patch.
- Restore actions are labelled as previews and hand off to the extension host's diff preview and explicit native confirmation workflow.
- The Settings action opens VS Code's Parallax settings contribution rather than presenting controls disconnected from configuration.

## Design and accessibility

Shared CSS variables map surfaces, text, borders, accent, focus, and semantic colors to VS Code theme variables. The layout supports narrow stacked panes and wider timeline/detail columns; high-contrast modes strengthen borders and selected-state focus. Controls have labels and keyboard focus states, status uses text plus a marker, and reduced-motion preferences are honored.

## Acceptance criteria

- [x] The production webview bundle renders a real timeline and sends actions for session switching, older pages, event inspection, comparison, replay, checkpoint navigation, recording, and restore previews. Session identity and checkpoint request tokens keep delayed responses from changing a newly selected history point.
- [x] Historical file contents are requested from the extension host and can open as a read-only custom-scheme VS Code document.
- [x] Comparison lines, counts, and timestamps use extension-host reconstruction and diff output.
- [x] The UI uses VS Code color/font tokens, adapts to narrow widths, exposes focus indicators, and respects reduced motion.
- [x] Settings navigation opens the actual extension settings surface.
- [x] Settings search is derived from the runtime extension manifest so package publisher/name changes do not send users to another extension's settings.
- [ ] Complete native visual review across standard and wide layouts and assistive technologies. Windows sidebar themes were inspected and contrast issues corrected.
- [ ] Add a live VS Code webview test for the full host/webview message cycle and restore preview/cancel.

## Privacy and security

The webview has no network resources. It displays extension-host history and passes typed requests through a strict host message validator. Historical views use a custom read-only document provider and never target the active workspace file for display.

## Test strategy

`test/webview.test.ts` executes the compiled production bundle under JSDOM and checks rendered content and emitted message requests. The Extension Development Host suite validates root lifecycle and the custom historical document provider. The native acceptance harness opens the real contributed sidebar, records an editor save, checks keyboard navigation and audits real themes. See [webview acceptance](../WEBVIEW_ACCEPTANCE.md).

## Integrated navigation and visual checks

The sidebar includes dedicated investigation, recovery, experiment, development memory, manual agent task, reproduction and code intelligence actions. Narrow layouts use a single scroll region, while wide layouts separate the timeline and detail regions. A synthetic browser preview of the production webview bundle was visually inspected at narrow width. Real Windows VS Code light, dark and high-contrast sidebar screenshots were inspected. Native wide-layout and live restore-preview/cancel checks passed. Manual screen-reader review remains open.


## Session pagination

**Load older sessions** requests the next 100 sessions with an extension-validated cursor. Loaded choices remain available when switching sessions. The selector stops after 5,000 entries and resets when the workspace changes. A failed page can be retried. The host validates the cursor and the webview discards stale responses.

## Checkpoint pagination

**Load older checkpoints** pages checkpoints for the selected session, with 100 entries per request and a 5,000-entry display limit. The host validates session and cursor values and cancels stale requests. The store uses the catalog head when complete and scans bounded source metadata when needed. Checkpoints from other sessions remain hidden.

## Timeline rendering and focus

The timeline renders at most 200 loaded events at once. Earlier and later controls, the replay slider, and keyboard navigation select across pages. Selecting an event scrolls it into view within the timeline. Focusing a timeline option pauses replay so keyboard focus remains stable. The browser acceptance harness checks page boundaries, focus and visibility in narrow and wide layouts.
