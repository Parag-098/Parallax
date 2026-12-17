# Independent Review

- Change/PR: User-authored development notes and bounded baseline inventory retries
- Reviewer: Independent review agent
- Review date: 2026-12-15
- Scope inspected: `src/core/developmentMemory.ts`, note commands and baseline startup in `src/extension.ts`, `src/core/inventory.ts`, command contributions, focused tests, and the temporal-memory feature and troubleshooting documentation.
- Validation performed: `npx tsc -p tsconfig.test.json` passed. The focused development-memory and inventory-prototype tests passed with 8 tests. An isolated temporary workspace reproduced the original prototype-key inventory issue before correction.

## Findings

### [MEDIUM] Evidence could change while a note waited for the writer lock — resolved

- File/line: `src/core/developmentMemory.ts`, `add` and `locked`.
- Evidence: The initial implementation resolved evidence before waiting for the lock. It could publish after the workspace or exclusion policy changed. A failure in the final resolver could also leave a published note behind.
- Impact: A note could be retained after the context that authorized it was no longer current.
- Recommended correction: Recheck after acquiring the lock and around publication, and remove a published note on any final check failure. The updated tests cover lock waiting and a rejecting final resolver. Abandoned UUID temporary files are cleaned while holding the lock.

### [MEDIUM] Older notes and exact verification evidence were inaccessible — resolved

- File/line: `src/extension.ts`, `showDevelopmentNotes` and `showVerificationHistory`.
- Evidence: The initial picker exposed only the newest 100 of the 500 permitted notes. Verification navigation opened the entire run list, and its earlier cached resolution could outlive the evidence.
- Impact: Users could not directly delete older notes or reliably identify a linked verification run.
- Recommended correction: Page the notes, target the linked run, and resolve evidence freshly before navigation. The updated command does so and rechecks workspace policy after the timeline focus await.

### [MEDIUM] Baseline capture could omit prototype-named paths or retain an outdated policy — resolved

- File/line: `src/core/inventory.ts`, `inventoryWorkspace`, and `src/extension.ts`, `beginSession` and verification manifest capture.
- Evidence: A real workspace containing `__proto__` originally reported a complete inventory with one file read and no file or content entry. The original retry also used one policy snapshot across potentially long scans.
- Impact: A complete baseline could omit a file, and policy changes during a scan could go unnoticed before storage writes.
- Recommended correction: Define own properties for path maps, recheck the workspace and current privacy policy during capture, and bound retries. The inventory regression passes. A final overlapping attempt is marked incomplete.

### [LOW] Abandoned lock recovery was undocumented — resolved

- File/line: `src/core/developmentMemory.ts`, `locked`, and `docs/features/temporal-intelligence-and-memory.md`.
- Evidence: A crash could leave the lock directory behind while the error referred to missing recovery instructions.
- Impact: Future note writes and deletes would remain blocked without guidance.
- Recommended correction: Document closing all relevant Parallax hosts and removing only the empty lock directory after confirming it is abandoned. The feature documentation now includes this procedure.

## Questions

- None outstanding.

## What was not verified

- The full suite, packaged extension, and live VS Code host were not rerun independently.
- The baseline retry's stable, repeated-overlap, and policy-change branches lack a deterministic focused test in the inspected suite. Host startup exercises the normal path. A controlled retry test remains a useful follow-up.
- Policy checks are cooperative. A filesystem write already in progress when settings change cannot be preempted, and content previously recorded under an earlier policy remains in local history.
- Cross-platform filesystem crash behavior and manual picker accessibility were not independently exercised.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

Notes are explicitly authored, versioned, bounded, and stored separately from history. Evidence is checked against the selected workspace and current exclusions, and deletion requires confirmation. The corrected inventory preserves own-property path keys and reports incomplete capture when retries cannot establish a stable baseline. The remaining follow-up is deterministic retry-branch coverage.
