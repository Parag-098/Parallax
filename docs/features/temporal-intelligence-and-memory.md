# Feature: Temporal Intelligence and Memory

- Status: Partial.
- Related features: [History Search](history-search.md), [Content Storage](content-storage-and-reconstruction.md).

## Bounded semantic lineage

The TypeScript checker can trace named-import witnesses across two to six recorded endpoints, including unchanged-body moves and renames. Hidden sources, ambiguity and unsupported projects fail closed. The result provides continuity evidence without establishing unique semantic identity. See [semantic symbol lineage](semantic-symbol-lineage.md) for limits and recovery behavior.

The structural history command also distinguishes bounded TypeScript, JavaScript and Python signature, body, structural, and formatting/comment changes. See [historical structure details](historical-structure-details.md).

## Problem

File-level history does not directly answer where a symbol existed, what changed it, or which prior attempts and verified states are relevant.

## Goals

- Search current and historical recorded content with bounded, deterministic results.
- Add language-aware symbol/function history only for explicitly supported grammars.
- Store local project notes as evidence-linked references to events, files, checkpoints, or verification records.

## Non-goals

- Claiming semantic understanding for unsupported languages or incomplete capture.
- Replacing Git, language servers, or source-control search.
- Persisting unconstrained generated summaries as authoritative facts.

## User workflow

The user searches text or a supported symbol, filters by time/session/path, and opens an evidence-linked historical version. Local memory results show the source references and whether they still resolve.

## Data and integration changes

Indexes are rebuildable accelerators. Search results return stable session/event/path/sequence IDs. Symbol records include parser/language version and content hash. Memory entries include schema version, user/local source, timestamps, evidence IDs, and stale status.

## Privacy and security

All content and indexes remain local. Exclusions apply to every index path. Search snippets are displayed from verified blobs only. No external AI call is required.

## Failure behavior

Missing/corrupt blobs, unsupported syntax, incomplete manifests, stale references, and index rebuild failure are explicit. The source history remains authoritative; index corruption must not change results silently.

## Acceptance criteria

- [ ] Search can find a deleted historical text and returns the exact reconstructable point.
- [ ] Results are bounded, stable, cancellable, and safe for large sessions.
- [ ] Supported symbol search returns content-hash-backed evidence; unsupported syntax is labeled.
- [ ] Every memory item links to resolvable project evidence or is marked stale.
- [ ] Excluded paths never enter indexes or snippets.

## Test strategy

Test multi-session, rename/delete, Unicode, corrupt index rebuild, cancellation, bounds, parser errors, stale evidence, and exclusion leakage. Benchmark history sizes before adding SQLite or Tree-sitter.

## Rollout and compatibility

Indexes are disposable and versioned separately from events. Parser/index updates rebuild from history without rewriting it. Memory records use explicit schema versions and export policy.

## Open questions

- What query syntax is appropriate for the first search UI?
- Which additional language, if any, merits a separately licensed and packaged grammar after the first supported slice?
- Which memory values should be explicitly user-authored versus generated?

## TEMP-002 first implementation scope — syntax-only symbol history

The first symbol-history slice is an explicit **Parallax: Search Historical Symbol** command for one exact, case-sensitive declared identifier in the currently viewed session (or the active session if none is selected). It searches only the latest 2,000 event records (including legacy schema-v1 sequence-zero file events), at most 500 unique content blobs and 32 MiB total; each UTF-8 source file is capped at 512 KiB. It returns at most 200 results. A parser worker processes one file at a time, with a 96 MiB JavaScript old-generation heap limit and a hard 3-second per-file timeout after a separately bounded 15-second worker startup. Search processing uses a 30-second work budget checked between bounded local-store reads and parser operations; an in-flight storage read cannot be preempted. The worker returns only declarations matching the exact query. User cancellation terminates the worker.

