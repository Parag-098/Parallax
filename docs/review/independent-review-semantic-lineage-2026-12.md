# Independent review of semantic lineage and maintenance

## Findings

**High · Semantic resolution can silently change under exclusions.** `visibleReferences` removes excluded paths before constructing the virtual TypeScript project. If an excluded `src/foo.ts` exists alongside visible `src/foo.tsx`, an import of `./foo` resolves to `foo.ts` in the real project and to `foo.tsx` in the filtered project. A focused Node probe against the compiled lineage service and TypeScript's resolver produced `actualResolution=src/foo.ts`, `visibleLineages=1`, `status=bounded`. The returned continuity claim is incorrect. Preserve excluded source names as resolution blockers without reading their content, or withhold analysis whenever relevant TypeScript paths are excluded. Add a regression for extension precedence and aliases.

**High, conditional · Garbage collection cannot cover unleased content publication.** The current recorder holds a persistent lease, and maintenance holds the same lease plus supported sidecar locks. Legacy `HistoryStore.storeContent` and `append` calls can each acquire and release a separate temporary lease. A caller can store content, allow a confirmed GC to quarantine it, then append a reference to the missing blob. The append does not check blob presence. This is documented as a limitation, and operators are told to close other writers, but an unleased current API caller can still trigger it. Require a persistent lease for publication of content-bearing events, or validate referenced blobs under the append lease and fail before publishing. Older versions and external writers remain outside the protocol.

## Review scope

The semantic service bounds endpoints, source bytes and file counts, runs the compiler in a time-limited worker with a virtual filesystem, checks current visibility and secret detection before source loading, and does not persist analysis. The extension uses a fixed command mapping and validates webview action shape. The interactive flow rechecks workspace and policy context before navigation. No direct path from a webview message to arbitrary file reads was found in the reviewed flow.

The maintenance review covered recorder, verification and memory lock interoperability, sidecar validation, retained hash references, journaled quarantine and separately confirmed purge. Unsupported sidecars and busy locks fail closed. Filesystem path races and older writers bypassing the protocol remain documented limitations. No full test suite was run for this review.
