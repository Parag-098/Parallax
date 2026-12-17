# Independent Review

- Change/PR: CORE-003 checkpoint file paging
- Reviewer: Independent follow-up reviewer
- Review date: 2026-12-15
- Scope inspected: Historical read protocol, worker and reader, extension checkpoint handlers, webview paging and session switches, message validation, focused tests, packaging rules, and reconstruction documentation.
- Validation performed after fixes: `npm run compile-tests` passed. `npx mocha out/test/historicalFileReader.test.js out/test/webview.test.js --timeout 10000 --exit` passed with 14 tests. The review also reproduced a backslash normalization mismatch before the final fix and checked the new parity and platform tests.

## Findings

### [MEDIUM] Checkpoint browsing exposes paths excluded after capture

- Status: Resolved on follow-up review.

- File/line: `src/core/historicalReconstructionWorker.ts` in `checkpointPage`, `src/extension.ts` in the checkpoint response and inspect handlers, `docs/PRIVACY.md:26`
- Evidence: The worker pages every eligible-length key from the saved snapshot. The extension sends the page without applying current exclusions, and the inspect handler reads the selected path without checking current exclusions. A path recorded before its exclusion was added remains visible and its historical text can be opened through the checkpoint list.
- Impact: A user who excludes a previously recorded path can still expose its name and content in the timeline. The privacy documentation states that current exclusions apply to historical content reads.
- Recommended correction: Filter checkpoint pages using the current workspace-relative exclusions before sending them to the webview, retaining the underlying cursor for pagination. Check the current exclusion again before reading historical content, including the document provider. Add a regression covering a path excluded after capture.
- Follow-up evidence: The worker filters paths before paging and counting omissions. Cursor keys include the exclusion policy. The extension checks access before and after historical reads and checks the policy before returning checkpoint pages. The shared matcher normalizes backslashes and applies the platform case and Unicode rules. Tests cover changed policies and path aliases.

### [LOW] Documentation describes checkpoint browsing as an Extension Host parse

- Status: Resolved on follow-up review.

- File/line: `ARCHITECTURE.md:243`, `docs/features/content-storage-and-reconstruction.md:46`
- Evidence: Both passages list checkpoint browsing among callers that parse snapshots on the Extension Host. The new checkpoint page operation runs in the worker.
- Impact: Readers may misunderstand which operations still block the Extension Host.
- Recommended correction: Describe checkpoint paging as a worker operation and retain the note about full workspace reconstruction.
- Follow-up evidence: The architecture and feature documents now describe checkpoint paging as a worker operation.

## Questions

- The review raised a concern about a concurrent refresh superseding `sendHistory` during a session change. The extension now tracks the last posted session and retries up to three times before reporting that the checkpoint needs to be reopened. The ordering was reviewed in source.

## What was not verified

- I did not run the full suite, VS Code host integration, package-host integration, or inspect a built VSIX.
- I did not measure worker memory or latency with a maximum-size manifest. The worker still materializes and sorts the manifest, with the existing shared process memory limitation.

## Verdict

**APPROVE**

## Rationale

The worker bounds page responses, validates snapshot and policy keys on subsequent pages, and rejects changed snapshots or exclusions. Historical file reads check the current policy before returning content. The focused tests cover ordering, cursor changes, exclusions, empty snapshots, and webview page navigation. The follow-up addresses the reported findings and the session refresh ordering concern.
