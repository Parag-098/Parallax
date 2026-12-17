# Independent Review

- Change/PR: Claude Code boundary adapter and parallel catalog fallback
- Reviewer: Independent architecture and security reviewer
- Review date: 2026-12-17
- Scope inspected: Hook setup, authorization, payload parsing, storage, catalog fallback ordering, cancellation and resource bounds, and matching Remote WSL experiment eligibility.
- Validation performed: Source and focused test inspection. Real Claude CLI and full-suite results were not independently executed by this reviewer.

## Findings

### [LOW, corrected in source] Capture setting description names only Codex

- File/line: `package.json`, `parallax.blackBoxAgentCaptureEnabled`.
- Evidence: The setting description describes Codex turn boundaries while the same control authorizes installed Claude session-boundary hooks.
- Impact: The settings UI does not fully explain the scope of consent.
- Recommended correction: Describe both supported adapters and the metadata each retains.
- Follow-up: The settings description now names both adapters.

### [MEDIUM, mitigated in source] Fixed-slot storage has no automatic retention

- File/line: `src/core/claudeSessionBoundaries.ts`, `ClaudeSessionBoundaryStore.append`.
- Evidence: The store has 2,000 slots and refuses all new observations once full. It probes up to 2,000 links per append. Authorization is checked before probing, so revocation during a long probe can precede publication.
- Impact: Capture eventually stops, and a near-full store can delay the final consent check relative to publication.
- Recommended correction: Document the capacity and recovery procedure, and recheck authorization before each publication attempt. Consider bounded retention in a separately reviewed change.
- Follow-up: Each publication attempt rechecks authorization. The boundary viewer warns at capacity and provides a manual archive procedure. Retention remains manual.

## Questions

- None beyond the retention policy above.

## What was not verified

- Cross-platform hook delivery and filesystem race behavior were not independently executed. The supplied real CLI fixture is optional.
- Catalog fallback scans up to 100,000 directory entries and reads metadata in batches of 16. Cancellation is checked between entries and batches. Source stamp revalidation detects changes to the set of names.
- A real Remote WSL VS Code host and delegated cgroup execution were not independently exercised. The WSL gate requires a Linux host, the WSL remote name, matching distribution authority and an absolute Linux path. It does not enable SSH or other remote hosts. The existing isolation provider still requires its Linux sandbox and cgroup checks and has no ordinary-runner fallback.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UPS

## Rationale

The adapter retains only workspace-scoped hashed session identity, boundary kind and observation time. It requires a matching root and recent consent control. Catalog ordering uses timestamp and ID tie breaks consistently with its cursors, with bounded parallel reads and conservative incomplete results on cancellation or invalid metadata.

The WSL gate and its accepted and rejected URI cases were inspected alongside the existing provider invocation and cancellation paths. No new critical or high issue was identified in this scope.
