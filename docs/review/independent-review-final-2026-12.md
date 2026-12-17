# Independent Review

- Change/PR: Current Parallax working tree
- Reviewer: Fresh independent review context
- Review date: 2026-12-17
- Scope inspected: VSIX acceptance runner, installed activation smoke test, Windows host launcher, managed memory policy and file identity checks, and selective-recovery verification linkage. Read the architecture, repository guide, relevant feature specifications and review protocol.
- Validation performed: Source inspection and verification of the dependency's exported launcher functions. Full builds and host tests are separate acceptance gates.

## Findings

### [MEDIUM, corrected and rechecked] Verification record compatibility

- File/line: `src/core/verification.ts`, verification start record validation.
- Evidence: The in-progress change added a recovery field to a schema-version-one record. The previous reader rejects unknown fields.
- Impact: Downgrading could make the existing verification JSONL sidecar unreadable.
- Recommended correction: Preserve the original record shape and store recovery associations separately, with validated references and failure tests.
- Follow-up: The original verification record shape is preserved. A bounded separate recovery-link sidecar validates matching workspace, complete before endpoint, session and sequence ceiling. The optional sidecar is checked for regular single-link file identity. Corrupt sidecars leave ordinary verification history readable. Archive previews disclose that recovery associations are omitted. The implementer added compatibility, corruption, partial-write and link tests.

### [MEDIUM, corrected and rechecked] Canonical paths for recovery links

- File/line: `src/core/verification.ts`, `readRecoveryLinks`.
- Evidence: Comparing the resolved path directly with its lexical absolute path rejects legitimate macOS temporary paths under `/var` when they resolve under `/private/var`.
- Impact: Valid recovery associations could be unavailable on macOS.
- Recommended correction: Compare with the canonical trusted root and expected filename while rejecting links at the root and file.
- Follow-up: Source now uses the canonical root, checks file identity and rejects linked roots and files. A symlinked-ancestor regression was added.

The VSIX runner installs into a fresh profile and checks the installed extension ID and version. The activation smoke test verifies the canonical installed path, activates that extension and observes baseline, captured content hash and session-end. The broader suite runs separately in a disposable copy. Windows host launching uses direct argument arrays without shell interpretation. Managed-memory policy is rechecked under the write lock, and note reads reject hardlinks and changed file identities.

## Questions

- None at this stage.

## What was not verified

- Hosted CI, macOS behavior, interactive consent and native visual accessibility were not executed by this reviewer.
- Path-based operations retain the documented concurrent parent-symlink limitation.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The reported compatibility and canonical-path findings have source corrections. The review found no remaining high or critical issue in the inspected scope. Test execution and platform acceptance remain separate gates.

## Local AI prompt follow-up

The updated explanation prompt removes unrelated example content and retains the existing loopback-only transport, bounded responses, secret filtering and evidence-ID validation. The optional local inference exercise now checks two synthetic observations. Its text matching is heuristic and does not establish semantic grounding. No security or compatibility finding was identified in this change. Builds were not run by the reviewer.
