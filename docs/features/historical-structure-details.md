# Historical structure details

**Status** · Implemented for bounded TypeScript, JavaScript and Python declaration comparisons.

Open **Parallax: Structural Symbol History** and select a recorded source file. Modified functions, methods and accessors can show signature, body, or combined changes. Other supported declarations show a structural change. When the parsed tree and token text match, the change is labeled formatting or comments.

The parsers hash syntax tree shape and token text while omitting source positions and comments. Declarations containing JSX or Python f-strings retain exact-text comparison without a structural label because their literal spans and whitespace have special rules. These labels describe syntax, and do not establish runtime equivalence or semantic identity. A declaration rename remains an addition and removal unless separate continuity evidence supports it.

The existing worker limits apply, with an additional 400,000 syntax-node visit cap and the existing 8 MiB cumulative fingerprint input limit. Reaching a limit produces incomplete coverage. No source or fingerprints are newly persisted.

Focused tests cover signature, body, combined, class, trivia, JSX and f-string changes. The structural work is requested only by the interactive history command.
