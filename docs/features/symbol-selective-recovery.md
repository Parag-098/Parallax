# Symbol-selective recovery

## Scope

The existing selective recovery picker offers whole declarations for uniquely matched TypeScript and JavaScript functions, simple variables, type aliases, enums, and class or interface members. Matching uses declaration kind and syntactic name within the same file. It does not establish semantic identity, follow renames, resolve imports, or infer dependencies. Class and interface declarations themselves remain available through textual hunks. Unsupported, ambiguous, oversized, or invalid sources retain the existing hunk workflow.

## Design and failure behavior

Parse the current and historical text without accessing the filesystem. Match unique declaration keys on both sides and expose only changed declarations. Replace the exact current declaration ranges with their historical counterparts, retaining all text outside those ranges. Leading comments and surrounding whitespace remain in the current file. Nested or overlapping selections are rejected. The extension generates and displays the ordinary recovery diff, requires explicit confirmation, rechecks the current file and exclusions, and records the pre-recovery content before writing. Mixing whole-declaration and hunk selections is refused. A changed file requires a fresh preview.

The parser accepts at most 128 KiB per source and bounded declarations. Parse errors or ambiguous keys disable affected selections or the symbol workflow. No schema, hash, storage, network, or message changes are introduced. The text and declaration metadata stay in memory.

## Bounded multi-file rename selection

Historical binding evidence can offer an identifier-only rename across a uniquely matched exported declaration and its explicit, stable named import aliases. Named default function and class declarations can also be renamed when every direct default import has a verified stable local binding. Default imports keep their local names and require no edits. The declaration must have identical text apart from its name. The planner rejects ambiguous bindings, unaliased imports, namespace imports, re-exports, dynamic imports and other uses of the exported identifier in its declaring file. It offers at most eight choices and 32 affected files per choice. The project inventory is bounded by the historical binding analyzer.

Before preview, the extension checks the bounded live source and configuration inventory against the recorded endpoint. Unselected files must match their recorded contents. The affected live files are then rechecked by the binding analyzer. The entire inventory is checked again before application. Added, removed, unreadable or symlinked source paths, changed bindings and incomplete evidence stop the selection. The resulting identifier edits use the existing multi-file preview, confirmation, pre-recovery journal and conflict checks. Excluded paths remain outside the inventory. This workflow cannot establish unique semantic identity or prevent a concurrent filesystem change after a check. Unsupported cases remain available through ordinary recovery.

No persisted format changes are required. Text and derived binding evidence remain local. The planner never writes files or executes source.

## Acceptance

- Selecting one declaration preserves adjacent unselected declarations even when their textual diff shares a hunk.
- Class member selection preserves other members and class structure.
- Duplicate, renamed, unsupported, invalid, and oversized declarations use the existing hunk path.
- Stale source, invalid selections, and overlapping ranges fail closed.
- Preview, confirmation, current-content checks, and existing recovery safeguards remain in effect.
