# Migration change review

The explicit session risk review compares bounded SQL batches in a visible
recorded version with its verified predecessor. A first-observed creation can
be inspected against an empty predecessor, with incomplete coverage unless a
prior deletion or rename established absence. Baselines can omit paths excluded
at recording time. A signal identifies an event when the count of a potentially
destructive batch increases. Comments, whitespace and common keyword case are
ignored. Identifier and quoted-value case is preserved. SQL and fingerprints
remain in memory and are omitted from the result.

The review reads at most 128 distinct blobs, 2 MiB each and 8 MiB total. It
honors current exclusions, validates content hashes and requires established
prior-path provenance. Missing predecessors, malformed or oversized input,
read failures and exhausted limits leave coverage incomplete. Cancellation
stops the review without changing history.

The lexical classifier covers the forms described in
`agent-observability-and-risk.md`. Statements without separators and nested
queries may be treated as a single batch, so an unrelated edit within that
batch can produce a warning. Dialect-specific or generated SQL may be missed.
Nontrivial SQL Server `GO` repetition counts leave coverage incomplete.
The signal cannot establish deployment impact or reversibility.
