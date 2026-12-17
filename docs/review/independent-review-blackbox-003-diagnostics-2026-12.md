# Independent Review — BLACKBOX-003 Diagnostic Observations

- **Change:** Bounded, opt-in VS Code diagnostic severity sidecar and timeline overlay.
- **Reviewers:** Three separate reviewer contexts; the final follow-up reviewer did not implement the change.
- **Review date:** 2026-12-15.
- **Scope inspected:** Diagnostic persistence and retention, candidate coalescing/bounds, workspace and exclusion checks, shutdown and workspace lifecycle, timeline contract, setting, tests, and related feature/privacy/architecture documentation.
- **Validation performed:** Reviewers inspected source and tests read-only. Implementer validation: `npm run build` passed; `npm test` reported 169 passing and one POSIX-only pending on Windows; `npm run test:integration` passed on Windows / VS Code 1.150.0; `npm audit` reported zero vulnerabilities. Reviewers did not rerun commands. Packaged-host validation is recorded separately in release acceptance after rc61 packaging.

## Findings

No open findings.

### Resolved findings

- **Medium — Unbounded diagnostic URI scan.** The first review found that excluded-only or out-of-workspace batches could be scanned synchronously without a cap. `DiagnosticUriCandidateWindow` now inspects at most 200 candidates cumulatively per 500 ms window, marks skipped candidate input as truncated when a sample is retained, and resets on timer take or lifecycle clear. A later reviewer asked for direct coordinator coverage; unit tests now cover excluded-only batches across multiple notifications, skipped candidates, empty batches, and a fresh budget after take. A fresh follow-up review approved with no remaining findings.

## Questions

None.

## What was not verified

- Manual visual and accessibility review of the timeline panel.
- Diagnostic capture across an actual extension-host restart.
- Wall-clock timer behavior during a real extension-host shutdown.
- Packaged VSIX behavior; recorded in the rc61 release evidence.

## Verdict

**APPROVE.**

## Rationale

The separate sidecar preserves the schema-v1 event and existing sidecar contracts. The observer stores only bounded severity counts and identity/time metadata, checks trusted local workspace and current exclusions, coalesces and caps candidate/diagnostic work, and fails closed without blocking file or task history when its data is corrupt. The selected-session webview validates and bounds rows and discloses the limits of zero counts. The follow-up review confirmed the cumulative candidate budget and deterministic regression coverage.
