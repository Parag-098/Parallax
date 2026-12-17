# Independent Review

- Change/PR: Historical content and symbol search exclusions, risk review exclusions, and asynchronous controller pipe handling
- Reviewer: Independent review agent
- Review date: 2026-12-15
- Scope inspected: Historical path visibility, content and symbol search, extension command lifecycle, risk analysis and content scanning, Windows job controller and verification execution, relevant tests and feature documentation.
- Validation performed: `npx tsc -p tsconfig.test.json` passed. Focused search, risk, and verification tests passed with 82 passing and 1 POSIX-only pending. After the risk corrections, compilation and focused risk tests passed with 24 passing.

## Findings

### [MEDIUM] Legacy sequence-zero risk events rejected — resolved

- File/line: `src/core/riskAnalysis.ts`, `readRecentRiskEvents` and `analyzeSessionRiskSignals`.
- Evidence: The original risk reader and evaluator rejected sequence zero, although the persisted event reader accepts it. A legacy session containing such an event could not be reviewed.
- Impact: Risk review failed for an otherwise readable legacy session.
- Recommended correction: Accept sequence zero and stop paging at the history floor. The updated regression test exercises a full page beginning at zero and confirms analysis succeeds.

### [MEDIUM] Current exclusions did not cover risk metadata evidence — resolved

- File/line: `src/extension.ts`, `reviewSessionRiskSignals`, and `src/core/riskAnalysis.ts`, `analyzeSessionRiskSignals`.
- Evidence: Previously recorded paths could appear in metadata signal evidence after a new exclusion was configured. Rename evidence can include both endpoints.
- Impact: Review could disclose an excluded path and count it toward a signal.
- Recommended correction: The updated evaluator validates events before omitting those with either endpoint excluded. The command uses the same visibility for content scanning and cancels when the exclusion policy or workspace context changes. A regression test checks counts and evidence for excluded paths and renames.

## Questions

- None outstanding.

## What was not verified

- The full test suite, packaged VSIX, and live Extension Host were not rerun in this review.
- The asynchronous pipe test exercises the shared controller's initial write failure. The verification caller's failure and shutdown handling was inspected, but a separate injected EPIPE test of that caller was not run.
- Cross-platform behavior beyond the Windows focused run was not independently tested.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

Current exclusions are applied before bounded, hash-verified historical reads and rechecked by command navigation. Risk evidence and content scanning now omit excluded endpoints. The two compatibility and privacy findings above were corrected and covered by focused tests. The shared controller installs an error listener before its initial write, while verification marks a pipe failure and initiates shutdown. Additional direct caller-level EPIPE coverage would strengthen the regression test.
