# Temporal Symbol Parser Evaluation — 2026-12-15

- **Status:** TEMP-001 research complete; TEMP-002 has a partial runtime implementation. No persistent symbol index was added.
- **Decision:** Use the TypeScript Compiler API as a syntax parser for explicitly supported TypeScript/JavaScript files. Treat results as syntactic declarations, not semantic symbol resolution. The runtime dependency is pinned to 5.9.3 and parser work runs in a bounded worker. rc69 package/archive/host validation is complete and independent review approved with non-blocking follow-ups; separate legal review remains open.

## Proposed first language and symbol model

- Supported file extensions for the first slice: `.ts`, `.tsx`, `.js`, and `.jsx`. Other languages and embedded-language regions return an explicit unsupported result.
- A result represents a **syntactic declaration**: function, class, interface, type alias, enum, method, method signature, or property declaration. Arrow/function expressions assigned to variables, destructured exports, computed names, and generated declarations need separate acceptance tests before inclusion.
- A declaration is described by normalized relative path, lexical container, declaration kind, name, and a deterministic same-scope occurrence. Identical names can remain ambiguous; Parallax must show that ambiguity instead of claiming semantic identity. Renames and moves are separate observed changes unless stronger evidence exists.
- Do not create a TypeScript `Program`, resolve imports, load `tsconfig`, run the type checker, or invoke language servers in the first slice. This is syntax lookup, not cross-file type or reference analysis.
- Parse only retained event-linked content after exclusion checks and SHA-256 verification. Each result links to the exact session, sequence, path, and content hash. Baseline-only snapshot content remains unsupported under current historical-content-search boundaries.
- Missing/corrupt content, parser diagnostics, too-large files, and unsupported extensions yield incomplete or unsupported coverage; they must never become a plausible “no match.” A future implementation must identify and test a versioned parser-diagnostics path rather than infer validity from the AST or depend silently on an internal field; this benchmark does not inspect syntax diagnostics. Parse one bounded file at a time. Keep source text and AST out of persisted sidecars; version any future disposable index by parser, grammar, and index version.

This model matches the product's existing TypeScript/React implementation, keeps the initial contract narrow, and avoids making a third-party grammar bundle part of the core extension. TypeScript's `SourceFile` API exposes a syntax tree; its `Program` and `TypeChecker` add whole-project and semantic behavior that the first slice does not need ([Compiler API overview](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)).

## Parser and license comparison

| Option | Strengths | Costs and limits | Research disposition |
|---|---|---|---|
| TypeScript Compiler API | Directly parses TypeScript and JavaScript syntax; one parser covers the proposed extensions. Upstream repository is Apache-2.0. | The runtime package is large and must retain its license/notice material. The Compiler API documentation warns that TypeScript 7.1 has a completely different API from the 6.0-and-earlier API described there; runtime is pinned to 5.9.3. Only this language family is covered. | Implemented for a bounded syntax-only first slice. rc69 archive inspection confirms the runtime and notice files are packaged; a separate legal review remains open. |
| Tree-sitter | Incremental concrete-syntax parsing, error-tolerant trees, and official Node.js and WebAssembly bindings; the core runtime is MIT-licensed. | Each language grammar is a separate artifact and needs its own license and maintenance review. Runtime/binding choice, parser artifacts, extension-host compatibility, package size, and performance were not benchmarked here. | Defer until a concrete second language is selected and its grammar, license, build, and VSIX contents are reviewed individually. |

The TypeScript API warning and license are documented in the [TypeScript Compiler API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) and [TypeScript repository](https://github.com/microsoft/TypeScript). Tree-sitter describes its incremental parser, runtime, and bindings in its [official introduction](https://tree-sitter.github.io/tree-sitter/); its core license is [MIT](https://github.com/tree-sitter/tree-sitter/blob/master/LICENSE). A core parser license does not establish the license of a language grammar.

## Local parse-only benchmark

The reproducible research harness is `npm run benchmark:temporal-parser` (`test/temporalParser.bench.ts`). It creates syntax trees, walks selected declaration nodes, and prints aggregate counts only. It does not read history storage, persist source or symbols, use a type checker, or exercise a worker. A separate Extension Host fixture exercises the actual runtime worker and historical search path.

Latest run on Windows x64, Node v24.16.0, TypeScript 5.9.3, Intel Core i7-13620H:

| Fixture | Input | Syntax declarations | Median parse + walk | First-run retained heap delta |
|---|---:|---:|---:|---:|
| Current `src` + `test` corpus | 53 files / 959,016 bytes | 657 | 143.06 ms across three warm passes | Not measured |
| Dense synthetic file | 512 KiB target / 524,305 bytes | 12,145 | 49.20 ms across three runs | 16,441,816 bytes |
| Dense synthetic file | 1 MiB target / 1,048,600 bytes | 23,796 | 83.32 ms across three runs | 32,218,512 bytes |
| Dense synthetic file | 2 MiB target / 2,097,190 bytes | 47,098 | 239.06 ms across three runs | 63,657,496 bytes |

The fixture builds the AST first, then forces garbage collection while the `SourceFile` remains reachable to sample its retained heap. Synthetic declaration density and this laptop's runtime are not representative of every customer project or the minimum supported VS Code host. The results show why parsing must be bounded and off the latency-sensitive extension-host path: a dense 2 MiB file retains about 61 MiB of AST heap and took 177–254 ms across three parse-plus-traversal samples on this host. They do not establish a product latency guarantee.

The TEMP-002 worker benchmark ran on the minimum supported Windows VS Code 1.85.0 host (Node v18.15.0, x64) against a 512 KiB synthetic file containing 11,153 declarations. The latest three runs were 690.17 ms, 272.19 ms, and 267.12 ms (median 272.19 ms). This includes worker-based runtime parsing but does not establish cross-platform performance or behavior on every project file shape.

## Remaining TEMP-002 gates

1. Obtain the repository's separate legal license review; package metadata and bundled notices are not a legal conclusion.
2. Validate representative real historical files and Windows/macOS/Linux hosts before making broader latency or compatibility claims.
3. Keep symbol-index growth/rebuild work out of scope until an index is separately specified and approved; this slice has no persistent index.
4. Add another language only after selecting a grammar and reviewing that grammar's exact license and package artifact.

Independent implementation review approved with non-blocking follow-ups; see [the review record](../review/independent-review-temporal-symbol-search-2026-12.md). The reviewer did not rerun the full suite or Extension Host suites and did not perform legal review.

## Sources

- [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) — syntax trees, Programs, and TypeChecker concepts; documentation warns that the TypeScript 7.1 API differs from the earlier API described.
- [TypeScript repository and license](https://github.com/microsoft/TypeScript) — Apache-2.0.
- [Tree-sitter introduction](https://tree-sitter.github.io/tree-sitter/) — incremental parsing, error tolerance, runtime, bindings, and upstream parsers.
- [Tree-sitter core license](https://github.com/tree-sitter/tree-sitter/blob/master/LICENSE) — MIT; language grammar licenses remain separately scoped.
