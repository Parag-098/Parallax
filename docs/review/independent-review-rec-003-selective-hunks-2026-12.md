# Independent Review — REC-003 Selective Text Hunks

- Change/PR: REC-003 bounded single-file selective text-hunk recovery
- Reviewer: `/root/restore_cancel_review` (first review; follow-up review requested after corrections)
- Review date: 2026-12-14
- Scope inspected: selective recovery core, extension-host workflow, workspace reads, history reconstruction, selected-hunk tests, and relevant recovery documentation
- Validation performed by first reviewer: static review; reviewer did not run tests

## Initial findings and disposition

### [HIGH] Selective recovery could read a symlink target outside the workspace

- Evidence: the initial implementation used `vscode.workspace.fs.readFile` for the current endpoint and could store the resulting text in history before `restoreFile` rejected the symlink target.
- Impact: an external file could be read into Parallax history during a recovery request.
- Resolution: selective recovery now reads the current file through `safeWorkspaceRead`, which checks workspace containment, rejects symlinked path segments and non-files, uses no-follow opening where available, and checks the resolved path again after reading. The same bounded safe reader is used for the serialized write-time revalidation.
- Regression evidence: the Windows Extension Host test replaces a fixture directory with an external directory junction, verifies the command rejects the symlinked parent before history changes, checks the external bytes remain unchanged, and scans storage to confirm the target text was not recorded. A final Windows test correction is recorded below; file symlink creation had silently fallen back on this host.

### [MEDIUM] Endpoint size limits were enforced after unbounded reads

- Evidence: the original workflow loaded current and historical content before checking the 2 MiB limit.
- Impact: oversized endpoints could allocate and decode unbounded file/blob contents before refusal.
- Resolution: the current endpoint uses a bounded read capped at 2 MiB plus one byte to detect overflow; historical reconstruction uses `HistoryStore.getContentBounded` before decoding and fails closed on oversized blobs.
- Regression evidence: the core test writes an oversized historical blob and confirms selective reconstruction rejects it. The Windows Extension Host test supplies a current file just over 2 MiB and confirms recovery refuses it before patch work or a history write.

### [MEDIUM] Preview recalculated a potentially expensive diff synchronously

- Evidence: the initial preview passed the bounded patch result into `compareText`, which independently ran a synchronous diff operation without the selective-recovery timeout.
- Impact: preview could perform a second unbounded diff on the extension host.
- Resolution: `createSelectiveRecoveryPreview` formats only the selected hunks from the already bounded patch plan and calculates added/removed counts from those hunks. It does not call a second diff algorithm.
- Regression evidence: the core selected-hunk test checks the formatted preview contains the selected historical change and excludes the unselected change.

### [MEDIUM] Failed result-event persistence could advance duplicate-suppression state

- Evidence: the initial workflow updated `lastHash` before awaiting the result `modify` event append.
- Impact: if event persistence failed after the file replacement, later watcher capture could see the hash as already recorded and leave the new file state absent from reconstructable history.
- Resolution: `lastHash` advances only after `record({ kind: 'modify', ... })` resolves.
- Regression evidence: a test-only extension-host hook injects a one-shot record failure after the confirmed file replacement. The host test verifies the pre-state save exists, the failure is surfaced, a later watcher capture appends the missing modify event, and reconstruction at that event returns the recovered bytes.

## Second review round

The reviewer re-inspected the corrections and returned REQUEST CHANGES with two additional findings:

### [MEDIUM] Recheck exclusions before the confirmed write

- Evidence: the path was checked before preview, but live exclusions were not checked in the serialized write path.
- Resolution: the queued operation checks the current `excludePatterns` before reading or persisting recovery content. If the path becomes excluded during preview/confirmation, it fails before file or history writes.
- Regression evidence: the Windows Extension Host test adds the selected path to `excludePatterns` immediately before confirmation and verifies the current bytes and path event count are unchanged.

### [LOW] Adjust preview destination lines for omitted earlier hunks

- Evidence: formatting selected later hunks retained line coordinates from the complete historical patch, including line changes from earlier hunks the user omitted.
- Resolution: partial preview formatting subtracts the line-count delta of omitted preceding hunks from each selected hunk's destination coordinate. Patch application remains unchanged.
- Regression evidence: a core fixture inserts lines near the beginning and changes a later line, then selects only the later hunk and checks that its preview destination line matches the partial result.

Both second-round findings have code and regression-test resolutions. A final independent re-review of the corrected diff is pending.