The supported syntax is limited to TypeScript/JavaScript `.ts`, `.tsx`, `.js`, and `.jsx` files and the declaration kinds listed in TEMP-001. The parser is pinned to an exact TypeScript release. Results contain the exact session, sequence, path, SHA-256, declaration kind/name/scope, and source location, and open the existing read-only historical editor. Results are syntactic evidence only; they do not establish semantic identity across edits. Methods in object literals and declarations below anonymous or otherwise unsupported lexical containers are omitted and make coverage explicitly incomplete. Unsupported extensions, parser diagnostics, invalid UTF-8 or unavailable content, over-limit files, likely credential matches, and other unsupported declaration forms also make coverage incomplete. Current exclusions are checked before content reads and again before navigation.

This first slice creates no persistent symbol index and changes no event/content schema. Verified source and AST objects are ephemeral to the command/worker; symbol names are not written to storage. A later index requires a separate bounded retention/rebuild design and measurement.

### TEMP-002 acceptance

- [x] The command finds supported named declarations in retained event-linked versions and opens the exact session/sequence/path in the read-only history editor; parser/search unit tests and the VS Code 1.85 source Extension Host flow cover this.
- [x] Unsupported extensions, parser diagnostics, unsupported declaration forms, missing/corrupt/invalid-UTF-8 content, likely credential content, and reached caps are explicit incomplete/unsupported coverage, never a clean no-match. Focused tests cover parser diagnostics, missing/corrupt/invalid-UTF-8 content, credentials, unsupported lexical scopes, and bounds.
- [x] Current exclusions are applied before verified bounded reads and rechecked before opening a result; cancellation and session/workspace changes discard stale results and terminate the worker.
- [x] The worker, exact parser version, diagnostics contract, 512 KiB file cap, cooperative search-work budget, hard per-file timeout, memory limit, bundled license notices, VSIX inclusion, and minimum-supported-host behavior have reproducible evidence. Source/minimum-host and rc69 packaged-host checks pass; archive inspection is clean.
- [x] Final independent re-review approved with non-blocking follow-ups; see [the review record](../../docs/review/independent-review-temporal-symbol-search-2026-12.md).
- [ ] Separate legal review is complete. Package metadata and notices do not replace legal review.
- [x] Source text, ASTs, and symbol results are not persisted; schema-v1 events and content hashes remain unchanged.

## TEMP-001 and TEMP-002 checkpoint — 2026-12-15

TEMP-001 recommends a syntax-only TypeScript Compiler API parser for `.ts`, `.tsx`, `.js`, and `.jsx`, with exact content-hash evidence and explicit incomplete-coverage states. It does not claim semantic symbol resolution. Its reproducible parse-only benchmark measured 512 KiB at 49.20 ms median / 16,441,816-byte first-run retained-heap delta and dense 2 MiB at 239.06 ms / 63,657,496 bytes on the Windows/Node 24 host.

The TEMP-002 implementation is present in source: TypeScript 5.9.3 is an exact production dependency, parser work runs in a serial Node worker with bounded inputs/deadlines/heap, and the manual command scans verified event-linked content without a persistent index. Focused tests, source Extension Hosts at VS Code 1.85.0 and 1.150.0, and the installed rc69 VSIX worker/navigation probe pass. The latest minimum-host 512 KiB fixture parsed 11,153 declarations in 690.17 / 272.19 / 267.12 ms (median 272.19 ms). The rc69 archive has 73 entries, 2,691,379 bytes, and SHA-256 `3F33908F738AB27869335FB79BCF4C00B4DF92B27AF53BCC09BDDA309CB73AC9`; it contains the parser worker and exact TypeScript runtime/license/notice files, with no test/docs/artifact/map entries. The full unit suite passes with 215 tests and one POSIX-only pending case. The 30-second search budget is cooperative between bounded reads, while each worker parse has a hard per-file timeout. Independent review approved with non-blocking follow-ups; separate legal review remains open. TEMP-002 is Partial; no event or content schema changed.

