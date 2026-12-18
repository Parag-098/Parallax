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

## Alembic revisions

The same explicit review also recognizes conventional
`alembic/versions/*.py` files with a direct `from alembic import op` import
and an undecorated, parameterless `upgrade()` function. It compares direct,
unconditional `op.drop_table`, `op.drop_column`, `op.drop_constraint` and
`op.drop_index` calls with positional, unescaped string literals. Calls in
`downgrade()` are excluded. Quoting style and whitespace do not affect the
comparison.

Python is parsed locally and never executed. Dynamic arguments, aliases,
shadowed imports, conditional operations, `op.execute`, batch operations and
other unsupported syntax leave coverage incomplete. An incomplete predecessor
prevents a claim that a drop is new. Supported direct drops in a partially
understood current revision can still be reported. SQL and Alembic share the
same verified lineage, read limits and severity setting. Results retain event
references only, without source text, names or fingerprints.
