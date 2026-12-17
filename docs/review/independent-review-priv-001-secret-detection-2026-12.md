# Independent Review — PRIV-001 Secret Detection

- **Change:** D-015 default-on local credential heuristic and restore-path privacy guards
- **Reviewer:** Independent review agent
- **Review date:** 2026-12-14
- **Scope:** Secret detector, baseline/live capture, configuration scope, single-file/workspace/interrupted-restore flows, regression tests, and privacy/feature documentation.
- **Validation:** Read-only source review. Reviewer did not run tests; the implementation run separately records `npm run build`, `npm test`, source Extension Host, and packaged Extension Host results.

## Findings

No findings. The initial review requested changes for three issues; the follow-up review confirmed the fixes and found no new issues.

### Resolved findings

- **Critical — Restore paths bypassed secret detection:** Single-file restore, workspace restore, and interrupted recovery now check current and target text before preview or writes. The code re-reads and validates paths before backup persistence or file mutation. Integration coverage checks direct rejection and concurrent content changes during both single-file and workspace previews.
- **High — Workspace configuration could disable detection:** `parallax.secretDetectionEnabled` is machine-scoped. Both Extension Host fixtures attempt a workspace-level `false` value, and the integration suite confirms the effective value remains enabled with no workspace or workspace-folder override. Opt-out coverage writes a user setting.
- **Medium — Assignment scan stopped at a placeholder and rejected `$` values:** The detector checks every named assignment, and its value character class accepts `$`. Unit tests cover a placeholder followed by a real credential and a dollar-prefixed value.

## Follow-up review

The reviewer inspected the added adversarial workspace setting, preview-race tests, baseline setup, and updated documentation. The reviewer confirmed that the previous approval stands and reported no new issues. The follow-up was read-only and did not rerun tests.

## Limits not verified

- The reviewer did not rerun the build, unit, or Extension Host suites.
- Secret matching remains heuristic; exhaustive provider/encoding coverage is outside this review.
- No test directly attempts a `ConfigurationTarget.Workspace` API write; the fixtures place the forbidden workspace value in the saved `.code-workspace` and verify VS Code does not apply it.

## Verdict

**APPROVE**