## Structural symbol history

The structural history comparison follows a selected TypeScript or JavaScript file within one session. It compares supported named declarations by kind, lexical container, name and occurrence. Each version is parsed by the same bounded TypeScript worker used for symbol search. The worker optionally fingerprints the exact UTF-8 text of each declaration, from its first token through its end. Leading comments outside that range are excluded. A change to a nested member can also modify the enclosing declaration. Whitespace inside the declaration is significant.

Results identify additions, modifications and removals with evidence links to recorded content and source locations. A rename is followed backwards through observed events, and a create begins a new file lineage. Before any content read, all observed lineage paths must be visible under the current exclusion policy. Missing origins or an excluded rename withhold content. Recorder events that do not preserve an origin cannot establish an earlier hidden rename.

The comparison examines at most 2,000 events, 200 file versions, 16 MiB of content and 500 changes within a cooperative 30-second budget. Each parse retains the existing 512 KiB input, 96 MiB worker heap and three-second timeout limits. Nested declaration fingerprinting is bounded to 8 Mi code units per parse. Cancellation stops the worker. Missing or corrupt content, unsupported syntax, parser limits, clipped history and exhausted budgets produce partial coverage. Changes are never inferred across an unreadable version.

This is syntactic identity. Reordering duplicate declarations can change occurrence matching, and a rename of a declaration appears as removal and addition. Arrow functions, anonymous declarations, computed members and unsupported scopes are outside the current declaration model. No new history schema or persistent source index is introduced.

## Cross-file declaration candidates

Parser workers signal readiness after loading their dependencies and registering the request listener. The host allows up to 15 seconds for startup and starts the existing three-second file deadline only after readiness. Cancellation and disposal terminate a worker during either phase. Events from a replaced worker cannot resolve or cancel a later request.

Run **Parallax: Compare Declaration Move Candidates** to select files from the most recent 1,000 session events and open linked historical evidence. Navigation currently requires an intact prefix within 5,000 events.

The bounded comparison accepts 2–12 explicitly selected visible TypeScript or JavaScript paths and a session sequence interval of at most 2,000 positions. It examines the latest recorded lineage of each selected path through the interval end. A create starts a new lineage; earlier incarnations of that path are outside the comparison. File renames already followed by the lineage reader do not themselves produce declaration moves.

Only top-level named functions, classes, interfaces, type aliases and enums are eligible. A candidate requires an observed removal and addition in different selected files, within 100 sequence positions, in the same workspace root and with the same file extension and parser version. The declaration text must match exactly after omitting only its own name token. A changed name produces a rename-and-move candidate. References to the old name inside the declaration, formatting changes, or other edits prevent a match. The comparison preserves each event ID, session, sequence, path, content hash, location, exact declaration fingerprint and parser version as evidence.

Groups with multiple matching removals or additions are ambiguous. A single pair is unique only within the selected scope and observed syntax; incomplete coverage downgrades it to incomplete. Neither matching text nor event order establishes identity or causation. Review the linked historical versions before drawing conclusions. Missing origins, exclusions, malformed or unavailable content, unsupported syntax, and resource limits can reduce coverage. Current exclusions are checked before reading any selected lineage. There is no persistent index or change to event or content schemas.

Work shares a 16 MiB content budget, 500 observed changes, a 30-second cooperative deadline and a 100-group output cap. The existing parser retains its 512 KiB per-file, 96 MiB worker heap and three-second per-file limits. Cancellation stops the worker. In-flight local storage reads cannot be preempted. The comparison cannot discover matches in unselected files or establish semantic equivalence.

## Original baseline symbol versions

Historical Symbol Search also examines files in the original workspace baseline when the session-start and workspace-baseline events remain available at sequences 1 and 2. It reads the exact, fingerprint-validated snapshot at sequence 2, with a 4 MiB manifest and 5,000-file limit. Later snapshots cannot establish the original path of renamed content and are excluded from this search. Current path visibility and exclusions are checked before any source blob is read. Baseline results identify sequence 2 and carry `origin: baseline` alongside the content hash and declaration location.