## Follow-up validation

- `npm run build`: passed.
- `npm test`: 145 passed, 1 POSIX-only test pending on Windows.
- `npm run test:integration`: passed on Windows with VS Code 1.150.0, including the symlink, oversized current read, and result-event failure/retry regressions.
- VSIX rc48: 58 entries, 975,137 bytes, SHA-256 `819B6732E1071B43FB17ACE2B5CCE5827B4602DF99A8B66FA0EF7711294F87ED`; archive exclusion inspection found zero forbidden entries and four runtime hashes matched source.
- `npm run test:package-host`: passed against the rc48 isolated installation on Windows with VS Code 1.150.0.
- The candidate was repackaged as rc50 after making the README's host-probe instructions version-independent. rc50 contains 58 entries, is 975,165 bytes, and has SHA-256 `1468D4E8B1F5F95F8478EA3B1398F5F9E912FC5125A413D59303FBE4BC29E1EA`; four runtime hashes match source and archive inspection found zero forbidden entries.
- `npm run test:package-host`: passed against the rc50 isolated installation on Windows with VS Code 1.150.0.

## Follow-up review status

- The initial review verdict was REQUEST CHANGES.
- All four initial findings have code and regression-test resolutions described above.
- The second review round found the exclusion recheck and partial-preview coordinate findings above. They are fixed and covered by the passing build, core suite, and source Extension Host integration. A subsequent read-only review found the canonical-path issue recorded below. REC-003 remains partial and is not marked independently approved until a final review returns.
- The overall product acceptance review remains REQUEST CHANGES; this slice does not complete the full master directive.

## Validation after the second review

- `npm run build`: passed as part of the final Windows Extension Host integration build.
- `npm test`: 146 passed, 1 POSIX-only test pending on Windows.
- `npm run test:integration`: passed on Windows / VS Code 1.150.0, including exclusion changes during confirmation (no file/history writes), preview-time race refusal, symlink/size bounds, and result-event failure followed by watcher reconstruction.
- VSIX rc51: 58 entries, 975,292 bytes, SHA-256 `05D0DD4CD332148E5089E38F43F0C65DCB8CC745DE8A877B95D73B9B74AD5960`; archive inspection found zero forbidden entries and the manifest, extension entrypoint, selective-recovery core, and webview hashes match source.
- `npm run test:package-host`: passed against rc51 in the isolated Windows installation with VS Code 1.150.0. Picker-driven selective-recovery scenarios remain covered by the source Extension Host suite.

## Windows symlink regression correction

The rc51 source-host test had attempted to create a file symlink and silently restored a regular fixture file when Windows returned `EPERM`. That meant the symlink assertions did not run on this host even though the suite passed. The test now creates a separate historical fixture under a workspace directory, replaces that directory with an external Windows directory junction, and asserts junction creation before invoking selective recovery. It then verifies refusal, unchanged external bytes, unchanged event count, and absence of the external text in Parallax content storage. A standalone safe junction probe succeeded on this Windows host.

- `npm run test:integration`: passed after the junction fixture change; build and test compilation passed, the source Extension Host run exited 0 on VS Code 1.150.0, and the junction creation assertion is part of the executed `exerciseSelectiveRecovery` flow.
- `npm test`: 146 passed, 1 POSIX-only detached-child limitation test pending on Windows.
- The runtime implementation did not change in this correction; the existing rc51 VSIX and packaged-host validation remain applicable to the extension payload. The newly strengthened host regression is source-test-only and excluded from the package.
- Final independent re-review of the runtime fixes and corrected junction regression remains pending.

## Canonical path finding and correction

The subsequent independent review returned REQUEST CHANGES with one MEDIUM finding: a persisted event path containing a dot segment such as `private/./secret.ts` could alias a canonical workspace file, bypass an exact canonical exclusion, and reach current-file handling before the later `restoreFile` validation rejected it.

- Resolution: restore requests validate the persisted slash-separated path with `assertSafeRestorePath` before reading event pages or reconstructing content. Both standard single-file restore and selected-hunk recovery also validate at their execution boundary before workspace reads or persistence. Persisted event parsing remains backward compatible; invalid legacy paths fail closed when a restore is requested.
- Regression: the Windows Extension Host test seeds a persisted historical event at `selective-recovery-path-guard/./private.ts`, creates the live canonical file while that canonical path is excluded, and exercises both restore routes. It verifies rejection before preview, unchanged workspace bytes, unchanged path-event count, and absence of the excluded current content from storage.
- `npm run test:integration`: passed on Windows / VS Code 1.150.0 after the path guard and alias regression; build and test compilation passed, and the source Extension Host exited 0.
- `npm test`: 146 passed, 1 POSIX-only detached-child limitation test pending on Windows.
- `git diff --check`: passed with existing LF-to-CRLF working-copy warnings.
- The rc51 VSIX predates this runtime correction and must be replaced by a newly packaged candidate before package-host validation. Final independent re-review is pending.

