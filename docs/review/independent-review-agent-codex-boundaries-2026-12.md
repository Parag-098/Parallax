# Independent Review

- Change/PR: AGENT-002 Codex turn-boundary pilot
- Reviewer: Separate read-only review agent (`agent002_review`)
- Review date: 2026-12-15
- Scope inspected: `AGENTS.md`, `ARCHITECTURE.md`, `docs/features/agent-observability-and-risk.md`, the Codex setup, hook, storage, extension-host, and webview implementation, corresponding unit and Extension Host tests, and the consent modal.
- Validation performed: Two read-only review rounds. The implementing agent separately ran the build, full unit suite, and Windows VS Code integration after the final fix.

## Findings

### [RESOLVED — Medium] Stale lock removal could race a replacement writer

- File/line: `src/core/agentActivity.ts`, stale lock recovery.
- Evidence: The initial implementation read a stale lock owner and then unlinked by path without serializing reclaim or verifying the same lock file remained at that path.
- Impact: Concurrent reclaimers could remove a replacement writer's live lock, allowing sidecar read/replace appends to overlap and lose observations.
- Resolution: Recovery now uses an exclusive claim and rechecks the lock's file identity and owner token before unlinking. A competing stale-lock regression verifies all observations survive.

### [RESOLVED — Medium] Recovering an abandoned reclaim claim could remove a replacement claim

- File/line: `src/core/agentActivity.ts`, handling an existing `.lock.reclaim` claim.
- Evidence: The first fix tried to remove an old claim after inspecting it. Two processes could inspect the same dead claim; one could remove it and a new process create a replacement before the other removed by pathname.
- Impact: Reclaimers could overlap and lose observations.
- Resolution: Existing claims are no longer removed by pathname. An abandoned claim blocks stale-lock recovery until the user closes all relevant Parallax hosts and removes that claim. The append fails closed and leaves history untouched. A regression seeds the abandoned claim plus stale writer lock and verifies competing writes fail without changing the claim, lock, or history. The availability limitation and recovery steps are documented.

The earlier concern about consent was also resolved: the modal presents the exact generated JSON, the 2-second timeout, local storage directory, retained/omitted fields, trust and Node requirements, and manual removal steps before copying.

A separate follow-up review approved the installed-host harness correction in `test/integration/run-installed.ts`. The test copies excluded hook fixture JSON into its disposable runner copy only; it does not change the VSIX or product behavior.

## Questions

None.

## What was not verified

- Real Codex hook discovery, trust prompts, delivery, timeout behavior, and unchanged permission flow.
- Manual visual review of the setup modal and timeline rendering.
- Current-source VSIX installation and packaged Extension Host validation (tracked separately as release acceptance work).
- The reviewer did not run build or test commands; the implementing agent reports the observed results in `PROGRESS.md` and `TEST_MATRIX.md`.

## Verdict

- APPROVE

## Rationale

The final code avoids pathname-based takeover of an existing reclaim claim, verifies ownership before cleanup of a claim it created, and verifies the stale writer lock identity before removal. The fail-closed behavior trades availability after a crash during stale-lock recovery for sidecar integrity, with a documented manual recovery procedure. The revised regression covers that failure mode.