Baseline and event versions share the existing 500 unique blob, 32 MiB source, 512 KiB per-file, 200 result and 30-second cooperative limits. The event window remains limited to 2,000 recent records, with a separate read of up to three initial records to verify the baseline. Missing, corrupt, oversized or incomplete original manifests report incomplete coverage. A partial manifest can still supply its observed files. Pruned original events, excluded paths, unsupported syntax and unreadable content cannot produce baseline results. Search writes no index or history records.

## User authored development memory

The first memory slice stores short local notes explicitly written by the user. Each note references one recorded event by session, sequence and event ID, or one verification run by ID. The note contains no copied source, command output or inferred cause. A reference is resolved against the selected workspace when displayed; missing, excluded or corrupt evidence is marked stale. A note can be deleted after confirmation without changing history.

Notes are separate versioned files in workspace extension storage. The initial bounds are 500 notes and 1,000 characters per note. Invalid records are reported as unavailable; they do not change source history. Likely credential values in notes are rejected. No external service or automatic note persistence is used.

The Add Development Note and Show Development Notes commands select evidence, show whether it still resolves, and allow confirmed deletion of the note. The list pages through 100 notes at a time. Evidence is checked again before publication and navigation. Note writes use a local lock directory and an exclusive file link; a crash can leave an empty `.write-lock` directory. If writes report an abandoned lock, close every VS Code window using that Parallax storage first. After confirming no Parallax host is using it, remove only the empty `memory-v1/.write-lock` directory in that workspace's extension storage. Reopen VS Code and retry. Preserve any other files for inspection.


## Python, dependency graph and development memory · 2026-12-16

Python declarations and import syntax use the pinned MIT-licensed @lezer/python 1.1.19 grammar in the bounded worker. Classes, functions and methods have exact text fingerprints, including decorators. Syntax errors and resource limits report incomplete coverage. The graph resolves relative imports and absolute imports under the workspace root and src directory. Ambiguous local matches are incomplete. Dynamic imports and custom import paths remain outside the supported analysis.

The graph index stores local paths and edges keyed by verified historical references and current exclusions. It holds at most 16 bounded snapshots and can be rebuilt from history. Transient content failures are never cached. The index is advisory and cannot authorize recovery.

Memory notes use schema v2 for categories and continue to read schema v1. Evidence must have visible original lineage. Event review is limited to 5,000 positions across 20 sessions per request. Search resolves evidence before matching note text. Export opens an unsaved JSON document after confirmation and omits unavailable evidence. Pruning requires explicit selection and confirmation. The Review automatic summary action derives up to 20 visible file observations, 10 checkpoints and 20 verification outcomes from a selected session. Each item carries an event or run reference. A user can explicitly save an observation as a categorized note after confirmation. No source text, inferred decisions or causal attribution are generated. The original prefix and provenance limits can make coverage incomplete. The read-only CLI and MCP expose the same summary through `knowledge` with a session ID.

## Project knowledge

The Development Memory view can summarize up to ten selected workspace sessions using visible file events, checkpoints and verification outcomes. It considers at most 5,000 event positions per session and marks incomplete coverage when evidence is unavailable or the bound is reached. Each displayed observation has a reference. Users can save an observation as a categorized note after confirmation. The read-only CLI and MCP `knowledge` operation accepts a session ID for a single session summary or omits it for the bounded project summary. This view does not infer decisions or authorship from file changes.


## Historical file and checkpoint evidence

**Parallax: Add Development Note** offers history event, historical file version, checkpoint and verification run evidence. The file and checkpoint options use recent visible records and revalidate the reference before saving.

### Observed task evidence

