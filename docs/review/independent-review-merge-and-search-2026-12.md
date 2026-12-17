# Independent review of merge and search changes

## Scope

The separate review covered the stopped-store additive merge, its lease and recovery paths, bounded SQL migration scanning, onboarding controls and evidence selection. The review does not cover every product capability.

## Findings and resolution

- High — An orphan later snapshot could be adopted by an incoming session and affect reconstruction. Preview and recovery now reject unexpected snapshots for incoming session IDs. Regression tests cover both paths.
- Medium — Preview could migrate the store schema before confirmation or lease ownership. Preview now opens the store read-only and checks for writer locks around the read. Lease acquisition does not initialize the schema before ownership. A legacy-schema regression verifies unchanged files.
- Medium — SQL scanning repeatedly copied the token list for a large WITH statement. Pending state is now tracked incrementally. A 300,000-token regression passed in the focused run. Further review found that semicolon-free batches could hide an unbounded UPDATE or a destructive statement. The scanner now tracks outer statement boundaries, with regression cases for inline comments and same-line statements.

The merge reviewer rechecked the fixes and reported no remaining high or medium findings in that scope. The onboarding review reported no high or medium findings. The SQL reviewer verified the corrected inline boundaries and the DELETE forms, including TOP, aliases and modifiers. Ten targeted runtime assertions passed.

The parser lifecycle review also approved the readiness handshake, including separate startup and file deadlines, cancellation and stale-worker handling. Fake-worker regressions cover those paths.

## Installed-host and WSL harness review

Independent review identified shared-profile writes, incomplete cancellation assertions, ambiguous root-switch evidence and silently skipped optional checks. The harness now uses an owned temporary profile and fixtures, requires an isolated server, checks the confirmation dialog and exact restored bytes, and verifies a second-root-only event is absent after switching back. Optional checks validate their flag dependencies. The final isolated WSL run passed in `artifacts/final-acceptance/remote-wsl-root-switch-final.log`. The dense parser benchmark requires three successful runs and fails on timeout.

## Limitations

The merge requires a stopped store and filesystem support for exclusive links and directory rename. Older extension versions and independent writers can bypass the current store gate. A crash after publication can leave an inert private staging directory. The existing pathname-based reader retains a documented ancestor-swap race. Broader product and platform acceptance remains open.
