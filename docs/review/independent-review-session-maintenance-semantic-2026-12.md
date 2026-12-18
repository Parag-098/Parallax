# Session maintenance and semantic evidence review

## Scope

Independent read-only reviews covered guarded closed-session deletion and recovery, event-linked memory handling, the Windows-to-WSL causal isolation bridge, and bounded direct cross-project TypeScript evidence. The review covered the implementation and focused tests. Full platform and hosted results are recorded in [final status](../../FINAL_STATUS.md).

## Findings and disposition

- The storage review verified exact event, session, sequence and optional file/checkpoint links against the validated archive. Private backup bytes and hashes are revalidated during recovery. Unrelated notes are retained, indirect links and unknown sidecars are refused, and the memory writer lock spans planning, mutation and recovery. Conflicting restored bytes are preserved.
- The WSL review checked explicit distribution selection, delegated user scopes, bounded execution and cleanup, and refusal when isolation cannot be established. The real Windows-to-WSL probe covered passing, failing, cancellation and cleanup cases.
- The semantic review checked each consumer against its own recorded TypeScript configuration. A follow-up review approved the corrected project discovery and declaration-file resolution. Tests cover unrelated configurations, excluded consumers and unsupported cross-project references.

The reviewers reported no unresolved critical or high findings within these scopes. The reviews do not establish universal attribution, unrestricted sidecar deletion, package-based TypeScript resolution, or security of arbitrary test programs.

## Verification-aware follow-up

The follow-up storage review checked exact single-root replay fingerprints, full original verification backup validation, unrelated-row preservation and interrupted replacement recovery. A queued start against schema-less history was fenced against deletion. The semantic follow-up checked bounded direct cross-project imports and configured path aliases. Invalid configuration and ambiguous resolution fail closed. Focused tests and the full platform suites passed after corrections.

## Diagnostic and attribution follow-up

Independent review verified read-only diagnostic session lookup for schema-less storage and recovery, writer fencing, exact session links and backup disclosure. A preview migration finding was corrected. Attribution now rejects stale endpoint matches and treats overlapping task windows as ambiguous. The reviewer also checked opt-in JUnit file identity and backward-compatible defaults. Node 22 omits file attributes, which the regression covers as incomplete evidence.
