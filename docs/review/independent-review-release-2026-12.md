# Independent Review

- Change/PR: Current working tree, release review
- Reviewer: Independent read-only reviewer
- Review date: 2026-12-17
- Scope inspected: File-history and sidecar archives, merge, writer leases and index, reconstruction, development memory, bundle evidence, local AI, Codex hook, and the VSIX acceptance runner and CI workflow. Relevant specs, source, tests, and extension entry points were inspected. This reviewer authored the VSIX runner, so its review requires a fresh independent context.
- Validation performed: Isolated temporary-directory reproductions using Node and in-memory TypeScript transpilation. No implementation changes were made by this reviewer.

## Findings

### [MEDIUM, corrected during review] Hook authorization can be revoked while the writer waits for its lock

- File/line: `src/agentHook.ts` authorization check and `AgentActivityStore.append`; `src/core/agentActivity.ts` `withFileLock` and `append`.
- Evidence: The hook checks the control file before calling `append`. In an isolated fixture, create a live `agent-observations-v1.jsonl.lock` owned by the current PID, start a valid hook, remove `agent-hook-control-v1.json` during the lock wait, then remove the lock. The hook still creates `agent-observations-v1.jsonl`. This was reproduced against the updated source after the stdin-time authorization fix.
- Impact: A boundary observation can be recorded after the user disables capture. The persisted data is limited to the documented hashed identifiers and timestamps.
- Recommended correction: Recheck authorization inside the writer lock immediately before publishing the sidecar, discarding the temporary file when authorization is revoked. Add a lock-wait regression test.
- Follow-up: The updated code rechecks before publication. The isolated lock-wait reproduction now leaves no sidecar. A temporary file can still be written before this check; an additional check after lock acquisition would reduce that window.

### [MEDIUM, corrected during review] Memory reads accept externally hardlinked notes

- File/line: `src/core/developmentMemory.ts`, `DevelopmentMemoryStore.read`; `src/core/historySidecarArchive.ts`, `prepareHistorySidecarArchive`.
- Evidence: Create a valid note in a separate temporary store, hardlink its UUID JSON file into the target store's `memory-v1`, then call `list()`. The note is returned with a link count of two. The read path does not compare the opened file identity to the initial `lstat` either.
- Impact: A file outside the designated store can be treated as local memory and included in a sidecar export if its evidence resolves. The verification sidecar reader rejects hardlinks and checks opened identity.
- Recommended correction: Reject multiply linked notes and compare opened file identity to the inspected file. Account for the temporary hardlink used during note publication and test the export boundary.
- Follow-up: The updated reader rejects the hardlink in the isolated reproduction. A normal local note remains readable.

### [MEDIUM, corrected during review] Managed memory uses a policy snapshot through commit

- File/line: `src/manage.ts` policy check and `src/core/managedMemory.ts`, `manageMemory` evidence resolver.
- Evidence: The CLI checks policy equality before calling `manageMemory`. The resolver then uses the captured `config.patterns` and `config.rootPrefixes`, including after waiting for the memory lock. A policy file changed during that wait is not reloaded.
- Impact: A note can be added with evidence excluded by the newer policy. The note contains user-authored text and an evidence reference.
- Recommended correction: Recheck the policy at commit-time, alongside evidence resolution, or cancel if the policy changes. Add a lock-wait regression test.
- Follow-up: The CLI now supplies a policy recheck around evidence resolution and during locked removal. The add path resolves again after publication and removes the note on failure. `test/managedMemory.test.ts` covers revocation while waiting for the lock. This follow-up was reviewed in source; the reviewer did not run the full suite.

### [MEDIUM, corrected in source] Windows Extension Host launch passes unquoted paths through a shell

- File/line: `test/integration/run-installed.ts` uses `runTests`; `@vscode/test-electron/out/runTest.js` `innerRunTests` uses `shell: true` on Windows.
- Evidence: The dependency passes launch arguments directly to `spawn` with the Windows shell enabled. The installed-host fixture paths originate in the OS temporary directory, which can contain spaces or shell metacharacters. The new VSIX installation CLI itself uses direct spawning.
- Impact: A Windows temporary path containing spaces can split host arguments, and shell metacharacters can be interpreted by `cmd.exe` during host launch.
- Recommended correction: Use a Windows-only direct-spawn host wrapper with the same test-electron launch flags and explicit isolated profile paths. Validate with a temporary path containing spaces and `&`.
- Follow-up: `test/integration/run-host-tests.ts` now launches the Windows executable with an argument array and `shell: false`. Both source and packaged runners use it. The equivalent launch flags and profile defaults were inspected. Windows execution with special-character paths remains unverified by this reviewer.
- Review limitation: The reviewer authored `test/integration/run-vsix.ts`. A separate reviewer should independently inspect the new runner and its CI integration.

### [HIGH, corrected during review] Missing workspace history target could appear reconstructable

- File/line: `src/core/reconstruct.ts`, `reconstructWorkspaceAt`.
- Evidence: The earlier implementation accepted an empty tail when a later event existed. A snapshot at sequence 2, event at 4, and request for 3 returned the snapshot as the state at 3. The isolated reproduction returned `a.ts` even though the required event was missing.
- Impact: A full-workspace restore could have previewed an incorrect state.
- Recommended correction: Require the replay cursor to reach the requested sequence. The updated source now rejects this fixture, and `test/reconstructionGap.test.ts` covers the case.

### [MEDIUM, corrected during review] Read-only checkpoint paging attempted a write

- File/line: `src/core/store.ts`, `checkpointsPage` and `migrateCatalogBatch`.
- Evidence: The earlier read-only store created `catalog-v1` and threw `History store is read only` when paging a checkpoint without an existing catalog. The updated source uses a read-only scan. An isolated fixture returned the checkpoint successfully.
- Impact: Read-only inspection could modify the store and fail on legacy or uncatalogued history.
- Recommended correction: Use a read-only checkpoint scan and verify that paging creates no files. The updated source and `test/readOnlyCheckpointCatalog.test.ts` address this.

## Questions

- None beyond the findings above.

## What was not verified

- Full build, test suite, VS Code interactive flows, real Codex delivery, real Ollama service, and cross-platform behavior were not run by this reviewer.
- Local pathname operations retain the documented race limitations. The archive digest establishes byte identity, not sender authenticity.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The reconstruction, read-only catalog, hook publication, and memory hardlink findings were corrected during review and checked with isolated reproductions. The managed-memory policy correction and its test were inspected in source. The Windows host-launch correction was inspected in source and needs execution verification. The hook can write a temporary file before its final authorization check, although the revoked observation is not published.