The Add Development Note command also offers completed VS Code task observations from the selected history session. Task capture must have been enabled when the task ran. Schema v5 stores only the workspace-bound task run ID and session ID. The resolver requires a completed task record in the workspace's task sidecar and an existing matching history session. An absent, incomplete, corrupt, replaced or foreign sidecar makes the reference unavailable. Opening the evidence shows the recorded category, outcome, time and duration. It never runs the task. The reported outcome is an observed process result, with no inference about file changes or authorship.

The confirmed `memory-add-preview` and `memory-add` CLI operations accept `{"kind":"task","sessionId":"…","runId":"…"}` as evidence. Read-only memory inspection resolves these references too. Older note schemas remain readable. Task-linked notes require explicit [task evidence selection](task-note-archives.md) for history sidecar archives. Local JSON memory exports can retain them after validation. Task names, arguments, output and environment values are not stored in the reference.

Schema v4 notes can retain an exact file path and content hash alongside the source event, or the ID of a checkpoint. Older v1–v3 notes remain readable. File references require an eligible create, modify or save event with the same path and hash, visible original lineage, and a verified UTF-8 content blob without likely credentials. File checks are limited to 2 MiB per blob and 32 MiB per review. Checkpoint references require the same session, matching name and an earlier history position. New checkpoint events carry the exact checkpoint ID in their metadata. Legacy events without an ID can be linked only when the checkpoint immediately precedes the event. A missing, excluded, changed, oversized or corrupt reference is unavailable. Archive validation checks the enriched references against the archived event and checkpoint records and accepts only the same event kinds as the local memory resolver.

Automatic knowledge includes these references when available. It retains an event reference when a file or checkpoint cannot be linked precisely. Checkpoint discovery uses a bounded read-only catalog page, so older checkpoints may have only event references. No source text is copied into notes.

## Structured decisions

When adding a development note in the decision category, the user can record the decision, rationale, alternatives considered and expected consequences. Rationale and consequences are required. Alternatives may be left empty. A preview requires confirmation before saving. Cancelling any step saves nothing.

Structured decisions use schema v3 and retain the same event or verification reference as other notes. Existing v1 and v2 notes remain readable, including older decision notes without structured details. Each field is limited to 1,000 characters and checked for likely credentials. The serialized note must fit the existing 16 KiB storage limit. Search includes the decision details, and JSON export and read-only CLI/MCP memory results preserve them when the evidence is visible. The Development Notes command can display the details after rechecking the evidence. Decisions are user-authored and are never inferred from file activity.

Worker startup has a separate 15-second deadline. The 3-second file deadline begins after the worker has loaded its dependencies and reported readiness. Cancellation and disposal terminate the worker during either phase.

Historical TypeScript project membership supports up to eight recorded `tsconfig.json` and `tsconfig.*.json` files in a relative inheritance chain. Named configurations serve as bases and do not establish project roots. The virtual filesystem applies TypeScript's selector rules and rebases inherited path aliases. Analysis withholds evidence when selected roots cross the project boundary, or when source files contain triple-slash references. Package-based inheritance, other base filenames, cycles, project references and unavailable configurations remain unsupported. Wildcard aliases with a later parent traversal and non-relative path targets without a base URL are also withheld.

Named-only configurations without a canonical `tsconfig.json` leave project membership unavailable. Identifier recovery supports inherited configurations for a single project that accounts for all recorded TypeScript sources. Multi-project inherited recovery remains unavailable.

Dependency graphs and impact references also resolve inherited aliases when one canonical project includes every recorded TypeScript source as a root, with at most 75 files and 1 MiB of source text. JavaScript sources, multiple projects and unresolved membership retain the conservative fallback.

Development notes can also link saved causal experiment reports. See [causal-linked notes](memory-causal-evidence.md) for validation, archive behavior and limitations.

Completed terminal runs and debug boundaries can also be linked locally.
See [activity-linked notes](memory-activity-evidence.md) for validation and
archive limitations.
