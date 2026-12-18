# Requirement completion matrix

This is the authoritative cross reference for the master directive. The task inventory holds the detailed evidence and the acceptance document holds the original criterion wording. A status applies to its named scope. Earlier host and package results do not verify newer changes.

## Status meanings

- NOT IMPLEMENTED means the required implementation has not started.
- PARTIALLY IMPLEMENTED means some required behavior exists and gaps remain.
- IMPLEMENTED BUT EXTERNALLY UNVERIFIED means code exists without sufficient external verification.
- IMPLEMENTED AND VERIFIED means the named scope has observed verification evidence.
- BLOCKED BY EXTERNAL DEPENDENCY means an identified external dependency prevents progress.
- OUTSIDE CURRENT RELEASE SCOPE applies to macOS compatibility and verification.

## Maintenance

Edit [TASKS.md](../TASKS.md) and [the path and gap map](requirement-matrix-map.tsv), then run python scripts/generate-requirement-matrix.py. The generator checks task coverage, criterion coverage and referenced files. Update criterion mappings and status overrides in the generator when scope changes. Detailed evidence remains in [TASKS.md](../TASKS.md), [TEST_MATRIX.md](../TEST_MATRIX.md) and [RELEASE_ACCEPTANCE.md](../RELEASE_ACCEPTANCE.md).

## Original acceptance criteria

Task links expand to source paths, entry points, tests, dependencies and remaining work below. All unmet mandatory criteria block full release acceptance.

