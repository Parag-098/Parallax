# ADR 0004: Platform-aware restore path validation

- **Status:** Accepted and implemented after independent review
- **Date:** 2026-12-14

## Problem

The restore helpers use `path.resolve()` and ancestor checks to keep writes inside the selected workspace. Their input checks do not fully describe portable slash-separated history paths, Windows drive-relative paths, alternate data streams, reserved device names, or aliases such as `a//b` and `a/./b`. Workspace restore also compares duplicate targets by their original spelling, which can miss case aliases on Windows.

## Constraints and goals

- Keep schema-v1 event paths and ordering unchanged. Existing history must remain readable and searchable.
- Reject unsafe or unrepresentable restore targets before the first workspace write.
- Keep POSIX-valid names available on POSIX; apply Windows-specific filename restrictions only to Windows restore targets.
- Preserve the current preview, conflict preflight, atomic replacement, rollback, and static symlink checks.
- Do not claim to eliminate concurrent parent-directory swaps with path-based Node filesystem APIs.

## Decision

Add a small core path-safety helper used at restore boundaries. Require a nonempty canonical slash-separated relative path with no NUL, leading separator, backslash, empty segment, `.` segment, or `..` segment. For Windows restore, also reject drive/ADS colons, invalid Windows filename characters, trailing dot/space, and reserved device names. Derive duplicate-target keys from validated paths. Windows uses one-code-point uppercase/lowercase mappings, which catches aliases such as Greek sigma/final sigma without treating the multi-character expansion `ß` → `ss` as a Win32 alias. macOS keys use NFD normalization and expanding Unicode uppercase/lowercase mappings to catch composed/decomposed and case-fold aliases. This conservatively handles the common case-insensitive macOS volume configuration. Keep persisted event validation separate so older POSIX history remains readable even when a particular path cannot be restored on another platform.

The restore flow remains: extension request → historical references/content integrity checks → validated plan → canonical path preflight and conflict checks → confirmed atomic file operations → rollback on partial failure. The path helper owns only lexical validation and target identity; restore continues to own filesystem containment, symlink checks, conflict detection, and writes.

## Alternatives considered

- **Rely on `path.resolve()` alone:** rejected because drive-relative paths, Windows alternate data streams, reserved device names, and case aliases do not all appear as a simple traversal after normalization.
- **Strengthen the persisted event parser globally:** rejected because that would mark some valid older POSIX filenames as corrupt and would change history readability across platforms.
- **Use OS-specific handle-relative no-follow operations:** not selected for this increment because Node does not provide a portable directory-handle rename API. The existing concurrent parent-swap residual remains documented.

## Compatibility, failure, and privacy

No event, snapshot, checkpoint, hash, or content schema changes. Inspection and search remain available for all records the current reader accepts. A restore for a path invalid on the current target platform fails during preflight and makes no workspace changes. No additional content is captured, and no network or external service is introduced. The implementation remains local-first.

## Acceptance criteria

- POSIX and Windows lexical cases are tested independently of the host platform.
- Restore rejects traversal, absolute/drive-relative paths, NULs, alternate data streams, Windows reserved names, and noncanonical path segments before mutation.
- Windows restore plans reject Unicode simple-case aliases; macOS plans reject case-fold and NFD normalization aliases before mutation.
- Existing static symlink and workspace-containment tests remain green.
- The spec and architecture describe the remaining parent-swap TOCTOU limitation.
