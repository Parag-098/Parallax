# Independent Review

- Change/PR: Integrated Parallax working tree, release review
- Reviewer: Independent read-only architecture and security reviewer
- Review date: 2026-12-17
- Scope inspected: Architecture and prior scoped reviews, capture and inventory, restore, reconstruction, verification execution and message boundaries, sidecar archive and compaction.
- Validation performed: Source inspection of implementation and relevant tests. No full suite or interactive host run by this reviewer.

## Findings

### [HIGH, corrected in source] Restore could replace a newly created binary file

- File/line: `src/core/restore.ts`, `readRestoreTargetHash` and `restoreFile` commit path.
- Evidence: The earlier commit check treated unsupported bytes as an absent file. A binary file created after the initial absence check could therefore be overwritten.
- Impact: Loss of an intervening user file during restore.
- Recommended correction: Reject unsupported content at commit and use no-clobber publication when the preview expected absence.
- Follow-up: The inspected source now rejects unsupported content and uses an exclusive hard link for absent targets. Test execution remains with the implementation owner.

### [HIGH, corrected in source] Capture can read through a swapped ancestor

- File/line: `src/core/inventory.ts`, candidate enumeration and read; `src/extension.ts`, `safeWorkspaceRead`.
- Evidence: Both paths resolve a workspace pathname before opening it, then check the pathname again after reading. The opened descriptor is not bound to the original file identity. Replacing an ancestor with a symlink during open and restoring it before the final path check can pass those checks. Inventory also requires the substituted file to match the candidate size.
- Impact: Outside-workspace content can enter a baseline or live recording under a workspace path. Secret detection is heuristic and cannot establish containment.
- Recommended correction: Compare inspected and opened identities and verify descriptor containment where the OS supports it. Recheck the path identity after reading. Add deterministic ancestor-swap regression tests and document platform limits.
- Follow-up: `src/core/boundedWorkspaceFile.ts` binds the read to bigint file and root identities, checks the Linux descriptor path before and after reading, and checks current path metadata. Both inventory and live capture use this helper. `test/boundedWorkspaceFile.test.ts` covers an ancestor swap and a Linux hardlink variant.

### [MEDIUM, corrected in source] Live capture reads oversized files before rejecting them

- File/line: `src/extension.ts`, `safeWorkspaceRead` and `capture`.
- Evidence: Normal capture calls the reader without a maximum and uses `handle.readFile()` before `isSupportedText` enforces the 10 MiB limit.
- Impact: A large workspace file can allocate excessive extension-host memory.
- Recommended correction: Bound the read to the supported size and skip oversized files before allocating.
- Follow-up: Live capture now uses the bounded reader with a 10 MiB default limit. Selective recovery retains its smaller explicit limit.

## Questions

- None beyond the follow-ups above.

## What was not verified

- Native VS Code interaction, full suite, OS-specific filesystem races and process containment were not independently run. Windows pathname checks retain documented race limitations.
- Sidecar copy compaction was reviewed for reference preservation and read-only preview. In-place maintenance excludes independently written sidecars. Portable archives omit recovery associations and task memory is currently rejected for compaction when it cannot be validated.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The corrections are present in the inspected source, with focused regression tests for restore publication and capture containment. Existing-file restore and Windows filesystem operations retain documented pathname race limitations. Full validation remains the release owner's responsibility.

The final experiment overview correction uses the same verification omission classification as manifest collection. The inspected regression assertion covers known binary files and truncated uncertain omissions.

The timeline focus follow-up was inspected. Pending row focus is applied after the selected page mounts in a layout effect, and focusing the row pauses replay. Notice clearing now occurs in explicit navigation actions; the passive selection effect preserves notices. The history-focus regression exercises back-to-back messages without a settling delay. Native accessibility and timing stress remain unverified here.
