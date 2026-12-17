# 0009 Anchored workspace restore

## Context

The restore layer checks canonical paths and target hashes before writing. A local process can replace a parent directory between the check and a pathname-based mutation. Replacement and deletion also need a recoverable intermediate state when a concurrent file appears.

## Decision

Use directory-relative operations for local Linux and Windows workspaces. Linux opens each directory without following links and addresses children through pinned descriptors under `/proc/self/fd`. Windows uses a bounded local controller with handle-relative, no-reparse operations on fixed NTFS volumes. Unsupported environments fail closed for mutation.

Stage the existing file before replacement or deletion, verify its identity and contents, and publish the new file without replacing an unexpected destination. A journaled operation derives a deterministic backup directory from its existing temporary path. Its `file` entry holds the original endpoint. Recovery previews validate both staging artifacts against the journaled endpoint hashes before offering completion or rollback. Unexpected data is retained for inspection.

## Compatibility and failure behavior

The existing journal schema, endpoint hashes and temporary path remain readable. The backup path is derived from the validated transaction ID and relative path. Older versions can still read the journal but cannot recover the additional backup artifact. Close older hosts before using the revised restore workflow. A crash during staging can leave an artifact requiring explicit recovery. No new source text is persisted in the journal.

Linux cannot atomically compare and unlink a pathname through Node. Private staging and verification protect unexpected content from deletion. A process with the same account privileges can still move a pinned directory or modify files it can access. Windows handle sharing excludes competing writes while a target is held. The filesystem and operating system must support the required operations.

## Alternatives

Repeated pathname checks leave the original race. Overwriting a destination after a hash check can replace a concurrent edit. Refusing all existing-file recovery would remove a core workflow. The staged approach keeps recoverable evidence and stops on conflicts.

## Acceptance

Exercise parent-link swaps, unexpected target replacements, staging collisions, interrupted publication and recovery in both directions. Verify existing journals, cancellation, rollback, path validation, and the installed extension workflow. Obtain independent review before merging.
