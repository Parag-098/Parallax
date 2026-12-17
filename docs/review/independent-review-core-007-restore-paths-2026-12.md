# Independent Review — CORE-007 restore path validation

- **Change:** Platform-aware restore path validation and target alias rejection
- **Reviewer:** Separate read-only agent
- **Review date:** 2026-12-14
- **Scope inspected:** `AGENTS.md`; architecture sections on reconstruction and restore; Safe Workspace Recovery specification; ADR 0004 and D-011; restore and path-safety helpers; related tests; persisted event parser diff.
- **Validation performed by reviewer:** Targeted restore tests (4 passing on Windows). The reviewer did not rerun the full suite, build, or Extension Host integration.

## Finding and response

### [LOW] Decision status and acceptance checklist were stale

- **Evidence:** ADR 0004 still said proposed, and the safe-workspace-recovery path acceptance item was unchecked after implementation.
- **Response:** Updated ADR 0004 to “Accepted and implemented after independent review,” changed D-011's status, and marked the feature acceptance item complete.

## Final review

- **Findings:** No unresolved findings.
- **Verdict:** **APPROVE WITH NON-BLOCKING FOLLOW-UPS**; the sole low documentation-status finding is corrected above.
- **Rationale:** Restore now validates canonical relative paths, Windows drive/ADS syntax, invalid characters, device names, trailing dots/spaces, and duplicate targets before writes. Windows and macOS use platform-specific case keys; macOS keys also handle Unicode normalization and expansion aliases. Persisted event parsing is unchanged, so older histories remain readable. Static symlink target and ancestor checks are covered.

## Not verified

- The reviewer did not run the full suite, build, or Extension Host tests; the implementer records those checks separately.
- No filesystem restore operation ran on macOS. Platform-independent tests exercise the macOS key behavior.