## Filesystem case-alias finding and correction

A fourth read-only review confirmed the dot-segment fix and reported one MEDIUM finding: on case-insensitive Windows/macOS filesystems, a persisted path whose case or Unicode normalization differs from an exact exclusion pattern could still resolve to the excluded file while `isExcluded` compared case-sensitively.

- Resolution: restore exclusion checks now validate canonical paths and compare both the path and glob patterns with the same Windows/macOS case and Unicode alias keys used by restore collision checks. The early history restore dispatcher checks exclusions before loading event pages or reconstructing content. The single-file execution paths recheck exclusions before current reads and in the serialized write path; full-workspace planning also uses filesystem-aware matching.
- Regression evidence: core tests cover Windows case folding, macOS case folding and Unicode NFD equivalence, and POSIX case-sensitive behavior. The Windows Extension Host test adds an actual persisted case-variant event while the canonical live file is excluded, then verifies both standard and selected-hunk routes reject before preview, current bytes remain unchanged, no extra history is appended, and the current content is absent from storage. The existing dot-segment alias regression remains.
- `npm run test:integration`: passed on Windows / VS Code 1.150.0 after the case-alias coverage; build and test compilation passed, and the source Extension Host exited 0.
- `npm test`: 147 passed, 1 POSIX-only detached-child limitation test pending on Windows.
- The currently created rc52 package predates the case-alias implementation and must be replaced. A final independent re-review is pending.

## Full-workspace restore follow-up

The next review pass found that full-workspace restore captured exclusions before preview but did not recheck live settings in its serialized apply operation. It also noted that reconstruction could read blobs for persisted workspace paths before restore validation.

- Resolution: restore-mode `reconstructWorkspaceAt` validates snapshot and event paths before loading referenced content and propagates unsafe-path failures rather than treating them as corrupt accelerators and silently falling back. It accepts a path predicate so current exclusions can suppress historical blob reads during workspace planning. The serialized apply operation rechecks the live exclusion list before current-file reads or any pre-state content/event/journal writes.
- Regression evidence: core tests seed dot-segment event and snapshot paths with missing blobs and assert path validation fails first. The Windows Extension Host race test adds an exclusion immediately before restore confirmation and verifies no current-file mutation, affected-path event, pre-state blob, or journal.
- `npm test`: 149 passing, 1 POSIX-only detached-child limitation test pending on Windows.
- `npm run test:integration`: passed on Windows / VS Code 1.150.0, including the exclusion change during full-workspace restore confirmation; source host and outer command exited 0.
- `git diff --check`: passed with existing LF-to-CRLF working-copy warnings.

## Final independent re-review

The read-only follow-up reviewer `/root/rec003_path_review` approved the completed changes with no remaining findings. The reviewer confirmed strict snapshot/event path validation and failure propagation, exclusion filtering before history blob reads, serialized live-exclusion checks, and single-file/selected-hunk guards. The reviewer did not rerun validation.

- `npm run package -- --out artifacts/local-release-candidate-20261215/parallax-chronicle-0.1.0-rc54.vsix`: passed; 58 archive entries, 976,454 bytes. Archive inspection found zero forbidden source/test/docs/artifact entries. Seven runtime hashes (manifest, extension entrypoint, selective-recovery, path safety, exclusions, reconstruction, and webview bundle) matched the source build. SHA-256: `E34DE05203A19B6EF30363C4FFD22B3CA063EB1D6C37F36894E44500F07138D6`.
- `npm run test:package-host`: passed against rc54 installed by the VS Code CLI in an isolated extension directory and profile on Windows / VS Code 1.150.0. Parallax's packaged-host probe exited 0. Agent Host policy/account warnings and expected restore-race refusal diagnostics appeared.
- The artifact is local and unpublished. REC-003 remains Partial overall: this review approves the bounded single-file text-hunk and hardened workspace-restore behavior, while symbol-aware, multi-file, three-way, and automatic-verification recovery remain unimplemented.