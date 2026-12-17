# ADR 0001: Keep New Activity Domains Separate from Schema-v1 Events Initially

- Status: Accepted as a migration direction; validate each feature before implementation.
- Date: 2026-12-13

## Context and problem

The current event stream is schema v1 and older Parallax versions reject unknown event kinds. The target product needs verification, task/diagnostic/agent observations, experiment logs, and policy findings without silently reinterpreting existing history.

## Decision

Keep schema-v1 file/session/Git events unchanged. Prefer a separately versioned sidecar per new domain, linked by workspace/session/state identifiers. Move data into the primary event stream only if a documented migration provides old-reader behavior, rollback, and tests.

## Alternatives considered

- Add new event kinds under schema v1: rejected because old versions reject unknown kinds.
- Bump the entire event schema immediately: rejected because the source does not yet require changing existing event semantics and migration scope would grow.
- Use an embedded database now: deferred until measured search/index needs justify dependency, packaging, and migration costs.

## Consequences and trade-offs

- Older extensions can ignore new sidecars and continue reading prior events.
- Cross-domain queries need explicit joins by validated IDs and may require rebuildable local indexes.
- Sidecar append/recovery, retention, migration, and consistency need tests before any feature is marked implemented.

## Security and privacy implications

Sidecars remain under local extension storage, use minimal versioned payloads, and are subject to bounded writes and secret minimization. Workspace paths and IDs remain untrusted at read boundaries.

## Data migration and compatibility

No existing data is rewritten. Unknown or corrupt sidecar versions fail explicitly and do not block reading schema-v1 history. A future conversion must be additive or transactional and include old fixture tests.
