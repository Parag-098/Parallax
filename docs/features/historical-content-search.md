# Historical Content Search

**Status** Partial. The command searches local recorded text and the original workspace baseline within the bounds below. It cannot recover versions removed by retention.

## Behavior

**Parallax: Search Historical Content** accepts literal, case-insensitive terms. All terms must match the same content version. The query also accepts `path:`, `kind:` or `type:`, `session:`, `after:` and `before:` filters. `checkpoint:` is unsupported. Text is decoded as strict UTF-8 and compared without normalizing Unicode or line endings.

Results point to the exact session, sequence and path. The original workspace baseline uses its `workspace-baseline` event at sequence 2, with content references from the fingerprint-validated snapshot at that sequence. Selecting a result opens the existing read-only historical document. A missing or corrupt reconstruction produces an error and leaves the workspace unchanged.

## Bounds and coverage

- Search processes at most 100 matching sessions, 25,000 event sequence positions, 500 unique content blobs, 2 MiB per blob, 32 MiB total content and 200 results.
- The original baseline is read directly by its exact snapshot name. Each manifest is limited to 4 MiB and 5,000 files, with 16 MiB of manifest reads per search. Later snapshots are not treated as observed versions.
- The catalog supplies its newest 1,000 session references. When that catalog is incomplete, a read-only directory walk can discover older sessions. It examines at most 8,192 directory entries and opens at most 2,000 additional matching session records. Directory changes, unreadable records and reaching either bound leave coverage incomplete. Session filters apply before the 100-session work cap.
- Missing, corrupt, oversized or invalid-UTF-8 content is skipped and reported as incomplete. The storage reader verifies SHA-256 before a match or snippet is produced. Cancellation is checked between reads and discards partial results.
- When exclusions or multiple workspace roots are configured, the search follows visible path history conservatively. A rename from an excluded path cannot expose the destination content. A gap or an unavailable earlier path history can prevent inspection of later versions and is reported as incomplete provenance. A newly observed create can establish a fresh visible path.

## Privacy and compatibility

The command is user-invoked and performs no network requests. Queries, snippets and results stay in memory. Exclusions apply before blob reads and are checked again before navigation. A root prefix is removed for matching only when it identifies an active multi-root folder. Single-root paths that resemble prefixes remain literal.

No event or content schema changes. The rebuildable catalog remains unchanged. Exact snapshot reads use the existing snapshot fingerprint and bounded regular-file reader. Older histories without the original baseline or complete path lineage may have incomplete coverage.

## Verification

`test/historicalContentSearch.test.ts` covers baseline-only navigation, excluded rename origins, bounded discovery beyond the catalog head, invalid manifests, event versions, Unicode, corruption, limits and cancellation. The existing source Extension Host integration exercises command routing and exclusion changes during selection. Manual keyboard and theme behavior remains unverified. The historical event-only benchmark predates baseline and catalog discovery coverage.

## Limits

Search covers the recent bounded event window and the original baseline. It does not search removed events, arbitrary snapshot versions, terminal output, agent prompts or external providers. Directory order can prevent discovering older sessions when the walk limit is reached. No semantic or symbol analysis is performed.
## Path interpretation

Single-root paths are literal, including names beginning with an `@` and
twelve hexadecimal characters. Multi-root namespaces are interpreted only
when the workspace has multiple roots. Current exclusions apply to the full
single-root path before any content is read.
