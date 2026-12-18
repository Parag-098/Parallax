# Workspace inventory

Baseline capture enumerates directories incrementally, with a global limit of
50,000 visited entries per root. Eligible files are admitted in sorted path
order under the file and byte budgets. Excluded storage, unsupported text and
credential-like content follow the existing capture policy.

Cancellation stops enumeration and content reads and rejects the inventory.
The caller must discard the result of a cancelled scan. A root or exclusion
policy change during capture cancels the baseline attempt. Limits, inaccessible
directories, symlinks and read races can leave the inventory incomplete.
The result carries completeness and bounded omission information.

The traversal retains candidate paths up to the entry limit. It does not
promise a complete snapshot of a workspace changing during enumeration.
Baseline capture shares the 5,000-file and 64 MiB byte budgets across workspace
roots. Exhausting either budget marks the baseline incomplete. No schema or
content hash representation changes.