| ID and criterion | Status | Evidence and dependencies | Release blocking |
|---|---|---|---|
| 34-01 · The repository builds from a clean dependency installation. | IMPLEMENTED AND VERIFIED | [TOOL-001](#task-tool-001), [RELEASE-001](#task-release-001)<br>Clean npm ci, production build, lint and type checks passed on Windows. The isolated WSL Node 22 snapshot also passed. | No, for the verified scope |
| 34-02 · The extension activates successfully. | IMPLEMENTED AND VERIFIED | [CORE-006](#task-core-006), [TEST-001](#task-test-001)<br>Windows VS Code 1.150 source-host checks passed, including restart and marked-preview probes. The current VSIX activated from its installed extension directory on Windows and Linux. | No, for the verified scope |
| 34-03 · The production extension package installs successfully where local tooling permits. | IMPLEMENTED AND VERIFIED | [RELEASE-001](#task-release-001), [COMPAT-001](#task-compat-001)<br>The current VSIX installed into a fresh isolated Windows profile. Actual installed-extension activation, recording, shutdown and the broader copied-harness host suite passed. | No, for the verified scope |
| 34-04 · Existing useful functionality remains operational. | PARTIALLY IMPLEMENTED | [AUD-002](#task-aud-002), [CORE-002](#task-core-002), [TEST-001](#task-test-001)<br>Current text history, Git metadata, search, restore, and verification paths have regression coverage; the directiveâ€™s broader capabilities remain incomplete. | Yes |
| 34-05 · Development history records correctly. | PARTIALLY IMPLEMENTED | [CORE-002](#task-core-002), [CORE-005](#task-core-005), [BLACKBOX-001](#task-blackbox-001)<br>Supported text capture, public Git metadata, task lifecycle, debug boundaries, session boundaries and shutdown persistence are exercised. Real offline Codex start/stop delivery passed. Arbitrary terminal, test and debugger output remains outside the supported scope. | Yes |
| 34-06 · Historical workspace reconstruction is accurate. | PARTIALLY IMPLEMENTED | [CORE-003](#task-core-003), [TIME-001](#task-time-001)<br>Corruption, missing content, snapshots, retention anchors, schema-v1 fingerprint bytes, seeded event histories, and both exact-256-MiB padded and 925,000-entry manifest reads are covered; other key distributions, cold-disk behavior, and broad large-history evidence remain. | Yes |
| 34-07 · Checkpoints work. | PARTIALLY IMPLEMENTED | [TIME-003](#task-time-003), [CORE-003](#task-core-003)<br>Snapshot/checkpoint persistence, retention, and anchors are tested; large-history paging and broader interactive flows remain incomplete. | Yes |
| 34-08 · Historical search works. | PARTIALLY IMPLEMENTED | [TIME-002](#task-time-002), [TIME-005](#task-time-005), [TEMP-002](#task-temp-002)<br>Bounded metadata, content and symbol search cover original baselines and sessions beyond the catalog head, with exclusion checks and evidence-linked navigation. Coverage limits and manual navigation remain. | Yes |
| 34-09 · The Development Black Box works with supported capture sources. | PARTIALLY IMPLEMENTED | [BLACKBOX-001](#task-blackbox-001), [BLACKBOX-002](#task-blackbox-002), [BLACKBOX-003](#task-blackbox-003), [AGENT-002](#task-agent-002)<br>Task, terminal, diagnostic and agent observations use bounded sidecars. Real Codex turn boundaries and Claude session boundaries passed offline. Timing links are non-causal and provider coverage remains limited. | Yes |
| 34-10 · Verification outcomes are associated with correct workspace states. | PARTIALLY IMPLEMENTED | [VER-001](#task-ver-001), [VER-002](#task-ver-002)<br>Confirmed profiles record bounded endpoint evidence. Opt-in environment fingerprints, configured Jest test identities and delivered mutation counts are available. Arbitrary runners and complete mutation attribution remain unsupported. | Yes |
| 34-11 · Last Known Working State works. | PARTIALLY IMPLEMENTED | [VER-003](#task-ver-003), [VER-004](#task-ver-004)<br>The command compares bounded fingerprints with passing records and offers guarded recovery. Multi-root selection and removal during verification passed Windows host tests. Broader locator and platform acceptance remain open. | Yes |
| 34-12 · Causal Rewind isolates reproducible regression-inducing changes in representative test scenarios. | PARTIALLY IMPLEMENTED | [CAUSAL-001](#task-causal-001), [CAUSAL-002](#task-causal-002), [CAUSAL-003](#task-causal-003), [EXP-001](#task-exp-001)<br>Bounded file and text-hunk minimization matches failure signatures, detects flakiness and caches subset/complement runs. Real delegated Linux isolation verified interacting changes. An opt-in Windows-to-WSL provider passed focused execution and cancellation checks. General runners and native Windows execution remain open. | Yes |
| 34-13 · Selective recovery preserves unrelated changes in supported scenarios. | PARTIALLY IMPLEMENTED | [REC-003](#task-rec-003)<br>Single-file hunks, symbol labels and bounded multi-file three-way plans support preview, conflict refusal and journaled application. Verified experimental hunks map to manual recovery. Broader semantic selection remains open. | Yes |
| 34-14 · Recovery conflicts and failures are handled safely. | PARTIALLY IMPLEMENTED | [REC-001](#task-rec-001), [REC-002](#task-rec-002), [CORE-007](#task-core-007)<br>Preview, confirmation, rollback, durable journal, and restart recovery are tested; parent-path TOCTOU and manual progress cancellation remain. | Yes |
| 34-15 · Agent task recording works through verified integration mechanisms. | PARTIALLY IMPLEMENTED | [AGENT-001](#task-agent-001), [AGENT-002](#task-agent-002)<br>Real offline Codex stop, interruption and declined permission, Claude session boundaries and Copilot CLI 1.0.105 direct-executable boundaries passed. Cline and Cursor delivery and generic reports remain unverified. | Yes |
| 34-16 · Unsupported attribution is clearly identified. | IMPLEMENTED AND VERIFIED | [AGENT-002](#task-agent-002), [RISK-001](#task-risk-001)<br>The timeline labels workspace observations and avoids causal attribution. Controlled experiments report evidence limited to tested conditions. | No, for the verified scope |
| 34-17 · Risk detection produces evidence-backed warnings. | PARTIALLY IMPLEMENTED | [RISK-001](#task-risk-001)<br>Bounded risk review covers session scope, verification links, deletion, dependencies, security, credential patterns and lexical SQL migration risks, including writable common table expressions and unbounded updates. Broader policy and migration semantics remain. | Yes |
| 34-18 · Parallel development universes work. | PARTIALLY IMPLEMENTED | [EXP-001](#task-exp-001)<br>Experiment Lab manages copies, comparisons, selective merges and bounded metrics. Official agent adapters and broader manual validation remain. | Yes |
| 34-19 · Historical structural search works for documented supported languages. | PARTIALLY IMPLEMENTED | [TEMP-001](#task-temp-001), [TEMP-002](#task-temp-002)<br>Bounded TypeScript, JavaScript and Python syntax analysis and TypeScript checker witnesses cover selected moves, renames and signature evolution. Broader project membership and identity remain open. | Yes |
| 34-20 · Development memory is evidence-linked. | PARTIALLY IMPLEMENTED | [MEM-001](#task-mem-001)<br>Categorized notes, structured decisions, search, export, pruning and bounded project observations are available. File, checkpoint and causal report references are validated against local evidence. Preview-confirmed CLI management and opt-in sidecar archives are implemented. Broader evidence types remain. | Yes |
| 34-21 · The CLI works. | PARTIALLY IMPLEMENTED | [INTEROP-001](#task-interop-001)<br>Bounded inspection, management, archive staging, copy compaction and stopped-store merge are available. Journaled in-place collection supports closed file-history stores with cooperating verification and memory sidecar writers. Other writers remain outside scope. | Yes |
| 34-22 · The MCP server works. | PARTIALLY IMPLEMENTED | [INTEROP-002](#task-interop-002)<br>The read-only stdio server exposes bounded inspection and recovery previews. An independent official SDK client checked 18 tools, visible results, invalid input and unchanged storage. Additional clients and platforms remain open. | Yes |
| 34-23 · Reproducible bug packages work. | PARTIALLY IMPLEMENTED | [EXPORT-001](#task-export-001)<br>Selected-file bundles support optional verification summaries and reviewed instructions, with digest confirmation and validated local staging. Editable issue drafts are available. Broader evidence and cross-platform acceptance remain. | Yes |
| 34-24 · Storage quotas and maintenance work. | PARTIALLY IMPLEMENTED | [CORE-004](#task-core-004), [CORE-003](#task-core-003)<br>Retention, integrity, previewed compaction and journaled collection cover validated cooperating sidecars, including Black Box activity. Unknown writers, older hosts and active locks require manual intervention. | Yes |
| 34-25 · Privacy controls work. | PARTIALLY IMPLEMENTED | [PRIV-001](#task-priv-001), [CORE-007](#task-core-007)<br>Local exclusions (including default `.npmrc` exclusion), default-on heuristic detection (including registry `_authToken` lines), machine-scoped opt-out, and task metadata boundaries are tested; detection is not exhaustive and old history is not scrubbed. | Yes |
| 34-26 · The UI is coherent and functional. | PARTIALLY IMPLEMENTED | [UI-001](#task-ui-001)<br>Six simulated theme/layout cases and five native Windows axe states passed, including wide layout. Timeline paging, focus and visibility checks passed. Contrast, labels and manual screen-reader review remain open. | Yes |
| 34-27 · Meaningful unit tests pass. | IMPLEMENTED AND VERIFIED | [TEST-001](#task-test-001)<br>Local Windows and WSL each passed 801 tests with 23 pending. Core line coverage was 93.24% and 94.13% respectively. Hosted Windows passed 803 with 21 pending and Linux passed 801 with 23 pending. See TEST_MATRIX.md. | No, for the verified scope |
| 34-28 · Integration tests pass. | IMPLEMENTED AND VERIFIED | [TEST-001](#task-test-001), [COMPAT-001](#task-compat-001), [CI-001](#task-ci-001)<br>[Hosted Windows and Linux development and installed-VSIX hosts passed](https://github.com/Parag-098/Parallax/actions/runs/50232635514) for `f9ead91`. Local Windows VS Code 1.150 installed-host acceptance passed. macOS is outside scope. | No, for the verified scope |
| 34-29 · End-to-end workflows pass. | PARTIALLY IMPLEMENTED | [TEST-001](#task-test-001), [CAUSAL-003](#task-causal-003), [REC-003](#task-rec-003)<br>Real delegated Linux isolation passed locally and in a Remote WSL extension host. Remote WSL recording, restore, reload and root switching and native installed Windows semantic rename navigation passed. | Yes |
| 34-30 · Security tests pass. | PARTIALLY IMPLEMENTED | [PRIV-001](#task-priv-001), [TEST-001](#task-test-001)<br>Path, symlink, secret, trust, process, restore, archive and message-boundary tests passed. The bounded scan found three synthetic test markers and no VSIX matches. Windows pathname races remain. | Yes |
| 34-31 · Performance benchmarks have been executed and documented. | PARTIALLY IMPLEMENTED | [PERF-001](#task-perf-001), [CORE-003](#task-core-003)<br>Windows 100/1,000/5,000-file, timeline, publication, storage growth and catalog benchmarks passed. See docs/benchmarks/workspaces.md. Cold disk behavior remains unverified. | Yes |
| 34-32 · Critical data integrity invariants are tested. | PARTIALLY IMPLEMENTED | [TEST-001](#task-test-001), [CORE-001](#task-core-001), [REC-002](#task-rec-002)<br>Hash verification, writer leases, sidecar-aware collection, event reconciliation, archive compatibility and restore journals have regression tests. Publication verifies content under the writer lease. Windows pathname races remain. | Yes |
| 34-33 · No known unresolved release-blocking defects remain. | PARTIALLY IMPLEMENTED | [ACCEPT-001](#task-accept-001), [REVIEW-001](#task-review-001), [RELEASE-001](#task-release-001)<br>Full acceptance remains open. Causal platform coverage, broader semantic identity, attribution, sidecar portability, manual accessibility and legal review remain partial or externally unverified. | Yes |
| 34-34 · Documentation matches actual functionality. | PARTIALLY IMPLEMENTED | [DOC-001](#task-doc-001), [DOC-002](#task-doc-002), [OSS-001](#task-oss-001)<br>Current feature and requirement records describe implemented behavior and open gates. Historical documents retain their original evidence. | Yes |
| 34-35 · The extension package contains the required runtime files. | IMPLEMENTED AND VERIFIED | [RELEASE-001](#task-release-001), [COMPAT-001](#task-compat-001)<br>The local candidate contains 232 entries and 224 matching runtime files with no forbidden entries. SHA-256 `042477c206b5b5a902796505d043fabc5b206c57cd194b2d167615f082a6a48a`. | No, for the verified scope |
| 34-36 · Demonstration scenarios execute successfully. | PARTIALLY IMPLEMENTED | [DEMO-001](#task-demo-001)<br>All five fixture demos and the regression workflow passed. The delegated non-monotonic experiment completed 18 calls and preserved unrelated changes. Black Box hook and diagnostic fixture observations are simulated. | Yes |
| 34-37 · Release artifacts and publication instructions exist. | IMPLEMENTED AND VERIFIED | [RELEASE-001](#task-release-001), [OSS-001](#task-oss-001)<br>Unpublished local VSIX and release/configuration docs exist; publication was not authorized and no marketplace release was attempted. | No, for the verified scope |
| 34-38 · No secrets are included in the repository or packaged release. | PARTIALLY IMPLEMENTED | [PRIV-001](#task-priv-001), [TEST-001](#task-test-001)<br>A bounded credential-pattern scan covered tracked and unignored text and VSIX entries. Three test files contain synthetic private-key markers. No package matches were found. Pattern scans cannot prove absence of secrets. | Yes |
| 34-39 · Known platform limitations are accurately documented. | IMPLEMENTED AND VERIFIED | [COMPAT-001](#task-compat-001), [DOC-002](#task-doc-002)<br>Windows, Linux and WSL2 are the release targets within verified scopes. macOS is outside the current release scope. | No, for the verified scope |
| 34-40 · Every mandatory requirement has corresponding implementation and verification evidence. | PARTIALLY IMPLEMENTED | [ACCEPT-001](#task-accept-001), [REVIEW-001](#task-review-001)<br>The requirement matrix maps all original criteria. Remaining partial capabilities and external checks prevent full acceptance. | Yes |

## Task requirements

<a id="task-aud-001"></a>
### AUD-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [REPOSITORY_AUDIT.md](../REPOSITORY_AUDIT.md)
- **Entry points** Repository audit
- **Tests** No automated test mapped
- **Recorded evidence** Preserve initial worktree; record branch and user changes in `REPOSITORY_AUDIT.md`. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** —
- **Remaining work** No outstanding work for the recorded starting state
- **Release blocking** No, for the verified scope

<a id="task-aud-002"></a>
### AUD-002

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [REPOSITORY_AUDIT.md](../REPOSITORY_AUDIT.md)
- **Entry points** npm run build, npm test
- **Tests** [test/core.test.ts](../test/core.test.ts)
- **Recorded evidence** Reproduce `npm run build` and `npm test`; 29 tests pass, see audit. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-001
- **Remaining work** Repeat final clean validation at release
- **Release blocking** No, for the verified scope

<a id="task-aud-003"></a>
### AUD-003

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [REPOSITORY_AUDIT.md](../REPOSITORY_AUDIT.md), [ARCHITECTURE.md](../ARCHITECTURE.md)
- **Entry points** Repository audit
- **Tests** No automated test mapped
- **Recorded evidence** Inspect host, webview, storage, tests, manifest, specs, package/release scripts; record confirmed gaps. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-001
- **Remaining work** Reconcile new modules at release
- **Release blocking** No, for the verified scope

<a id="task-doc-001"></a>
### DOC-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [MASTER_SPECIFICATION.md](../MASTER_SPECIFICATION.md), [IMPLEMENTATION_PLAN.md](../IMPLEMENTATION_PLAN.md), [TASKS.md](../TASKS.md)
- **Entry points** Project documentation
- **Tests** No automated test mapped
- **Recorded evidence** Master scope, plan, tasks, audit, test matrix, release checklist, progress, decisions, limitations, changelog, and architecture reconciliation created. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-003
- **Remaining work** Keep tracking documents current
- **Release blocking** No, for the verified scope

<a id="task-doc-002"></a>
### DOC-002

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [docs/features/README.md](../docs/features/README.md)
- **Entry points** Feature specification index
- **Tests** No automated test mapped
- **Recorded evidence** Capability specs indexed; planned features remain Planned/Research and the Verification Recorder is marked Partial based on code and tests. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** DOC-001
- **Remaining work** Update statuses as functionality changes
- **Release blocking** No, for the verified scope

<a id="task-bug-001"></a>
### BUG-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/extension.ts](../src/extension.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Entry points** VS Code settings and host integration
- **Tests** [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Settings query, Extension Host lookup, and isolated storage derive from manifest metadata; regression test added and host integration passes. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-003
- **Remaining work** Retain host coverage on final build
- **Release blocking** No, for the verified scope

<a id="task-tool-001"></a>
### TOOL-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [package.json](../package.json), [package-lock.json](../package-lock.json)
- **Entry points** npm ci
- **Tests** No automated test mapped
- **Recorded evidence** Lockfile and documented Node floor match the toolchain. Clean installs passed on Windows and WSL. Offline npm audit reported zero vulnerabilities. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-003
- **Remaining work** Repeat clean install and audit at final acceptance
- **Release blocking** No, for the verified scope

<a id="task-core-001"></a>
### CORE-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/store.ts](../src/core/store.ts), [src/core/model.ts](../src/core/model.ts)
- **Entry points** Local history storage
- **Tests** [test/core.test.ts](../test/core.test.ts)
- **Recorded evidence** A raw schema-v1 fixture with no schema marker, catalog, or event index reads session/checkpoint metadata, events, snapshot, and content; bounded indexes backfill/rebuild and authoritative records remain byte-for-byte unchanged. `npm test`: 135 passing, 1 POSIX-only pending on Windows; `npm run build` passed. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-002
- **Remaining work** Retain compatibility with schema v1
- **Release blocking** No, for the verified scope

<a id="task-core-002"></a>
### CORE-002

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/extension.ts](../src/extension.ts), [src/core/eventSequencer.ts](../src/core/eventSequencer.ts), [src/core/baselineAttempts.ts](../src/core/baselineAttempts.ts)
- **Entry points** Start Recording, Stop Recording
- **Tests** [test/core.test.ts](../test/core.test.ts), [test/baselineAttempts.test.ts](../test/baselineAttempts.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Windows Extension Host covers create/modify/rename/delete, unchanged-byte deduplication after an observed watcher notification, create+modify debounce coalescing, save API watcher dedupe, two-host persistence, stop/shutdown draining, post-stop rejection, and reconstruction. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Verify remaining platforms and remote workspace lifecycle
- **Release blocking** No, for the verified scope

<a id="task-core-003"></a>
### CORE-003

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/reconstruct.ts](../src/core/reconstruct.ts), [src/core/historicalFileReader.ts](../src/core/historicalFileReader.ts), [src/core/historicalReconstructionWorker.ts](../src/core/historicalReconstructionWorker.ts), [src/core/store.ts](../src/core/store.ts)
- **Entry points** Historical editor and restore preview
- **Tests** [test/core.test.ts](../test/core.test.ts), [test/historicalFileReader.test.ts](../test/historicalFileReader.test.ts), [test/snapshotReadBound.bench.ts](../test/snapshotReadBound.bench.ts), [test/snapshotManifestBound.bench.ts](../test/snapshotManifestBound.bench.ts)
- **Recorded evidence** Reconstruction identifies missing/corrupt content by relative file, session, sequence, and hash. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Stream large manifests and measure more workloads and cold storage
- **Release blocking** Yes

<a id="task-core-004"></a>
### CORE-004

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/historySearch.ts](../src/core/historySearch.ts), [src/core/store.ts](../src/core/store.ts), [src/core/safeGlob.ts](../src/core/safeGlob.ts)
- **Entry points** Parallax: Search History
- **Tests** [test/historySearch.test.ts](../test/historySearch.test.ts), [test/safeGlob.test.ts](../test/safeGlob.test.ts)
- **Recorded evidence** Bounded indexing/search with measured memory, activation cost, and query latency. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Extend catalog paging and measure activation and large catalog maintenance
- **Release blocking** Yes

<a id="task-core-005"></a>
### CORE-005

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/boundedWorkspaceFile.ts](../src/core/boundedWorkspaceFile.ts), [src/core/inventory.ts](../src/core/inventory.ts), [src/core/excludes.ts](../src/core/excludes.ts), [src/core/content.ts](../src/core/content.ts)
- **Entry points** Recording baseline
- **Tests** [test/boundedWorkspaceFile.test.ts](../test/boundedWorkspaceFile.test.ts), [test/core.test.ts](../test/core.test.ts), [test/inventoryPrototype.test.ts](../test/inventoryPrototype.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Complete supported text manifest, change coverage, exclusions, and unsupported paths are explicit. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Verify broader unsupported-file and inventory cases
- **Release blocking** Yes

<a id="task-core-006"></a>
### CORE-006

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/extension.ts](../src/extension.ts), [src/core/store.ts](../src/core/store.ts), [src/core/nativeWorkspaceUri.ts](../src/core/nativeWorkspaceUri.ts)
- **Entry points** VS Code workspace lifecycle
- **Tests** [test/integration/suite/index.ts](../test/integration/suite/index.ts), [test/nativeWorkspaceUri.test.ts](../test/nativeWorkspaceUri.test.ts)
- **Recorded evidence** Workspace lifecycle covers single/multi-root, non-Git, monorepo, and removed roots without stale watchers. Remote WSL recording, Git transitions, restore preview/cancellation, confirmed restore, window reload and switching between two remote roots passed in an isolated installed VSIX host. Other providers remain unverified. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Verify other operating systems and remaining remote workspace workflows
- **Release blocking** Yes

<a id="task-core-007"></a>
### CORE-007

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/pathSafety.ts](../src/core/pathSafety.ts), [src/core/restore.ts](../src/core/restore.ts)
- **Entry points** Restore preview
- **Tests** [test/core.test.ts](../test/core.test.ts), [test/restoreJournal.test.ts](../test/restoreJournal.test.ts)
- **Recorded evidence** Restore validates canonical slash-separated paths, rejects Windows drive/ADS/invalid/reserved-name targets, and rejects Windows/macOS case aliases (macOS also normalizes Unicode aliases) before writes. Persisted event parsing remains backward compatible. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-003
- **Remaining work** Concurrent parent directory swaps remain a filesystem limitation
- **Release blocking** No, for the verified scope

<a id="task-time-001"></a>
### TIME-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/reconstruct.ts](../src/core/reconstruct.ts), [src/core/historicalFileReader.ts](../src/core/historicalFileReader.ts)
- **Entry points** Historical editor and replay
- **Tests** [test/core.test.ts](../test/core.test.ts), [test/historicalFileReader.test.ts](../test/historicalFileReader.test.ts)
- **Recorded evidence** Historical reconstruction integrity, snapshots, and selected-file read-only inspection pass old/new fixtures. Seeded property histories compare event-only, snapshot-assisted, and indexed reconstruction at every event. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Measure large histories and cold storage
- **Release blocking** Yes

<a id="task-time-002"></a>
### TIME-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/historicalContentSearch.ts](../src/core/historicalContentSearch.ts), [src/core/configurationHistory.ts](../src/core/configurationHistory.ts), [src/core/historicalSymbolHistory.ts](../src/core/historicalSymbolHistory.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Historical content and configuration history
- **Tests** [test/historicalContentSearch.test.ts](../test/historicalContentSearch.test.ts), [test/configurationHistory.test.ts](../test/configurationHistory.test.ts), [test/historicalSymbolHistory.test.ts](../test/historicalSymbolHistory.test.ts)
- **Recorded evidence** Bounded content and symbol search includes verified original baselines and discovers sessions beyond the catalog head. Search validates visible provenance and content hashes. Coverage limits and manual navigation remain. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TIME-001
- **Remaining work** Coverage limits and manual navigation remain
- **Release blocking** Yes

<a id="task-time-003"></a>
### TIME-003

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/checkpointSuggestions.ts](../src/core/checkpointSuggestions.ts), [src/core/dailyDevelopmentSummary.ts](../src/core/dailyDevelopmentSummary.ts), [src/core/historicalStateComparison.ts](../src/core/historicalStateComparison.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Checkpoint policies, daily summary and session comparison
- **Tests** [test/checkpointSuggestions.test.ts](../test/checkpointSuggestions.test.ts), [test/dailyDevelopmentSummary.test.ts](../test/dailyDevelopmentSummary.test.ts), [test/historicalStateComparison.test.ts](../test/historicalStateComparison.test.ts)
- **Recorded evidence** Manual and opt-in policy checkpoints, passing-run suggestions, daily summaries and cross-session comparison are available. Recorded dependency, configuration and migration mutations can trigger coalesced checkpoints. Passing linked verification endpoints can be checkpointed automatically. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TIME-001
- **Remaining work** Broader automatic triggers and interactive acceptance
- **Release blocking** Yes

<a id="task-time-005"></a>
### TIME-005

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/store.ts](../src/core/store.ts), [src/core/catalogTraversal.ts](../src/core/catalogTraversal.ts), [src/core/historySearch.ts](../src/core/historySearch.ts), [src/core/historicalContentSearch.ts](../src/core/historicalContentSearch.ts), [src/extension.ts](../src/extension.ts), [src/webview/main.tsx](../src/webview/main.tsx)
- **Entry points** Local catalog and history search
- **Tests** [test/catalogPagination.test.ts](../test/catalogPagination.test.ts), [test/historySearch.test.ts](../test/historySearch.test.ts), [test/historicalContentSearch.test.ts](../test/historicalContentSearch.test.ts)
- **Recorded evidence** Bounded metadata and content search navigate exact history targets. Session and checkpoint pages continue beyond the 1,000-row index head using authoritative scans. Catalog fingerprints detect legacy additions without relying on directory timestamp precision. Scans support cancellation and stop at 100,000 entries. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TIME-001, CORE-004
- **Remaining work** Broader performance and native interaction evidence
- **Release blocking** Yes

<a id="task-rec-001"></a>
### REC-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/restore.ts](../src/core/restore.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Restore preview
- **Tests** [test/integration/suite/index.ts](../test/integration/suite/index.ts), [test/core.test.ts](../test/core.test.ts)
- **Recorded evidence** Source Extension Host integration derives changed eligible paths from a complete target snapshot plus later events, verifies every planned path heading and the file-count confirmation in the preview, and confirms workspace bytes, affected-path events, and journal state remain unchanged before confirmation and after cancellation. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-003
- **Remaining work** Retain preview coverage on final build
- **Release blocking** No, for the verified scope

<a id="task-rec-002"></a>
### REC-002

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/restoreJournal.ts](../src/core/restoreJournal.ts), [src/core/restore.ts](../src/core/restore.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Parallax: Recover Interrupted Workspace Restore
- **Tests** [test/restoreJournal.test.ts](../test/restoreJournal.test.ts), [test/core.test.ts](../test/core.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Adds a bounded checksummed local journal written before workspace mutation, deterministic exclusive staging paths, explicit post-restart completion/rollback with diff preview, endpoint-hash conflict refusal, single-file/workspace/recovery root-identity checks, and event-before-journal cleanup ordering when recording is enabled. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** REC-001
- **Remaining work** Document and test remaining filesystem race constraints
- **Release blocking** No, for the verified scope

<a id="task-rec-003"></a>
### REC-003

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/selectiveRecovery.ts](../src/core/selectiveRecovery.ts), [src/core/workspaceSelectiveRecovery.ts](../src/core/workspaceSelectiveRecovery.ts), [src/core/symbolSelectiveRecovery.ts](../src/core/symbolSelectiveRecovery.ts), [src/core/causalChangePlan.ts](../src/core/causalChangePlan.ts), [src/extension.ts](../src/extension.ts), [src/core/semanticRenameRecovery.ts](../src/core/semanticRenameRecovery.ts), [src/core/semanticBindingHistory.ts](../src/core/semanticBindingHistory.ts), [src/core/semanticRecoveryInventory.ts](../src/core/semanticRecoveryInventory.ts)
- **Entry points** Selective recovery and experiment merge
- **Tests** [test/workspaceSelectiveRecovery.test.ts](../test/workspaceSelectiveRecovery.test.ts), [test/symbolSelectiveRecovery.test.ts](../test/symbolSelectiveRecovery.test.ts), [test/causalChangePlan.test.ts](../test/causalChangePlan.test.ts), [test/semanticRenameRecovery.test.ts](../test/semanticRenameRecovery.test.ts), [test/semanticRecoveryWorker.test.ts](../test/semanticRecoveryWorker.test.ts), [test/semanticRecoveryInventory.test.ts](../test/semanticRecoveryInventory.test.ts)
- **Recorded evidence** Single-file hunks and declarations, bounded multi-file three-way recovery, and identifier-only semantic rename proposals use preview, confirmation, conflict checks and a recovery journal. Rename support requires uniquely resolved declarations and explicit stable aliases. Broader semantic selection remains open. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** REC-002
- **Remaining work** Broader semantic selection and native post-recovery acceptance
- **Release blocking** Yes

<a id="task-ver-001"></a>
### VER-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/verification.ts](../src/core/verification.ts), [src/core/verificationExecution.ts](../src/core/verificationExecution.ts), [docs/features/verification-recorder.md](../docs/features/verification-recorder.md)
- **Entry points** Verification profile settings
- **Tests** [test/verification.test.ts](../test/verification.test.ts)
- **Recorded evidence** Specified direct-executable profiles, machine-scoped opt-in, trust/confirmation, eligible-text fingerprint semantics, sidecar version/retention, failure behavior, and privacy in `docs/features/verification-recorder.md` and D-006. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Keep specification aligned with execution boundaries
- **Release blocking** No, for the verified scope

<a id="task-ver-002"></a>
### VER-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/verificationManifest.ts](../src/core/verificationManifest.ts), [src/core/verification.ts](../src/core/verification.ts), [src/core/verificationExecution.ts](../src/core/verificationExecution.ts), [src/core/windowsJobRunner.ts](../src/core/windowsJobRunner.ts), [src/extension.ts](../src/extension.ts), [src/core/verificationEvidence.ts](../src/core/verificationEvidence.ts), [src/verificationMutationWatch.ts](../src/verificationMutationWatch.ts), [src/core/junitEvidence.ts](../src/core/junitEvidence.ts)
- **Entry points** Parallax: Run Verification Profile
- **Tests** [test/verificationManifest.test.ts](../test/verificationManifest.test.ts), [test/verification.test.ts](../test/verification.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts), [test/verificationEvidence.test.ts](../test/verificationEvidence.test.ts), [test/junitEvidence.test.ts](../test/junitEvidence.test.ts)
- **Recorded evidence** Configured profiles link bounded endpoint manifests to results. Optional environment fingerprints, Jest/JUnit IDs and statuses, and delivered mutation counts and hashed per-path IDs are stored separately. Multi-root namespaces and exclusions are covered. Arbitrary test runners and complete mutation attribution remain unsupported. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** VER-001
- **Remaining work** Arbitrary test observation and mutation attribution remain limited
- **Release blocking** Yes

<a id="task-ver-003"></a>
### VER-003

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/lastKnownWorkingState.ts](../src/core/lastKnownWorkingState.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Parallax: Locate Last Known Working State
- **Tests** [test/verification.test.ts](../test/verification.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Locate the newest complete passing state per profile and compare eligible fingerprints and bounded path changes across local roots using linked, replay-verified history. Missing links or changed exclusions fail closed. See verification-recorder and verified workspace locator tests. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** VER-002
- **Remaining work** Expand linked endpoint support and platform checks
- **Release blocking** Yes

<a id="task-ver-004"></a>
### VER-004

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/lastKnownWorkingStatePreview.ts](../src/core/lastKnownWorkingStatePreview.ts), [src/core/causalRewind.ts](../src/core/causalRewind.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Locate Last Known Working State, cleanup command
- **Tests** [test/causalRewind.test.ts](../test/causalRewind.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Linked complete passing states support bounded single-root and multi-root temporary previews, explicit guarded recovery and tracked cleanup. Real Windows VS Code windows verified preview recording suppression, unchanged originals and cleanup for both layouts. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** VER-003, TIME-001, REC-001
- **Remaining work** Verify actual second-window lifecycle and multi-root support
- **Release blocking** Yes

<a id="task-causal-001"></a>
### CAUSAL-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/causalRewind.ts](../src/core/causalRewind.ts), [src/core/causalExperiment.ts](../src/core/causalExperiment.ts), [src/core/wslExperiment.ts](../src/core/wslExperiment.ts), [resources/wsl-experiment-bridge.py](../resources/wsl-experiment-bridge.py), [src/core/linuxExperiment.ts](../src/core/linuxExperiment.ts), [src/core/nativeWorkspaceUri.ts](../src/core/nativeWorkspaceUri.ts), [resources/linux-experiment.py](../resources/linux-experiment.py), [scripts/remote-wsl-causal-acceptance.cjs](../scripts/remote-wsl-causal-acceptance.cjs)
- **Entry points** Parallax: Investigate Failed Verification
- **Tests** [test/causalRewind.test.ts](../test/causalRewind.test.ts), [test/causalExperiment.test.ts](../test/causalExperiment.test.ts), [test/wslExperiment.test.ts](../test/wslExperiment.test.ts), [test/linuxExperiment.test.ts](../test/linuxExperiment.test.ts), [test/nativeWorkspaceUri.test.ts](../test/nativeWorkspaceUri.test.ts)
- **Recorded evidence** Verified endpoint materialization, opt-in Linux x86-64 isolation and a Windows-to-WSL bridge support Python unittest, pytest and doctest. Real delegated-cgroup tests passed locally and in Remote WSL. The Windows bridge passed with a delegated systemd user scope. Ordinary WSL hosts may lack delegation. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** VER-002, TIME-001
- **Remaining work** Native Windows isolation and WSL hosts without delegation
- **Release blocking** Yes

<a id="task-causal-002"></a>
### CAUSAL-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/causalMinimizer.ts](../src/core/causalMinimizer.ts), [src/core/causalExperiment.ts](../src/core/causalExperiment.ts), [src/core/wslExperiment.ts](../src/core/wslExperiment.ts), [src/core/linuxExperiment.ts](../src/core/linuxExperiment.ts), [src/core/causalDependencyGroups.ts](../src/core/causalDependencyGroups.ts)
- **Entry points** Run isolated experiment
- **Tests** [test/causalMinimizer.test.ts](../test/causalMinimizer.test.ts), [test/causalExperiment.test.ts](../test/causalExperiment.test.ts), [test/wslExperiment.test.ts](../test/wslExperiment.test.ts), [test/linuxExperiment.test.ts](../test/linuxExperiment.test.ts), [test/causalDependencyGroups.test.ts](../test/causalDependencyGroups.test.ts)
- **Recorded evidence** Bounded subset/complement minimization supports whole files and text hunks, repeated observations, cached outcomes, failure signatures and Python dependency hints. Unittest, pytest and doctest use the restricted provider. Native Windows isolation and other runtimes remain open. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CAUSAL-001
- **Remaining work** Native providers and additional test frameworks
- **Release blocking** Yes

<a id="task-causal-003"></a>
### CAUSAL-003

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/regressionInvestigation.ts](../src/core/regressionInvestigation.ts), [src/core/causalExperiment.ts](../src/core/causalExperiment.ts), [src/core/causalMinimizer.ts](../src/core/causalMinimizer.ts), [src/core/causalChangePlan.ts](../src/core/causalChangePlan.ts), [src/core/causalResults.ts](../src/core/causalResults.ts), [src/webview/UnifiedActivity.tsx](../src/webview/UnifiedActivity.tsx), [scripts/remote-wsl-causal-acceptance.cjs](../scripts/remote-wsl-causal-acceptance.cjs)
- **Entry points** Investigate Failed Verification
- **Tests** [test/regressionInvestigation.test.ts](../test/regressionInvestigation.test.ts), [test/causalExperiment.test.ts](../test/causalExperiment.test.ts), [test/causalResults.test.ts](../test/causalResults.test.ts), [test/causalChangePlan.test.ts](../test/causalChangePlan.test.ts), [test/regressionWebview.test.ts](../test/regressionWebview.test.ts)
- **Recorded evidence** The sidebar connects bounded file or text-hunk experiments to manual, previewed recovery. A delegated Remote WSL host passed the complete investigation, minimization, cancelled and confirmed recovery, and post-recovery verification workflow. The fixture stubs UI selections and confirmations. Results remain advisory. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CAUSAL-002, REC-003
- **Remaining work** Broader platform providers and test frameworks
- **Release blocking** Yes

<a id="task-blackbox-001"></a>
### BLACKBOX-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/taskActivity.ts](../src/core/taskActivity.ts), [src/core/terminalActivity.ts](../src/core/terminalActivity.ts), [src/core/debugActivity.ts](../src/core/debugActivity.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** VS Code task, terminal and debug observations
- **Tests** [test/taskActivity.test.ts](../test/taskActivity.test.ts), [test/terminalActivity.test.ts](../test/terminalActivity.test.ts), [test/debugActivity.test.ts](../test/debugActivity.test.ts), [test/unifiedBlackBox.test.ts](../test/unifiedBlackBox.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Opt-in task, shell-execution and debug lifecycle observations record bounded metadata without command output. Debug boundaries require an open local workspace folder and a matching active history session. Terminal shell integration and platform coverage remain limited. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001, VER-001
- **Remaining work** Verify shell integration across supported platforms
- **Release blocking** Yes

<a id="task-blackbox-002"></a>
### BLACKBOX-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/unifiedBlackBox.ts](../src/core/unifiedBlackBox.ts), [src/core/taskActivity.ts](../src/core/taskActivity.ts), [src/core/diagnosticActivity.ts](../src/core/diagnosticActivity.ts), [src/core/terminalActivity.ts](../src/core/terminalActivity.ts), [src/core/debugActivity.ts](../src/core/debugActivity.ts), [src/core/codexToolActivity.ts](../src/core/codexToolActivity.ts), [src/webview/UnifiedActivity.tsx](../src/webview/UnifiedActivity.tsx), [src/core/mutationAttribution.ts](../src/core/mutationAttribution.ts), [src/core/mutationAttributionSources.ts](../src/core/mutationAttributionSources.ts), [src/core/mutationAttributionView.ts](../src/core/mutationAttributionView.ts)
- **Entry points** Development activity timeline
- **Tests** [test/unifiedBlackBox.test.ts](../test/unifiedBlackBox.test.ts), [test/regressionWebview.test.ts](../test/regressionWebview.test.ts), [test/mutationAttribution.test.ts](../test/mutationAttribution.test.ts)
- **Recorded evidence** The unified timeline combines history, verification, task, terminal, debug, diagnostic and agent observations. Mutation evidence separates recorded recovery, unverified reports, temporal overlaps, ambiguity and unknown sources. Regression endpoints use the latest matching visible operation. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** BLACKBOX-001
- **Remaining work** Broader capture sources and interactive acceptance
- **Release blocking** Yes

<a id="task-blackbox-003"></a>
### BLACKBOX-003

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/diagnosticActivity.ts](../src/core/diagnosticActivity.ts), [src/extension.ts](../src/extension.ts)
- **Entry points** Diagnostic count observations
- **Tests** [test/diagnosticActivity.test.ts](../test/diagnosticActivity.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** Added a default-off machine-scoped diagnostic observer using the public VS Code diagnostics API. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** BLACKBOX-001, BLACKBOX-002
- **Remaining work** Extend supported diagnostics only with privacy review
- **Release blocking** No, for the verified scope

<a id="task-agent-001"></a>
### AGENT-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [docs/research/agent-hook-compatibility-2026-12.md](../docs/research/agent-hook-compatibility-2026-12.md)
- **Entry points** Provider feasibility research
- **Tests** No automated test mapped
- **Recorded evidence** Completed the source-documented hook feasibility inventory for Codex, Claude Code, and the Copilot harness. It records event/payload exposure, consent/trust boundaries, preview/runtime limitations, an allowlisted boundary-only capture contract, and the next provider recommendation. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-001
- **Remaining work** Revisit provider compatibility when integrating additional adapters
- **Release blocking** No, for the verified scope

<a id="task-agent-002"></a>
### AGENT-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/agentActivity.ts](../src/core/agentActivity.ts), [src/core/codexToolActivity.ts](../src/core/codexToolActivity.ts), [src/core/manualAgentTasks.ts](../src/core/manualAgentTasks.ts), [src/core/codexHookSetup.ts](../src/core/codexHookSetup.ts), [src/core/claudeHookSetup.ts](../src/core/claudeHookSetup.ts), [src/core/claudeSessionBoundaries.ts](../src/core/claudeSessionBoundaries.ts), [src/core/copilotHookSetup.ts](../src/core/copilotHookSetup.ts), [src/core/copilotSessionBoundaries.ts](../src/core/copilotSessionBoundaries.ts), [src/core/clineHookSetup.ts](../src/core/clineHookSetup.ts), [src/core/clineTaskBoundaries.ts](../src/core/clineTaskBoundaries.ts), [src/core/cursorHookSetup.ts](../src/core/cursorHookSetup.ts), [src/core/cursorSessionBoundaries.ts](../src/core/cursorSessionBoundaries.ts), [src/agentHook.ts](../src/agentHook.ts), [scripts/codex-hook-offline.cjs](../scripts/codex-hook-offline.cjs), [src/core/genericAgentReports.ts](../src/core/genericAgentReports.ts), [src/manage.ts](../src/manage.ts), [src/core/grokTerminalHookSetup.ts](../src/core/grokTerminalHookSetup.ts), [src/grokTerminalHook.ts](../src/grokTerminalHook.ts), [scripts/cline-boundary-acceptance.cjs](../scripts/cline-boundary-acceptance.cjs)
- **Entry points** Parallax: Copy Codex Hook Setup; Copy Claude Hook Setup; Manual Agent Tasks
- **Tests** [test/agentActivity.test.ts](../test/agentActivity.test.ts), [test/codexToolActivity.test.ts](../test/codexToolActivity.test.ts), [test/manualAgentTasks.test.ts](../test/manualAgentTasks.test.ts), [test/claudeHook.test.ts](../test/claudeHook.test.ts), [test/copilotHook.test.ts](../test/copilotHook.test.ts), [test/clineHook.test.ts](../test/clineHook.test.ts), [test/cursorHook.test.ts](../test/cursorHook.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts), [test/genericAgentReports.test.ts](../test/genericAgentReports.test.ts), [test/grokTerminalHook.test.ts](../test/grokTerminalHook.test.ts)
- **Recorded evidence** Codex, Claude and Copilot CLI boundaries passed local checks. Cline 4.1.30 passed isolated Windows start, completion and cancellation delivery using a local mock. Cursor Agents Window, Grok Terminal and Cline resume delivery remain unverified. Generic reports are unverified statements. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AGENT-001
- **Remaining work** Cursor Agents Window and Grok Terminal delivery and Cline resume remain unverified
- **Release blocking** Yes

<a id="task-risk-001"></a>
### RISK-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/riskAnalysis.ts](../src/core/riskAnalysis.ts), [src/core/riskContent.ts](../src/core/riskContent.ts), [src/core/agentRiskSignals.ts](../src/core/agentRiskSignals.ts), [src/core/migrationRisk.ts](../src/core/migrationRisk.ts), [src/core/secretDetection.ts](../src/core/secretDetection.ts), [src/extension.ts](../src/extension.ts), [src/core/dependencyRisk.ts](../src/core/dependencyRisk.ts)
- **Entry points** Parallax: Review Session Risk Signals
- **Tests** [test/riskAnalysis.test.ts](../test/riskAnalysis.test.ts), [test/riskContent.test.ts](../test/riskContent.test.ts), [test/agentRiskSignals.test.ts](../test/agentRiskSignals.test.ts), [test/migrationRisk.test.ts](../test/migrationRisk.test.ts), [test/dependencyRisk.test.ts](../test/dependencyRisk.test.ts)
- **Recorded evidence** Bounded review covers task scope, tests, repeated failures, SQL batches, prohibited npm and Python requirements and credential-like values against verified predecessors. Unsupported requirements, missing lineage and read limits are reported as incomplete. Broader language and policy coverage remains limited. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AGENT-002
- **Remaining work** Broader migration semantics and policy coverage
- **Release blocking** Yes

<a id="task-exp-001"></a>
### EXP-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/experimentWorkspaces.ts](../src/core/experimentWorkspaces.ts), [src/core/experimentMetrics.ts](../src/core/experimentMetrics.ts), [src/core/experimentPerformance.ts](../src/core/experimentPerformance.ts), [src/webview/WorkspaceTools.tsx](../src/webview/WorkspaceTools.tsx), [src/extension.ts](../src/extension.ts), [src/core/codexExperimentLaunch.ts](../src/core/codexExperimentLaunch.ts), [src/core/claudeExperimentLaunch.ts](../src/core/claudeExperimentLaunch.ts)
- **Entry points** Experiment Lab
- **Tests** [test/experimentWorkspaces.test.ts](../test/experimentWorkspaces.test.ts), [test/experimentMetrics.test.ts](../test/experimentMetrics.test.ts), [test/experimentPerformance.test.ts](../test/experimentPerformance.test.ts), [test/regressionWebview.test.ts](../test/regressionWebview.test.ts), [test/codexExperimentLaunch.test.ts](../test/codexExperimentLaunch.test.ts), [test/claudeExperimentLaunch.test.ts](../test/claudeExperimentLaunch.test.ts)
- **Recorded evidence** Experiment Lab manages copies, comparisons and selective merges. Confirmed Codex and Claude Code launchers use trusted native executables in managed copies with explicit provider and permission disclosures. They do not merge automatically or provide isolation. Actual model delivery requires an authenticated provider. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-003, REC-002
- **Remaining work** Authenticated model delivery and broader provider validation require owner access
- **Release blocking** Yes

<a id="task-temp-001"></a>
### TEMP-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [src/core/temporalSymbolParser.ts](../src/core/temporalSymbolParser.ts), [docs/research/temporal-symbol-parser-evaluation-2026-12.md](../docs/research/temporal-symbol-parser-evaluation-2026-12.md)
- **Entry points** npm run benchmark:temporal-parser
- **Tests** [test/temporalParser.bench.ts](../test/temporalParser.bench.ts)
- **Recorded evidence** Researched a syntax-only TypeScript/JavaScript declaration model, Apache-2.0 package implications, versioning limits, and parse bounds. Reproducible Windows parse benchmark: `npm run benchmark:temporal-parser`. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TIME-002
- **Remaining work** Complete separate legal review before release
- **Release blocking** No, for the verified scope

<a id="task-temp-002"></a>
### TEMP-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/temporalSymbolParser.ts](../src/core/temporalSymbolParser.ts), [src/core/pythonStructure.ts](../src/core/pythonStructure.ts), [src/core/changeImpact.ts](../src/core/changeImpact.ts), [src/core/historicalTsResolution.ts](../src/core/historicalTsResolution.ts), [src/core/dependencyGraphIndex.ts](../src/core/dependencyGraphIndex.ts), [src/core/crossFileDeclarationCandidates.ts](../src/core/crossFileDeclarationCandidates.ts), [src/extension.ts](../src/extension.ts), [src/core/semanticBindingHistory.ts](../src/core/semanticBindingHistory.ts), [src/core/semanticLineageWorker.ts](../src/core/semanticLineageWorker.ts), [src/core/semanticRenameRecovery.ts](../src/core/semanticRenameRecovery.ts), [src/core/semanticRecoveryInventory.ts](../src/core/semanticRecoveryInventory.ts), [src/core/historicalTsProject.ts](../src/core/historicalTsProject.ts), [src/core/historicalContentSearch.ts](../src/core/historicalContentSearch.ts)
- **Entry points** Historical symbols, impact, dependency graph and semantic history
- **Tests** [test/pythonStructure.test.ts](../test/pythonStructure.test.ts), [test/dependencyGraphIndex.test.ts](../test/dependencyGraphIndex.test.ts), [test/historicalSymbolHistory.test.ts](../test/historicalSymbolHistory.test.ts), [test/changeImpact.test.ts](../test/changeImpact.test.ts), [test/historicalTsResolution.test.ts](../test/historicalTsResolution.test.ts), [test/crossFileDeclarationCandidates.test.ts](../test/crossFileDeclarationCandidates.test.ts), [test/semanticBindingHistory.test.ts](../test/semanticBindingHistory.test.ts), [test/semanticRenameRecovery.test.ts](../test/semanticRenameRecovery.test.ts), [test/semanticSymbolLineage.test.ts](../test/semanticSymbolLineage.test.ts), [test/resumableSearch.test.ts](../test/resumableSearch.test.ts)
- **Recorded evidence** Bounded TypeScript checker witnesses cover nested projects, direct composite references, named and unique wildcard re-exports, aliases and unique moved consumers. A changed moved consumer may use a unique two-declaration outline as advisory evidence. Package inheritance, output redirects and transitive references remain unsupported. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TEMP-001
- **Remaining work** Package-based inheritance, emitted-output redirects and transitive project-reference resolution remain unsupported
- **Release blocking** Yes

<a id="task-mem-001"></a>
### MEM-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/manage.ts](../src/manage.ts), [src/core/managedMemory.ts](../src/core/managedMemory.ts), [src/core/developmentMemory.ts](../src/core/developmentMemory.ts), [src/core/developmentMemoryEvidence.ts](../src/core/developmentMemoryEvidence.ts), [src/core/checkpointEvidence.ts](../src/core/checkpointEvidence.ts), [src/core/developmentKnowledge.ts](../src/core/developmentKnowledge.ts), [src/core/localInspection.ts](../src/core/localInspection.ts), [src/webview/WorkspaceTools.tsx](../src/webview/WorkspaceTools.tsx), [src/extension.ts](../src/extension.ts), [src/core/taskActivity.ts](../src/core/taskActivity.ts), [src/core/verificationEvidence.ts](../src/core/verificationEvidence.ts), [src/core/causalResults.ts](../src/core/causalResults.ts), [src/core/historySidecarArchive.ts](../src/core/historySidecarArchive.ts), [src/core/historyArchiveActivity.ts](../src/core/historyArchiveActivity.ts)
- **Entry points** Development Memory, CLI and MCP
- **Tests** [test/developmentMemory.test.ts](../test/developmentMemory.test.ts), [test/developmentKnowledge.test.ts](../test/developmentKnowledge.test.ts), [test/managedMemory.test.ts](../test/managedMemory.test.ts), [test/localInspection.test.ts](../test/localInspection.test.ts), [test/memoryTaskEvidence.test.ts](../test/memoryTaskEvidence.test.ts), [test/memoryCausalEvidence.test.ts](../test/memoryCausalEvidence.test.ts), [test/historySidecarArchive.test.ts](../test/historySidecarArchive.test.ts)
- **Recorded evidence** Categorized notes, structured decisions, evidence-aware search, export, pruning and preview-confirmed CLI management are available. References can resolve events, files, checkpoints, verification runs, completed task observations and validated causal reports with visible path plans. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TIME-002, VER-002
- **Remaining work** Additional evidence types remain open
- **Release blocking** Yes

<a id="task-interop-001"></a>
### INTEROP-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/manage.ts](../src/manage.ts), [src/core/historySessionDeletion.ts](../src/core/historySessionDeletion.ts), [src/core/historyDeletionVerification.ts](../src/core/historyDeletionVerification.ts), [src/core/historyDeletionDiagnostics.ts](../src/core/historyDeletionDiagnostics.ts), [src/core/diagnosticActivity.ts](../src/core/diagnosticActivity.ts), [src/core/verification.ts](../src/core/verification.ts), [src/core/historyDeletionUiPolicy.ts](../src/core/historyDeletionUiPolicy.ts), [src/historyArchive.ts](../src/historyArchive.ts), [src/mergeHistory.ts](../src/mergeHistory.ts), [src/core/localInspection.ts](../src/core/localInspection.ts), [src/core/managedCheckpoint.ts](../src/core/managedCheckpoint.ts), [src/core/managedMemory.ts](../src/core/managedMemory.ts), [src/core/managedExperimentArchive.ts](../src/core/managedExperimentArchive.ts), [src/core/historyArchive.ts](../src/core/historyArchive.ts), [src/core/historyArchiveMerge.ts](../src/core/historyArchiveMerge.ts), [src/core/activeHistoryMerge.ts](../src/core/activeHistoryMerge.ts), [src/core/historyMaintenanceLease.ts](../src/core/historyMaintenanceLease.ts), [src/core/storageCompaction.ts](../src/core/storageCompaction.ts), [src/core/storageGarbageCollection.ts](../src/core/storageGarbageCollection.ts), [src/core/sidecarMaintenanceLease.ts](../src/core/sidecarMaintenanceLease.ts), [src/core/storageIdentity.ts](../src/core/storageIdentity.ts), [src/core/content.ts](../src/core/content.ts), [src/core/genericAgentReports.ts](../src/core/genericAgentReports.ts), [src/core/reclaimWriterLock.ts](../src/core/reclaimWriterLock.ts), [src/core/durableSidecar.ts](../src/core/durableSidecar.ts)
- **Entry points** Local CLI and VS Code history maintenance
- **Tests** [test/historySessionDeletion.test.ts](../test/historySessionDeletion.test.ts), [test/memoryPendingMaintenance.test.ts](../test/memoryPendingMaintenance.test.ts), [test/historyDeletionUiPolicy.test.ts](../test/historyDeletionUiPolicy.test.ts), [test/localInspection.test.ts](../test/localInspection.test.ts), [test/managedCheckpoint.test.ts](../test/managedCheckpoint.test.ts), [test/historyArchive.test.ts](../test/historyArchive.test.ts), [test/historyArchiveMerge.test.ts](../test/historyArchiveMerge.test.ts), [test/activeHistoryMerge.test.ts](../test/activeHistoryMerge.test.ts), [test/historyMaintenanceLease.test.ts](../test/historyMaintenanceLease.test.ts), [test/historySidecarArchive.test.ts](../test/historySidecarArchive.test.ts), [test/storageCompaction.test.ts](../test/storageCompaction.test.ts), [test/storageGarbageCollection.test.ts](../test/storageGarbageCollection.test.ts), [test/contentPublication.test.ts](../test/contentPublication.test.ts), [test/genericAgentMaintenance.test.ts](../test/genericAgentMaintenance.test.ts), [test/reclaimWriterLock.test.ts](../test/reclaimWriterLock.test.ts), [test/durableSidecar.test.ts](../test/durableSidecar.test.ts)
- **Recorded evidence** Guarded deletion and restoration cover explicitly linked file history, verification, diagnostics, tasks, terminals, debug activity, causal reports and direct memory references. Writer fences protect pending maintenance. Unsupported or unlinked sidecars remain outside the protocol. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-003
- **Remaining work** Deletion with unsupported sidecars and noncooperating writers
- **Release blocking** Yes

<a id="task-interop-002"></a>
### INTEROP-002

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/mcp.ts](../src/mcp.ts), [src/core/localInspectionProtocol.ts](../src/core/localInspectionProtocol.ts)
- **Entry points** node out/mcp.js
- **Tests** [test/localInspection.test.ts](../test/localInspection.test.ts), [test/mcpClient.test.ts](../test/mcpClient.test.ts), [scripts/mcp-sdk-acceptance.cjs](../scripts/mcp-sdk-acceptance.cjs)
- **Recorded evidence** Independent official MCP Python SDK 1.26.0 clients passed on Windows and WSL2 against populated local stores, checking 18 read-only tools, exclusions, invalid input and unchanged history. Additional client environments remain open. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** INTEROP-001
- **Remaining work** Verify additional clients and platforms
- **Release blocking** Yes

<a id="task-export-001"></a>
### EXPORT-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/bundle.ts](../src/bundle.ts), [src/historyArchive.ts](../src/historyArchive.ts), [src/mergeHistory.ts](../src/mergeHistory.ts), [src/core/historyArchive.ts](../src/core/historyArchive.ts), [src/core/historySidecarArchive.ts](../src/core/historySidecarArchive.ts), [src/core/historyArchiveMerge.ts](../src/core/historyArchiveMerge.ts), [src/core/reproductionBundle.ts](../src/core/reproductionBundle.ts), [src/core/bundleWorkspace.ts](../src/core/bundleWorkspace.ts), [src/core/reproductionReport.ts](../src/core/reproductionReport.ts), [src/core/activeHistoryMerge.ts](../src/core/activeHistoryMerge.ts), [scripts/sidecar-cross-platform-acceptance.cjs](../scripts/sidecar-cross-platform-acceptance.cjs)
- **Entry points** Parallax archive and reproduction commands, node out/historyArchive.js, node out/mergeHistory.js
- **Tests** [test/historyArchive.test.ts](../test/historyArchive.test.ts), [test/historyArchiveMerge.test.ts](../test/historyArchiveMerge.test.ts), [test/historySidecarArchive.test.ts](../test/historySidecarArchive.test.ts), [test/reproductionBundle.test.ts](../test/reproductionBundle.test.ts), [test/bundleWorkspace.test.ts](../test/bundleWorkspace.test.ts), [test/reproductionReport.test.ts](../test/reproductionReport.test.ts)
- **Recorded evidence** Selected files, verification summaries and reviewed instructions support reproduction bundles and editable issue drafts. File-history and opt-in sidecar archives stage into new stores. Confirmed additive merge supports stopped stores with shared writer locks. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-003
- **Remaining work** Broader filesystem configurations and unsupported sidecars remain outside verified scope
- **Release blocking** Yes

<a id="task-ai-001"></a>
### AI-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/localAi.ts](../src/core/localAi.ts), [docs/features/optional-ai-intelligence.md](../docs/features/optional-ai-intelligence.md), [src/extension.ts](../src/extension.ts)
- **Entry points** Optional local AI search and explanations
- **Tests** [test/localAi.test.ts](../test/localAi.test.ts)
- **Recorded evidence** Opt-in loopback AI explains aggregate evidence and proposes reviewed search terms. A real 1.7B model passed llama.cpp and official Ollama provider fixtures. Network-isolated Ollama and installed Windows consent decline/confirmation passed. Broader model and environment coverage remains open. See docs/environment-validation.md. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** MEM-001, PRIV-001
- **Remaining work** Broader model and environment coverage
- **Release blocking** Yes

<a id="task-ui-001"></a>
### UI-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/webview/main.tsx](../src/webview/main.tsx), [src/webview/WorkspaceOverview.tsx](../src/webview/WorkspaceOverview.tsx), [src/webview/WorkspaceTools.tsx](../src/webview/WorkspaceTools.tsx), [src/webview/UnifiedActivity.tsx](../src/webview/UnifiedActivity.tsx), [media/style.css](../media/style.css)
- **Entry points** Parallax History view
- **Tests** [test/regressionWebview.test.ts](../test/regressionWebview.test.ts), [test/webview.test.ts](../test/webview.test.ts), [test/workspaceToolsProtocol.test.ts](../test/workspaceToolsProtocol.test.ts), [test/contributions.test.ts](../test/contributions.test.ts), [scripts/native-webview-acceptance.cjs](../scripts/native-webview-acceptance.cjs)
- **Recorded evidence** The sidebar includes investigation, recovery, experiments, memory, code intelligence, manual agent tasks and reproduction. Timeline pages render at most 200 loaded events, with keyboard and replay navigation. Simulated axe checks and native Windows light, dark, high-contrast and wide sidebar checks passed. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** feature slices
- **Remaining work** Manual screen-reader and OS accessibility acceptance
- **Release blocking** Yes

<a id="task-priv-001"></a>
### PRIV-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [src/core/boundedWorkspaceFile.ts](../src/core/boundedWorkspaceFile.ts), [src/core/secretDetection.ts](../src/core/secretDetection.ts), [src/core/excludes.ts](../src/core/excludes.ts), [src/core/historicalPathAccess.ts](../src/core/historicalPathAccess.ts), [src/core/pathSafety.ts](../src/core/pathSafety.ts)
- **Entry points** Privacy and exclusion settings
- **Tests** [test/boundedWorkspaceFile.test.ts](../test/boundedWorkspaceFile.test.ts), [test/core.test.ts](../test/core.test.ts), [test/riskContent.test.ts](../test/riskContent.test.ts), [test/safeGlob.test.ts](../test/safeGlob.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts)
- **Recorded evidence** D-014 Git metadata filtering and D-015 credential detection are independently reviewed. The npm registry `_authToken` false negative is fixed with colon-boundary detection, a default `.npmrc` exclusion, baseline omission, and watcher/save regressions. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** AUD-003
- **Remaining work** Complete cross-platform privacy checks and document heuristic limits
- **Release blocking** Yes

<a id="task-perf-001"></a>
### PERF-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [docs/benchmarks/catalog-discovery.md](../docs/benchmarks/catalog-discovery.md), [docs/research/snapshot-reconstruction-resource-review-2026-12.md](../docs/research/snapshot-reconstruction-resource-review-2026-12.md), [src/core/store.ts](../src/core/store.ts), [scripts/benchmark-catalog-cold.cjs](../scripts/benchmark-catalog-cold.cjs), [docs/benchmarks/content-publication.md](../docs/benchmarks/content-publication.md), [docs/benchmarks/workspaces.md](../docs/benchmarks/workspaces.md)
- **Entry points** Benchmark scripts
- **Tests** [test/historySearch.bench.ts](../test/historySearch.bench.ts), [test/snapshotManifestBound.bench.ts](../test/snapshotManifestBound.bench.ts), [test/catalogPagination.test.ts](../test/catalogPagination.test.ts)
- **Recorded evidence** Windows 100/1,000/5,000-file workspace, publication, storage and search benchmarks were rerun against `c54ad4c`. See docs/benchmarks/workspaces.md. Cold disks and large distinct blobs remain unverified. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-004
- **Remaining work** Cold disk activation and full 5,000-session migration
- **Release blocking** Yes

<a id="task-compat-001"></a>
### COMPAT-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [.github/workflows/ci.yml](../.github/workflows/ci.yml), [src/core/pathSafety.ts](../src/core/pathSafety.ts), [src/core/nativeWorkspaceUri.ts](../src/core/nativeWorkspaceUri.ts)
- **Entry points** Hosted CI and VS Code hosts
- **Tests** [test/integration/run.ts](../test/integration/run.ts), [test/integration/run-installed.ts](../test/integration/run-installed.ts), [test/nativeWorkspaceUri.test.ts](../test/nativeWorkspaceUri.test.ts)
- **Recorded evidence** Windows, Linux and Remote WSL recording, restore and root switching passed locally within the tested scopes. Hosted CI results are tracked in FINAL_STATUS.md. macOS is outside current release scope. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CORE-006
- **Remaining work** Hosted Windows/Linux CI on final commit; macOS outside release scope
- **Release blocking** Yes

<a id="task-test-001"></a>
### TEST-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [TEST_MATRIX.md](../TEST_MATRIX.md), [package.json](../package.json)
- **Entry points** npm test, npm run test:integration
- **Tests** [test/core.test.ts](../test/core.test.ts), [test/webview.test.ts](../test/webview.test.ts), [test/integration/suite/index.ts](../test/integration/suite/index.ts), [test/ownedTempCleanup.test.ts](../test/ownedTempCleanup.test.ts)
- **Recorded evidence** Local Windows passed 818 tests with 23 pending. Clean WSL runtime validation passed 818 with 23 pending. Hosted CI and installed hosts passed for `c54ad4c`. See TEST_MATRIX.md. Manual assistive-technology acceptance remains open. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** all feature tasks
- **Remaining work** Verify broad coverage, full workflows and additional platforms
- **Release blocking** Yes

<a id="task-demo-001"></a>
### DEMO-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [scripts/demo.cjs](../scripts/demo.cjs), [scripts/regression-workflow.cjs](../scripts/regression-workflow.cjs)
- **Entry points** npm run demo, npm run demo:regression
- **Tests** No automated test mapped
- **Recorded evidence** Runnable fixtures cover lost code, recovery safety, development memory, parallel experiments and Black Box observations. The regression workflow uses explicit manual task boundaries, real verification and recovery. The isolated Python fixture tests interacting changes. Hook and diagnostic demo observations are simulated. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** VER-002, CAUSAL-003
- **Remaining work** Full isolated Linux workflow and visual walkthroughs
- **Release blocking** Yes

<a id="task-ci-001"></a>
### CI-001

- **Status** IMPLEMENTED AND VERIFIED
- **Source** [.github/workflows/ci.yml](../.github/workflows/ci.yml)
- **Entry points** GitHub Actions
- **Tests** No automated test mapped
- **Recorded evidence** [Hosted CI](https://github.com/Parag-098/Parallax/actions/runs/50242910619) passed on Windows and Linux for `c54ad4c`, including development and installed hosts, VSIX inspection, credential scanning and dependency audit. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** TOOL-001, TEST-001
- **Remaining work** Verify hosted CI for the final documentation revision
- **Release blocking** No, for the verified scope

<a id="task-release-001"></a>
### RELEASE-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md), [docs/RELEASING.md](../docs/RELEASING.md), [package.json](../package.json)
- **Entry points** npm run package, release checklist
- **Tests** [test/integration/run-installed.ts](../test/integration/run-installed.ts)
- **Recorded evidence** The local VSIX and checksum are recorded in FINAL_STATUS.md. Selected closed-session export preserves the source. In-place deletion supports directly event-linked memory notes and validated session-linked verification and diagnostic records; other sidecars remain unsupported. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** CI-001
- **Remaining work** Complete final acceptance and package after integration
- **Release blocking** Yes

<a id="task-oss-001"></a>
### OSS-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md), [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md), [docs/CONFIGURATION.md](../docs/CONFIGURATION.md)
- **Entry points** Repository documentation
- **Tests** No automated test mapped
- **Recorded evidence** Open-source contribution and security documents exist alongside configuration and local interoperability guides. Legal review remains. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** status-accurate docs
- **Remaining work** Reconcile documentation with final implementation
- **Release blocking** Yes

<a id="task-showcase-001"></a>
### SHOWCASE-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [SHOWCASE.md](../SHOWCASE.md)
- **Entry points** Showcase and walkthrough
- **Tests** No automated test mapped
- **Recorded evidence** The showcase includes labeled simulated-host screenshots and runnable walkthroughs. Native Windows screenshots and theme checks are available. Wide-layout and screen-reader review remain open. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** UI-001, release candidate
- **Remaining work** Manual screen-reader review and remaining showcase validation
- **Release blocking** Yes

<a id="task-accept-001"></a>
### ACCEPT-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [RELEASE_ACCEPTANCE.md](../RELEASE_ACCEPTANCE.md), [TASKS.md](../TASKS.md)
- **Entry points** Acceptance matrix
- **Tests** No automated test mapped
- **Recorded evidence** Added a 40-row §34 acceptance map with current implementation status, evidence, and remaining gaps in `RELEASE_ACCEPTANCE.md`. Full acceptance remains open because multiple mandatory capabilities are Planned/Research, manual accessibility review remains open, and release blockers remain. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** all applicable tasks
- **Remaining work** Complete mandatory requirements and independent acceptance review
- **Release blocking** Yes

<a id="task-review-001"></a>
### REVIEW-001

- **Status** PARTIALLY IMPLEMENTED
- **Source** [docs/review/independent-review-release-20261217.md](../docs/review/independent-review-release-20261217.md), [docs/review/independent-review-claude-catalog-20261217.md](../docs/review/independent-review-claude-catalog-20261217.md), [docs/review/independent-review-semantic-lineage-2026-12.md](../docs/review/independent-review-semantic-lineage-2026-12.md), [docs/review/INDEPENDENT_REVIEWER.md](../docs/review/INDEPENDENT_REVIEWER.md), [RELEASE_ACCEPTANCE.md](../RELEASE_ACCEPTANCE.md), [docs/review/independent-review-content-publication-2026-12-17.md](../docs/review/independent-review-content-publication-2026-12-17.md)
- **Entry points** Independent review records
- **Tests** No automated test mapped
- **Recorded evidence** Independent scoped reviews covered recovery, storage, locks, catalog, hooks, semantic lineage, remote isolation and content publication. Actionable findings were corrected and rechecked. Remaining product and external acceptance gates prevent full approval. See [task inventory](../TASKS.md) for the full record.
- **Dependencies** each substantial change
- **Remaining work** Full release approval awaits remaining product and external gates
- **Release blocking** Yes
