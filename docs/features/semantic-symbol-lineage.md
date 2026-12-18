# Historical semantic symbol lineage

**Status** - Partial

Use **Parallax: Trace Semantic Symbol History** or **Trace semantic history** in Workspace Tools. The result lets you inspect a declaration or a resolved import witness at each endpoint. Select two to six increasing sequence numbers and the declaration path at each point. Choose a result and an endpoint to open its recorded declaration in a read-only editor.

Use **Parallax: Explore Structural Symbol History** to inspect syntax changes in a recorded file. For unsupported languages, choose a file to search its recorded text. You can also enter an exact history path, including one absent from the recent event list. Supported files offer text search when no declaration changes are found. Search is case-insensitive, bounded and resumable. Results are limited to the selected session and exact path, respect current exclusions and open verified historical content read-only. Text matches provide no symbol identity evidence.

The bounded lineage service compares two to six recorded TypeScript project states. It follows a named import or a named default export only when the TypeScript checker resolves the same consumer path and type-only status to a top-level export at every selected endpoint. The declaration file can change when the caller supplies the observed path at each endpoint. A move or rename can use identical declaration text after removing the declared name. For functions, an unchanged, nonempty body unique among the target file's exported functions can also support a candidate when the signature changes. A same-name declaration in the same file may change its body.

The output contains the sequence, path, declaration name and location, content hash, and consumer witness hashes, local names and import lines for each endpoint. A changed local alias can be followed when the checker-resolved declaration evidence yields a unique match in the same consumer at each adjacent endpoint. Ambiguous matches are withheld. Each transition records its evidence basis as same-binding, same-declaration, same-body or same-consumers. Same-body and same-consumers are weaker continuity candidates and do not authorize rename recovery. Conflicting one-to-many or many-to-one mappings are withheld. A stable import and matching declaration text provide continuity evidence. Developers can reuse names, retarget imports or copy declarations, so the result does not establish unique semantic identity or runtime behavior.

For a renamed declaration whose body also changed, same-consumers requires the same target file and declaration kind, the old name no longer exported, the new name not previously exported, and at least two distinct consumer paths with distinct content hashes at both endpoints. Each consumer must retain its local import name and type-only status and resolve to the corresponding declaration. This is evidence of coordinated changes and can also result from replacing an API. It never authorizes automatic identifier recovery.

## Scope and failure behavior

- The history service reconstructs each endpoint from a complete original single-root baseline and at most 5,000 contiguous events. Current exclusions and rename provenance apply before reading content. Excluded source is outside the analysis.
- Each endpoint allows at most 75 TypeScript/configuration files, 1 MiB of text, 100,000 statements or import entries, and 200 resolved bindings. Individual stored files are capped at 512 KiB.
- A worker uses a 256 MiB old-generation heap limit and a 15-second deadline. Cancellation terminates the worker. Local storage reads are bounded and cancellation is checked between reads.
- The nearest recorded `tsconfig.json` may use bounded `files`, `include` and `exclude` selectors. TypeScript computes the root files against a virtual inventory of recorded paths. Separately configured subtrees are analyzed independently. Up to four independently configured projects can contribute direct relative or explicit `paths` alias imports of a standalone target with direct exports and no module dependencies. Up to four named or wildcard re-export edges within the consumer's project can also lead to that target. Each consumer is checked with its own recorded configuration and resolver, including inherited aliases and fallback order. Discovery inspects at most eight candidate projects. Re-export chains through a third project, explicit `rootDir` settings and targets with imports remain unsupported. Selectors cannot escape the recorded root. Excluded source is never read from the live workspace.

Configuration inheritance supports up to eight recorded configurations. Relative paths and uniquely named workspace packages are supported. Package resolution requires the recorded root `package.json` and every declared workspace package manifest. Workspace patterns support literal segments and whole-segment `*`. Package entries must name a `tsconfig*.json` file through the `tsconfig` field, an explicit subpath, or the default `tsconfig.json`. Missing or ambiguous manifests, package exports, version mappings, unsupported patterns and output layouts make the project unavailable. No installed packages or `node_modules` are consulted.
- Recorded project references support a bounded source-only case. A consumer may directly reference a recorded `tsconfig.json` with `composite: true` and import a target selected as a root by that project. The reference graph is limited to eight configurations and rejects cycles, duplicate references, missing or escaping paths, disabled declaration emission and `noEmit` projects. The referenced target must have standalone exports and no explicit `rootDir` or `outDir`. This analysis follows direct source imports and explicit path aliases. It does not reconstruct build outputs, resolve package entry points, or follow transitive project references. Configurations using those features remain unavailable.
- The virtual compiler host uses only verified recorded text. It never reads live files, installed packages or the network. A TypeScript project with supported recorded configuration is required. JavaScript, unsupported cross-project imports, unsupported module formats and ambiguous bindings can make the result incomplete or unavailable.
- A hidden source file can shadow a visible module during resolution. Semantic analysis is unavailable when the recorded inventory contains a hidden source, without reading its content.
- Anonymous default exports, namespace re-exports and declaration merging remain unsupported. Named default function and class declarations are supported. Up to four named or wildcard re-export edges can be followed when every edge resolves to the selected declaration and each barrel has no conflicting exports. Wildcards exclude `default` and require a unique checker-resolved source for the requested name. Competing wildcard sources, explicit shadowing, unresolved wildcard modules, cycles and longer chains are withheld. A type-only edge requires a type-only consumer import. Moved functions with changed signatures require a unique unchanged body. Renames with changed bodies require the independent consumer evidence described above. The service follows selected endpoints, so changes between them can be missed.
- No source, symbol index or analysis result is persisted. No workspace files are changed. Missing or corrupt history and cancellation stop the analysis. Existing event schemas remain unchanged.
- An unsupported project with a potentially target-directed alias makes coverage incomplete. Unknown inherited or malformed configurations also make coverage incomplete when their sources contain bare imports. Known unrelated mappings are ignored. Incomplete evidence cannot authorize rename recovery.

## Acceptance

Focused tests cover multi-endpoint moves and renames, modified same-name declarations, ambiguous mappings, unsupported projects, cancellation, and policy-filtered historical loading. Tests cover direct composite references, invalid and cyclic references, nested project boundaries, selector membership, imported dependencies, unsafe selectors, named default exports, and bounded named and wildcard re-export chains within and across the target and consumer projects. Build-output resolution and broader module resolution remain open.

A consumer path change can also be followed when the complete consumer text is identical and unique among the recorded project sources at both endpoints. Each endpoint retains its observed consumer path. This is a move candidate and may represent a copy followed by deletion. Changed consumer text across a move can use the unique declaration-outline candidate described below.

A moved consumer whose body changed can be a continuity candidate when its
local import name and type-only status remain stable and its top-level
declaration outline is unique in both recorded inventories. The outline
requires at least two named declarations and preserves their kinds and export
status. The witness shows this as same-declarations. Copies and conflicting
mappings are withheld. Declaration bodies and runtime behavior can still
differ, so this evidence does not establish identity or authorize recovery.

## Recorded configuration inheritance

Semantic analysis supports relative and uniquely named recorded workspace-package
`tsconfig*.json` inheritance, up to eight configurations. Inherited `baseUrl`
and `paths` retain their declaration directories. Missing, cyclic, ambiguous
and escaping configurations leave evidence unavailable. Package imports need an
explicit path alias. Cross-project output layouts remain unsupported, including
inherited `rootDir` and `outDir`.
