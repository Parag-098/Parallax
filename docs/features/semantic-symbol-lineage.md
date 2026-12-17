# Historical semantic symbol lineage

**Status** · Partial

Use **Parallax: Trace Semantic Symbol History** or **Trace semantic history** in Workspace Tools. Select two to six increasing sequence numbers and the declaration path at each point. Choose a result and an endpoint to open its recorded declaration in a read-only editor.

The bounded lineage service compares two to six recorded TypeScript project states. It follows a named import or a named default export only when the TypeScript checker resolves the same consumer path and type-only status to a top-level export at every selected endpoint. The declaration file can change when the caller supplies the observed path at each endpoint. A move or rename can use identical declaration text after removing the declared name. For functions, an unchanged, nonempty body unique among the target file's exported functions can also support a candidate when the signature changes. A same-name declaration in the same file may change its body.

The output contains the sequence, path, declaration name and location, content hash, and consumer witness hashes, local names and import lines for each endpoint. A changed local alias can be followed when the checker-resolved declaration evidence yields a unique match in the same consumer at each adjacent endpoint. Ambiguous matches are withheld. Each transition records its evidence basis as same-binding, same-declaration or same-body. Same-body is a weaker continuity candidate and does not authorize rename recovery. Conflicting one-to-many or many-to-one mappings are withheld. A stable import and matching declaration text provide continuity evidence. Developers can reuse names or copy declarations, so the result does not establish unique semantic identity or runtime behavior.

## Scope and failure behavior

- The history service reconstructs each endpoint from a complete original single-root baseline and at most 5,000 contiguous events. Current exclusions and rename provenance apply before reading content. Excluded source is outside the analysis.
- Each endpoint allows at most 75 TypeScript/configuration files, 1 MiB of text, 100,000 statements or import entries, and 200 resolved bindings. Individual stored files are capped at 512 KiB.
- A worker uses a 256 MiB old-generation heap limit and a 15-second deadline. Cancellation terminates the worker. Local storage reads are bounded and cancellation is checked between reads.
- The nearest recorded `tsconfig.json` may use bounded `files`, `include` and `exclude` selectors. TypeScript computes the root files against a virtual inventory of recorded paths. Separately configured subtrees are analyzed independently, and imports crossing their boundaries are withheld. Selectors cannot escape the recorded root. Inheritance, project references and unsupported options remain unavailable. Excluded source is never read from the live workspace.
- The virtual compiler host uses only verified recorded text. It never reads live files, installed packages or the network. A TypeScript project with supported recorded configuration is required. JavaScript, cross-project imports, unsupported module formats and ambiguous bindings can make the result incomplete or unavailable.
- A hidden source file can shadow a visible module during resolution. Semantic analysis is unavailable when the recorded inventory contains a hidden source, without reading its content.
- Anonymous default exports, wildcard re-exports, declaration merging, moved consumers and renamed declarations with changed bodies remain unsupported. Named default function and class declarations are supported. Up to four explicit named re-export edges can be followed when every edge resolves to the selected declaration and each barrel has no conflicting exports. Cycles, unresolved edges and longer chains are withheld. A type-only edge requires a type-only consumer import. Signature changes on moved or renamed functions require a unique unchanged body. The service follows selected endpoints, so changes between them can be missed.
- No source, symbol index or analysis result is persisted. No workspace files are changed. Missing or corrupt history and cancellation stop the analysis. Existing event schemas remain unchanged.

## Acceptance

Focused tests cover multi-endpoint moves and renames, modified same-name declarations, ambiguous mappings, unsupported projects, cancellation, and policy-filtered historical loading. Inherited configurations, project references and broader module resolution remain open. Tests cover nested project boundaries, selector membership, imported dependencies, unsafe selectors, named default exports and bounded explicit re-export chains.
