# Historical change impact

The [semantic symbol lineage service](semantic-symbol-lineage.md) compares resolved imports across selected recorded endpoints, including observed declaration-file moves.

**Status** · Partial

The **Parallax: Analyze Historical Change Impact** command compares a selected recent file event with the preceding history position. The regression investigation also offers an **Impact** action for supported files between the passing and failing endpoints.

## Evidence and limits

The analysis compares exported top-level declarations in TypeScript, TSX, JavaScript, and JSX using their syntax and source text. It follows relative imports, re-exports, and literal dynamic imports or `require` calls in the later recorded state. Recorded project-local TypeScript and JavaScript aliases are also resolved. The results show changed declarations and files reachable through those import relationships. Selecting a dependent opens its historical version.

The graph is syntactic. Package resolution, computed imports, runtime behavior, full type checking, and actual effects on callers remain outside its scope. Re-exports and unsupported declaration forms can make symbol coverage incomplete. A dependency path is evidence of a source relationship, and requires further investigation to establish impact.

For changed TypeScript and JavaScript exports, the impact picker also shows references resolved by the bundled TypeScript checker. Selecting a reference opens its recorded file at the observed line. Resolution uses only supplied historical source files and recorded TypeScript configuration files. The nearest ancestor configuration supplies `baseUrl` and `paths`, including JSONC comments and wildcard mappings. The virtual filesystem never loads packages, standard libraries, network resources, or live workspace files. Relative inheritance through up to eight recorded TypeScript configurations is supported, including named base configurations and inherited aliases. Project references, package-based inheritance, unsupported resolution options, escaping paths and malformed configurations can mark coverage incomplete and prevent resolution. Removed exports and unsupported targets may have incomplete or unavailable reference results. Python retains syntax-level analysis.

Reference resolution is limited to 150 source files, 2 MiB, 200,000 visited nodes, and 200 references. Exceeding these limits marks reference coverage incomplete or unavailable. A resolved reference establishes source-level identity within this bounded model and does not prove runtime impact.

## Binding continuity across endpoints

The impact picker also compares named and named-default TypeScript exports through their imports at both recorded endpoints. A candidate requires the same consumer path, local import name and type-only status, with the TypeScript checker resolving both imports to declarations in the selected target file. An unchanged declaration name is reported as binding continuity. A renamed export is reported only when the declaration text is identical after removing its own name. The result includes declaration and consumer hashes and source locations. The picker opens the earlier or later declaration and the later consumer in the historical editor.

This evidence describes a binding observed at two endpoints. A developer may have reused the same local name for a different declaration, so neither result proves semantic identity or runtime impact. Re-exports, anonymous defaults, overloads, declaration merging, changed bodies during renames, changed consumer aliases, moved files and Python are outside this comparison. Missing anchors can produce an empty result. Ambiguous bindings and unsupported declarations make coverage incomplete.

Each endpoint is limited to 75 TypeScript and configuration files, 1 MiB of text, 100,000 statements or import entries and 200 resolved bindings. Both endpoints use the existing read-only virtual filesystem and the impact worker deadline. Changed or unavailable configuration, incomplete history, excluded paths, corrupt content and exceeded limits can make the comparison unavailable. No source text or new index is persisted.

Binding analysis supports one TypeScript project with an optional root `tsconfig.json`. TypeScript resolves `files`, `include` and `exclude` against the recorded inventory and follows imports within that inventory. JavaScript or JSX files, nested configurations, hidden or default-excluded source paths, inheritance, project references and `outDir` remain unsupported. Semantic binding analysis is withheld when project membership cannot be modeled. Identifier recovery continues to require its separately supported configuration and explicit named aliases.

## Privacy and failure behavior

The reader requires a complete original single-root baseline and a contiguous prefix of at most 5,000 events. It follows rename provenance and excludes content with an excluded origin. Current exclusions apply before content reads. Content is hash-verified and likely credentials are skipped. The source budget is 2,000 files, 512 KiB per file, and 16 MiB total. The worker has a 256 MiB old-generation heap limit and a 15-second deadline. Results are capped at 200 changed declarations and 200 dependents.

Unsupported or skipped source, unresolved relative imports or explicit aliases, and result limits mark coverage incomplete. Configuration reads share the historical source budget and are capped at 64 files of 128 KiB each. Graph cache keys include recorded configuration hashes and the resolver version. When a known configuration is excluded or unreadable, TypeScript resolution is disabled and coverage is incomplete. Import deltas are omitted when configurations differ between endpoints. Missing required history, corrupt content, cancellation, and worker failure stop the analysis. No source text or graph is persisted. No workspace file is changed.
