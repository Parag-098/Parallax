# Independent Review

- Change/PR: CORE-003 interactive historical file worker
- Reviewer: Independent follow-up reviewer
- Review date: 2026-12-15
- Scope inspected: Historical file reader and worker, read-only store paths used by reconstruction, extension call sites, webview response handling, focused tests, packaging rules, and the content reconstruction specification.
- Validation performed after fixes: `npm run compile-tests` passed. `npx mocha out/test/historicalFileReader.test.js out/test/webview.test.js --timeout 10000 --exit` passed (11 tests).

## Findings

### [MEDIUM] Superseded requests can exhaust the worker queue

- Status: Resolved on follow-up review.

- File/line: `src/extension.ts:659`, `src/extension.ts:663`, `src/extension.ts:665`, `src/core/historicalFileReader.ts:48`, `src/webview/main.tsx:189`
- Evidence: The cancellation predicate checks only whether the store or session changed. Selecting another file or version in the same session leaves earlier reads queued. The reader rejects a new request once 32 jobs are queued, while the webview handles errors without checking the request they belong to.
- Impact: Rapid selection in a large history can reject the newest request and display an unavailable state while obsolete work continues. An older failure can also replace the current selection's loading or content state.
- Recommended correction: Cancel superseded inspect and compare requests within the same session, correlate errors with the request they belong to, and add a regression that queues many superseded requests before the latest one.
- Follow-up evidence: The extension tracks inspect and comparison generations and checks them in cancellation callbacks. The reader prunes cancelled jobs when a new read arrives. The webview matches request IDs for results and scoped errors. The focused tests cover 60 superseded reads and stale webview responses.

### [LOW] The specification still describes the interactive provider as parsing in the Extension Host

- Status: Resolved on follow-up review.

- File/line: `docs/features/content-storage-and-reconstruction.md:46`
- Evidence: This paragraph states that the historical document provider reaches the synchronous parser in the Extension Host, while the next paragraph describes the new worker path.
- Impact: Readers cannot tell which callers still run the parser in the host.
- Recommended correction: Describe the remaining direct or workspace callers separately and state that interactive file reads use the worker.
- Follow-up evidence: The specification now identifies interactive reads as worker operations and lists checkpoint browsing and workspace reconstruction as callers that still parse in the Extension Host.

## Questions

- None beyond the findings above.

## What was not verified

- I did not run the full suite, VS Code host integration, package-host integration, or inspect a built VSIX. The worker path is included by the TypeScript and packaging configuration on inspection.
- I did not measure peak process memory or event-loop delay with a large manifest. Worker threads share process memory, and the specification leaves that target open.

## Verdict

**APPROVE**

## Rationale

The worker uses a freshly opened read-only store and serializes work. Cancellation and disposal initiate worker termination, and reconstruction preserves the tested snapshot, rename, empty-file, and integrity behavior. The follow-up fixes address both findings. The focused tests passed after the fixes. Large manifest process memory and responsiveness measurements remain open in the feature specification.
