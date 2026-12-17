# Timeline, verification and compaction review

## Scope

Independent source review of bounded timeline rendering and navigation, multi-root verification manifest capture, and sidecar copy compaction. Reviewed the relevant timeline specification, tests, benchmark, storage planning and archive validation. No implementation changes were made during this review.

## Findings

- Medium. Replay can unmount a focused timeline row at a page boundary. Preserve focus when appropriate without stealing it from toolbar controls. The initial review also found that toolbar navigation could leave the selected row outside the scroll viewport. A subsequent source check confirmed a layout effect now reveals the selected row within the timeline.
- Medium. Verification inventory limits apply per root. The combined manifest can grow with the number of roots. Bound aggregate work and mark the state incomplete when a limit is reached. Detect duplicate 12-character root prefixes before merging manifests so collisions cannot overwrite entries silently.
- Medium. Inventory can report complete coverage alongside omitted binary or symbolic-link paths. Verification validation rejects complete states with a positive omission count, preventing a valid start record in affected workspaces. Define the treatment of intentionally ineligible files and ensure the resulting state satisfies the persisted contract.
- Medium. Compaction still creates the destination and child directories with path-based `mkdir` calls. An ancestor swap can create directories outside the intended location before the later identity check fails. Anchor directory creation to verified parent descriptors where available. This finding does not establish arbitrary file writes.

## Compaction and limitations

The copy plan compares sidecar records with validated archive records, hashes copied files, and rechecks the plan before removing the incomplete marker. In-place maintenance continues to exclude sidecars because their writers have separate locks. The follow-up source inspection confirmed bounded schema preflight and Linux directory-descriptor anchoring for file creation and marker removal. Windows uses path-based checks, which retain a filesystem race limitation.

This review used source inspection. Native VS Code accessibility, multi-root stress testing, cross-platform filesystem race testing, and the full test suite were not independently run for this review.

## Follow-up

The source recheck confirmed that focusing a timeline option pauses replay, and the selected row is revealed within its scroll container. Verification now shares root, file and byte limits across the workspace, rejects namespace collisions, and distinguishes known binary files from uncertain omissions. Focused tests cover these cases.

The compaction fix binds the destination parent to the plan and creates directories through verified Linux directory descriptors. A regression test covers parent replacement. Windows retains path-based identity checks and their race limitation.

## Verdict

Approve with non-blocking follow-ups for this scope. The reported medium findings are addressed in the inspected source. Native accessibility and cross-platform filesystem race testing remain unverified by this review.
