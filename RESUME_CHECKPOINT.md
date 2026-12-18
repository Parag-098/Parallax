# Current candidate · 2026-12-18

Code revision `c54ad4c` passed clean WSL validation. Windows runtime `8e044e1` passed full coverage and the final test adjustment passed on both platforms. The candidate and remaining acceptance gates are recorded in [FINAL_STATUS.md](FINAL_STATUS.md). Hosted validation is tracked in [run 50242910619](https://github.com/Parag-098/Parallax/actions/runs/50242910619).

# Current handover · 2026-12-18

Code revision `bbe8f85` passed [hosted CI](https://github.com/Parag-098/Parallax/actions/runs/50238111748), local Windows validation and exact installed-VSIX acceptance. Clean WSL validation of the preceding runtime revision passed. The candidate and remaining acceptance gates are recorded in [FINAL_STATUS.md](FINAL_STATUS.md).

# Integrated handover · 2026-12-18

Runtime revision `f9ead9170f10903b2640370bb1a42bcd7f750e5f` passed local Windows and clean Linux suites, [hosted CI](https://github.com/Parag-098/Parallax/actions/runs/50232635514), and the local Windows installed-VSIX check. The final evidence and open acceptance gates are recorded in [FINAL_STATUS.md](FINAL_STATUS.md).

# Earlier checkpoint · 2026-12-18

## Final validation and handover

Implementation revision `0b46968` bounds installed-host cleanup retries and preserves both host and cleanup errors. The revision passed hosted Windows and Linux CI and installed-host checks on Windows 1.85 and 1.150. The preceding runtime revision `c6e1e22` passed clean WSL validation. The selected-session export remains limited to closed file history. See [FINAL_STATUS.md](FINAL_STATUS.md) for the current release gate and evidence.

## Selected history export · 2026-12-18

Selected closed sessions can be exported through VS Code or the CLI. The preview lists session IDs and identifies sidecars as excluded. The original store is unchanged. This provides a way to stage a selected history copy, with full in-place history deletion still open.

Eight archive tests, build, lint, type checking and independent review passed. The review's two low findings were addressed by filtering the picker to closed sessions and listing IDs in the preview. Run final integrated checks and package verification for the next revision.


## Release verification · 2026-12-18

Windows full suite passed with 770 passing and 22 pending. The inspected VSIX contained 227 entries and 219 matching runtime files. The initial installed-host run timed out in a test-only Codex bridge invocation under concurrent load. Its test allowance and diagnostics were improved.

Clean Linux build, lint, type checking and instrumented suite passed with 771 passing and 21 pending. Core line coverage was 94.95%, function coverage 95.47%, and branch coverage 81%. The source was the preceding search revision; the subsequent Copilot setup change has focused real-CLI validation.

Copilot CLI 1.0.105 delivered start and end boundaries using the generated direct-executable hooks in an offline loopback fixture. Five focused tests, build, lint, type checking, matrix validation and independent source review passed. Refreshing the fixture's consent control models the extension's live authorization heartbeat. The updated package and installed-host checks remain to be completed.


## Search traversal checkpoint · 2026-12-18

Commit 48ee3dd bounds metadata catalog traversal to one scan and detects concurrent catalog changes. The Windows 5,000-session fixture measured 1.95 seconds for an older-session query, compared with 9.58 seconds before the change. Hosted validation is tracked in [run 50220325756](https://github.com/Parag-098/Parallax/actions/runs/50220325756).

The current follow-up lazily reads event bounds, stops opening older streams at the scan limit, and skips catalogs that cannot match the query. Twenty focused tests, lint, extension compilation and independent source review passed. Full release acceptance remains open as documented in FINAL_STATUS.md and the requirement matrix.


## Current work · 2026-12-18

The assignment remains active on `main`. Preserve the unrelated untracked `square-image.jpg`.

Structural history now labels bounded TypeScript, JavaScript and Python syntax changes. JSX and Python f-strings retain exact evidence without a structural label. Focused tests, build, lint and independent review passed. Commit `c4b2ead` was pushed.

Causal dependency hints now use bounded Python syntax parsing, yielding between sources for cancellation. Focused tests, build, lint and independent review passed. Commit `4696966` was pushed. The real delegated Linux regression demo then completed 18 isolated calls, selected both interacting changes and preserved the unrelated endpoint change and later edit. The fixture and evidence were pushed as `6466a9a`. The agent boundary in the demo is manually reported.

Hosted validation for [c4b2ead](https://github.com/Parag-098/Parallax/actions/runs/50217926757) passed Windows, Linux and audit. Later hosted runs are still being checked. Windows VS Code 1.150 source-host integration passed the structural navigation regression, including selection of an earlier revision and a nonzero editor position. Independent review approved. Full release acceptance remains open, including manual accessibility and legal review, platform isolation limits and the remaining requirements in the matrix.


Hosted validation passed Windows, Linux and audit for [c12b350](https://github.com/Parag-098/Parallax/actions/runs/50211997780) and [d2e69aa](https://github.com/Parag-098/Parallax/actions/runs/50211230199). The current milestone adds separately opted-in Codex post-tool category observations, consent controls, sidecar maintenance and workspace-scoped timeline rows. Build, lint, type checking, focused tests and Windows VS Code source-host validation passed. Independent review approved. Codex 0.169.0 discovered and trusted the hook, but local execution policy blocked the synthetic shell command before post-hook delivery. Real delivery remains unverified. Push and verify hosted validation.

The debug boundary milestone is pushed as `d2e69aa`. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50211230199) is in progress. The current follow-up integrates exact-session debug boundaries into the unified timeline with isolated source failures and paging checks. Focused reader and webview tests, lint, type checking and Windows source-host validation passed. Independent source review approved. The host probe uses simulated debug boundaries; real public debugger delivery remains unverified. Push the follow-up and verify hosted results.

The [hosted run for 4a21647](https://github.com/Parag-098/Parallax/actions/runs/50207977152) passed Windows, Linux and dependency audit. The current milestone adds default-off debug lifecycle observations with bounded local storage and explicit opt-out checks. Independent review approved the corrected implementation. Focused tests, build, lint, type checking and Windows VS Code source-host lifecycle passed. The host probe invokes the production observers through a gated test hook across verification capture. Real debugger launch was intermittent and remains unverified by this probe. Push and verify hosted validation.

The [hosted run for e595aef](https://github.com/Parag-098/Parallax/actions/runs/50206779917) passed Linux and dependency audit. Windows validation was in progress at the last check. The current milestone adds opt-in task-linked note archives and retains task and causal note references during copy compaction. Invalid task data omits task-linked notes while preserving unrelated data. Independent review approved the implementation. Validate the final regression tests and push this milestone.

The [hosted run for 61ce6bc](https://github.com/Parag-098/Parallax/actions/runs/50205038596) exposed a Linux test race when reading the active editor. Navigation tests now capture the actual returned editor. The current milestone adds causal-report-linked development notes with validated path plans, local policy checks, CLI confirmation and opt-in archive linkage. Legacy reports without plans cannot be linked. Independent review approved the final changes. Focused tests, build, lint, type checking and Windows VS Code source-host lifecycle passed. Push and verify hosted Windows, Linux and audit for this revision.

The [hosted run for 0c229cc](https://github.com/Parag-098/Parallax/actions/runs/50203005256) passed Linux and dependency audit. Windows packaged-host validation timed out in the diagnostic-cap fixture. The fixture now uses independent diagnostic collections and unique paths for each cap, avoiding removal notifications from the preceding fixture. Independent review approved the correction.

Current changes trace identical, unique moved semantic consumers and let users open their recorded import witnesses. Ambiguous mappings are withheld. Focused tests, lint, type checking, Windows source-host navigation and installed-VSIX host validation passed. Push the combined milestone and inspect hosted results.

The historical bookmark milestone `9dddd2e` is pushed. Its hosted validation is tracked at [run 50201901990](https://github.com/Parag-098/Parallax/actions/runs/50201901990).

Current changes add opt-in JUnit XML test evidence alongside existing Jest support. A real pytest report produced the expected passed, failed and pending statuses. Focused tests, lint, type checking and production audit passed. The inspected local VSIX has 223 entries, 215 matching runtime files and no forbidden entries or packaged credential matches. Independent review approved the corrected parser. Push the milestone and inspect hosted validation.

The assignment remains active on `main`. Preserve the unrelated untracked `square-image.jpg`.

Commit `10aea71` added verified-endpoint checkpoints and revisioned preview tracking. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50200219415) passed Linux and audit. Windows validation is still running.

Current changes add named bookmarks for visible historical file events, including closed sessions. The host rejects excluded paths in a full snapshot and rechecks workspace policy before publication. The Windows source-host test passed current and older sessions, mismatched IDs, excluded paths and policy changes during the prompt. Build, focused tests, lint and type checks passed. Documentation now describes bounded relative TypeScript inheritance accurately. Push after review and check hosted validation.

Commit `6996ac6` added opt-in configuration transition checkpoints. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50197889961) passed Linux and audit but failed Windows in the intermittent preview identity test. VS Code global-state updates can replace the cached state with an older value. Preview tracking now uses a revisioned local file with short cross-window locks and conditional updates, importing the legacy value on first access. The bounded marker reader and directory identity are checked before cleanup. Pathname-based recursive deletion remains a documented limitation.

The current changes also add opt-in checkpoints at exact linked passing verification endpoints. Tests cover sequence-aware activity tracking, concurrent preview updates, aliases and migration. Focused tests, build, lint, type checking and Windows VS Code source-host lifecycle passed. Push the reviewed changes and check hosted Windows, Linux and audit.

The [hosted run for e27cba3](https://github.com/Parag-098/Parallax/actions/runs/50195985624) passed Windows, Linux and dependency audit. The preceding [1eac390 run](https://github.com/Parag-098/Parallax/actions/runs/50195426472) failed a Windows preview identity-race test. The cause remains unconfirmed. The test now captures errors and verifies the tracked preview path using platform path semantics.

Current changes add opt-in, coalesced checkpoints after recorded dependency, configuration and migration changes. Recovery backup saves are excluded. Cross-category renames select an enabled category, and failed attempts can retry. Independent review approved the final changes. Focused tests, build, lint, type checking and the Windows VS Code source-host lifecycle passed. Push and verify the hosted jobs for this revision.

Commit `1eac3900747383767af0c26a1c3dc65a14bdaff5` carries named TypeScript bases through recovery and hardens Windows cleanup. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50195426472) is in progress. The current follow-up resolves inherited aliases in graph and impact references for a single complete bounded TypeScript project. Independent review found and approved a correction to exact root-set membership. Focused tests, lint and type checking passed. Push and check hosted validation.

Commit `1b0a51b98bdadf8826899ab9189d7338f5cd1df1` added historical TypeScript inheritance. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50192912200) failed both unit suites on an invalid no-base-URL alias fixture. The fixture is corrected. The follow-up adds named base configuration capture and single-project recovery, rejects ambiguous named-only projects, and fixes graph source selection. Independent review approved the changes.

The preceding Windows host run exposed an intermittent restore cleanup failure. Windows now retries deletion of the same pinned backup directory for bounded sharing/nonempty errors and reports bounded recovery diagnostics. The Windows identity-change test seam remains active until explicitly reset. Independent review approved the cleanup changes. Windows full tests passed with 723 passing and 22 pending on the preceding build, followed by 12 focused final tests, build, lint, typecheck and Windows source-host acceptance on the final changes. Push this milestone and verify the hosted jobs, including packaged hosts.

Commit `334ce179fefc75f489c593d12b087338c8a7fca4` moved verification reconstruction into the bounded worker. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50191895132) is being checked. Current changes support bounded relative TypeScript configuration inheritance and reject ambiguous project roots, invalid aliases and triple-slash references. Independent review approved the corrected source. Build, lint, typecheck and 50 focused tests passed. Push this milestone and verify hosted results.

Commit `23e86a4555faa191387f35cebc8c4863065da795` added complete-anchor workspace reconstruction. Its [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50189742187) passed Linux and audit and failed Windows in a follow-up preview test. The test declined the existing-copy cleanup prompt, leaving no new copy to assert. The harness now explicitly handles the cleanup prompt.

Current changes extend the local reference worker to verification endpoint capture and linked comparisons. A bounded serialized queue, cancellation and yielding response validation protect the host. Independent source review approved the changes. Focused Windows and Linux tests, build, lint, typecheck and Windows source-host and installed-VSIX checks passed. The inspected candidate in `artifacts/final-acceptance/verification-worker-20261218` has SHA-256 `f64930f872368e5f6b6dbbf759ba37113b741631e2c7a3cf2846fb9c014044a6`, 206 matching runtime files and no forbidden entries or packaged credential matches. Inspect hosted jobs for this revision after pushing.

## Previous checkpoint

Commit `3face649966d16da563d172b0fa1efc11a937933` added anchored restore and journal safety. Its hosted [run 50187611059](https://github.com/Parag-098/Parallax/actions/runs/50187611059) passed Linux and dependency audit. Windows failed a Last Known Working State follow-up copy assertion. The failure log did not identify the missing action. Test diagnostics now capture the warnings and information messages.

Current changes move full-workspace reference reconstruction to a cancellable read-only worker. Review found that a newer incomplete snapshot could supersede an older complete inventory. Restore now replays from a complete anchor and returns that anchor's omission metadata. Verification links use the same complete-anchor rule. Independent review approved the fix. Focused Windows and WSL tests passed, including incomplete-anchor and cancellation regressions. Build, lint and type checks passed.

The inspected local VSIX in `artifacts/final-acceptance/workspace-reference-20261218` has SHA-256 `d758a6083f40d7dec40a3b1c6a66fc825795ccc936e73e1c1a0eaac60b3535d4`. Inspection matched 206 runtime files with no forbidden entries or packaged credential matches. Windows source-host and installed-VSIX verification passed. Push the reviewed changes, then inspect the exact commit's hosted Windows, Linux and audit results.

## Previous checkpoint

The assignment remains active on `main`. The remote includes `0972045` and local commits include `de0153a` and `bd3f718`. The user requested continuous completion and hosted verification. Preserve the unrelated untracked `square-image.jpg`.

Current work covers bounded causal archive plans, TypeScript re-export chains, observed recovery attribution, causal and manual-task storage maintenance, and garbage-collection path safety. The causal and semantic changes have scoped review. Manual maintenance and GC corrections are being reviewed and tested. Do not stage unrelated files.

After the agents freeze their changes, run focused tests, build, lint and type checks. Package and inspect a new VSIX, scan it for credential patterns, commit and push the reviewed changes, then verify Windows, Linux and audit jobs for the exact source revision. Update release evidence and record remaining gates accurately. See `FINAL_STATUS.md` and `docs/REQUIREMENT_MATRIX.md` for the preceding verified scope.

The preceding hosted Linux failure was an outdated multi-hop re-export test. It has been corrected and the focused test passed. The reviewed storage-safety candidate has passed local build, lint, type checks and package inspection. Installed Windows validation is running. A native Windows garbage-collection safety primitive is under feasibility review.

# Final execution state - 2026-12-17

The local candidate is `artifacts/final-acceptance/continuation-20261217/acceptance-final/parallax-chronicle-final.vsix`, SHA-256 `3d28a4b12ea347a862e1116f096d6cbd5c6a1335fc0893a7f9508c7c7ebb8ff7`. Windows passed 608 tests with 7 pending and clean WSL passed 603 with 12 pending. Installed hosts, Remote WSL, native UI, real hook, isolation, AI and MCP fixtures passed within their documented scope. The candidate remains release-blocked for the full directive.

The worktree remains on main with existing changes preserved. No commit, push or publication was performed. See [release acceptance](RELEASE_ACCEPTANCE.md), [test matrix](TEST_MATRIX.md), [requirements](docs/REQUIREMENT_MATRIX.md) and [remaining validation](docs/RELEASE_VALIDATION.md) for evidence and outstanding product and external gates.

## Earlier execution checkpoint - 2026-12-17

The previous candidate below is superseded by ongoing source changes. Work remains on bounded semantic symbol lineage and closed-store sidecar maintenance in parallel. Remote WSL causal acceptance is running in an isolated fixture. Claude session hooks, bounded catalog reads and catalog measurements are integrated. Preserve the dirty tree and do not commit, push or publish.

The current preflight log is `artifacts/final-acceptance/continuation-20261217/security-final/validation-preflight.log`. Once the workstreams freeze, run build, lint, typecheck and full tests, then clean WSL validation, coverage, final packaging and installed-host acceptance. Update the requirement matrix and release evidence after observing results.

## Previous verified candidate

Workspace <workspace> remains on main with the existing dirty tree preserved. No commit, push or publication was performed.

The unpublished candidate is artifacts/final-acceptance/continuation-20261217/security-final/parallax-chronicle-final.vsix, SHA-256 15bc27b02fbfc7002d8a916d1f8af9c9eee29ab199dc398f23acd73cc8f7b8b0. Windows passed 589 tests with 5 pending. Clean WSL passed 583 with 11 pending. Windows and Linux installed hosts, Remote WSL lifecycle and native accessibility passed. Real Codex, Linux isolation, Ollama consent and MCP SDK fixture checks passed. Build, lint, typecheck, demos, package inspection and scoped review passed.

Full product acceptance remains partial. Broader causal providers and runners, semantic identity, additional agent integrations, complete mutation attribution and in-place sidecar collection remain open. Windows pathname checks and existing-file restore retain concurrent filesystem race limitations. Hosted CI, macOS, manual accessibility and legal review remain open.

See RELEASE_ACCEPTANCE.md, TEST_MATRIX.md, docs/REQUIREMENT_MATRIX.md and docs/RELEASE_VALIDATION.md for evidence and remaining gates. Preserve all user changes when continuing.

## Earlier records

# Final execution state - 2026-12-17

## Current checkpoint · 2026-12-17

The worktree remains on `main` with user changes preserved. The full directive remains partial and release-blocked. No commit, push or publication was performed.

The unpublished candidate is `artifacts/final-acceptance/parallax-chronicle-current.vsix`, SHA-256 `eace0811ac5ba9386c8528a55bf0aac104fc35ae65e55e2d7bf9d07cd1bebf91`. Windows passed 524 tests with 3 pending. Clean WSL Node 22 validation passed 516 with 11 pending. Build, lint and type checks passed on both. The exact candidate passed installed Windows 1.85 and 1.150 and Linux 1.108 host suites.

The current source adds journaled additive closed-history merging into a stopped store, evidence-linked file and checkpoint notes, bounded syntactic declaration move candidates and SQL risk checks. The parser now separates a 15-second startup deadline from the 3-second file deadline. Scoped independent review passed. Evidence and remaining gates are in [release acceptance](RELEASE_ACCEPTANCE.md), [the test matrix](TEST_MATRIX.md) and [the requirement matrix](docs/REQUIREMENT_MATRIX.md).

## Earlier records


The working tree remains on `main` with user changes preserved. No commit, push
or publication was performed. The full directive remains release-blocked.

The final local candidate is `artifacts/final-acceptance/parallax-chronicle-final.vsix`
with SHA-256 `62193557a54090fab1abb106fde66afe27ea8c73bf8add7301711e9bec77e82b`.
Windows passed 489 tests with 3 pending and WSL passed 481 with 11 pending.
Installed Windows and Linux host suites passed. Remote WSL recording and Git
events passed in a real installed-extension window. Native sidebar accessibility
checks reported zero violations with incomplete checks requiring human review.
Official Ollama passed network-isolated provider fixtures and installed Windows
consent decline and confirmation checks against the local service.

The final safety changes bind WSL paths to the active distribution and use the
bounded restore reader for single-file previews and confirmation rechecks.
See `docs/review/independent-review-wsl-and-preview-2026-12.md` for the scoped
review and the remaining ancestor-swap risk.

Outstanding implementation and external gates are tracked in
`docs/REQUIREMENT_MATRIX.md`, `RELEASE_ACCEPTANCE.md` and
`docs/RELEASE_VALIDATION.md`. Preserve the dirty tree when continuing.

## Previous checkpoint - 2026-12-17

The worktree remains on main with existing user changes preserved. No commit, push or publication was performed. The full directive remains partial and release-blocked.

- Windows and WSL clean installation, build, lint, typecheck and full tests passed. Windows 486 passing and 3 pending. WSL 478 passing and 11 pending.
- Windows VS Code 1.85 and 1.150 source hosts passed. Windows 1.150 and Linux 1.108 installed-VSIX hosts passed for SHA-256 8d7729b7134d2f8344de100b6b65a4217c9b4b093bce2612ea5fd08e4adb3d4c. The first Windows installed-host run hit a parser timeout and passed on retry.
- The local VSIX is artifacts/final-acceptance/parallax-chronicle-0.1.0.vsix. Inspection verified 158 entries and 151 matching runtime files. The installed native sidebar and simulated accessibility checks passed with the limitations in TEST_MATRIX.md.
- Scoped independent review findings were fixed or documented. See docs/review/independent-review-final-acceptance-2026-12.md.

Remaining product gaps and external acceptance are tracked in docs/REQUIREMENT_MATRIX.md and docs/RELEASE_VALIDATION.md. Preserve the dirty tree. Earlier checkpoints below are historical.

# Active execution checkpoint

## Current execution · 2026-12-17

The full product remains partial and release-blocked. Final local validation is complete in `<workspace>` on `main`. Preserve the dirty tree. No push or publication is authorized.

- Windows clean offline install, build, lint, type checks and 449 tests passed with 3 pending. Windows source hosts passed on VS Code 1.85 and 1.150.
- Isolated WSL Node 22 clean install, build, lint, type checks and 444 tests passed with 8 pending. Linux VS Code 1.108 source and installed-VSIX host suites passed.
- The Windows installed-VSIX host suite passed. The inspected package is `artifacts/final-acceptance/parallax-chronicle-0.1.0.vsix`, SHA-256 `31adf4d6e114aefc6994b28900cf2c30ae09b678306cb60359be3b13658f7d8c`.
- Real Codex start/stop delivery, delegated Linux isolation and local llama.cpp SmolLM2 1.7B search and explanation fixtures passed. Simulated webview accessibility passed 24 axe audits. The real Windows development and installed-VSIX sidebars passed keyboard checks and four axe states after correcting a missing webview contribution, document metadata and contrast.
- Hosted CI, macOS, Remote WSL, native wide-layout and screen-reader review, official Ollama, interactive consent and Codex interrupt/permission behavior remain unverified. Active-store merging, safe garbage collection and broader mandatory capabilities remain incomplete.
- Independent review approved the corrected scoped changes. See `docs/review/independent-review-final-2026-12.md`, `TEST_MATRIX.md`, `RELEASE_ACCEPTANCE.md` and `docs/REQUIREMENT_MATRIX.md` for evidence and remaining work.

Earlier checkpoints and candidate evidence below are historical.

Updated 2026-12-16, Asia/Calcutta. Continue the original master directive and continuation directive. The complete product remains partial and is not release-ready. Workspace <workspace>, branch main. Preserve the existing dirty tree and untracked user files, including square-image.jpg. No commit, push, publication or system configuration change was made.

## Current integrated work

- Regression investigation links verification to historical states. The opt-in Linux x86-64 causal provider requires Python, bubblewrap, delegated cgroup v2 and syscall restrictions. Full delegated-cgroup validation remains unavailable on this host. A WSL user-service attempt returned EBUSY. The bounded minimizer produces file-level evidence.
- Multi-file selective recovery uses three-way planning, preview, conflict checks and durable journals. Recovery now prepares both content endpoints before changing a workspace file. Experiment copies support naming, archive, cleanup, comparison and selective merges.
- Unified activity, historical search, structural history, Python and TypeScript/JavaScript syntax analysis, local dependency graphs, configuration history, cross-session comparisons, smart checkpoint policies and categorized development memory are integrated.
- Project knowledge summaries use up to ten sessions and 5,000 event positions each. Explicit manual agent tasks capture start/end checkpoints and user-reported outcomes. Risk review links three consecutive exact failures for configured repair profiles. A Codex fixture and offline discovery exist; real hook delivery failed.
- Selected-file reproduction bundles support digest-confirmed export, validation and new-directory materialization. The sidebar can open an editable issue draft with bounded heuristic log redaction. Offline file-history archives preserve bounded closed sessions and checkpoints in a new isolated store. Active-history merging and sidecar import remain open. Windows ACLs are inherited and hostile concurrent pathname changes remain a limitation.
- Optional loopback AI explains aggregate session, recovery, risk, project knowledge and architecture evidence and proposes reviewed search terms. Real Ollama operation remains unverified.
- Structured user-authored decisions preserve rationale, alternatives and consequences with evidence links. Read-only CLI/MCP operations expose bounded historical content, passing states and experiment metadata. Historical content is limited to 64 KiB and checks provenance through renames. Passing states use completion-time ordering.
- Experiment archive and restore are available through a separate preview-confirmed CLI. The catalog lock rechecks ownership and the requested state. The command changes catalog metadata only.
- A repeatable workspace benchmark measured inventory, reconstruction and event append at 100, 1,000 and 5,000 files. Raw samples and provisional investigation budgets are in docs/benchmarks.
- File-history archives have CLI and VS Code preview/confirmation workflows. Import validates staged content and keeps an incomplete marker until verification completes. An interrupted store is refused by readers and writers. The format excludes auxiliary sidecars and requires a complete original prefix.

- The opt-in content quota counts logical content bytes and refuses new blobs at the limit. It excludes metadata and staging overhead and does not garbage-collect blobs. Recorder mutations and lease release are serialized. Failed baseline state is cleared. Abandoned recorder reclaim claims fail closed and require documented manual recovery after all writers close.
- Sidebar navigation includes investigation, recovery, experiment, memory, code intelligence, manual tasks and reproduction. A synthetic narrow-panel preview was visually inspected and layout overlap and keyboard handling corrected. Native visual and accessibility acceptance remain open.

## Verification and review

The latest build, full tests (403 passing, 2 pending), demos, regression workflow and matrix check passed. Windows VS Code source hosts 1.85.0 and 1.150.0 passed on the preceding integrated source state. The final catalog ownership and staging corrections were verified by focused tests and the full suite. An earlier 1.150.0 run timed out on post-close watcher capture and passed on an isolated retry. See TEST_MATRIX.md for durations and scope. Native visual, platform and release gates remain open.

Independent review identified and prompted fixes for risk evidence navigation, quota normalization, failed baseline cleanup, recovery endpoint preparation, queued lease release, and abandoned recorder reclaim claims. The latest recorder-lock correction has focused regression tests. See docs/review for earlier review records. Full integrated security and architectural review remains a release gate.

## Remaining work

1. Complete native VS Code visual, accessibility and live webview acceptance, including light and high-contrast themes.
2. Broaden temporal and memory coverage, evidence types, and migration-content risk analysis.
3. Verify delegated Linux isolation, real Codex delivery and additional supported agent integrations. Claude documentation was rechecked, but no Claude executable is available on PATH and the documented prompt/stop examples lack a shared turn ID. Complete platform and remote acceptance.
4. Broaden CLI management, active-history merging and sidecar import, reproduction evidence and safe retention. Content garbage collection is not implemented.
5. Verify a real local AI model and broaden optional explanations.
6. Finish representative performance, privacy and security checks, hosted cross-platform CI, legal and showcase review. Complete clean install, package/archive inspection and isolated packaged-host acceptance only after mandatory implementation is ready.

## Remaining-time estimate

These are engineering work hours including implementation, tests and review. They are planning estimates and do not guarantee elapsed wall time.

| Area | Estimated hours |
|---|---:|
| Integrated UI and accessibility | 2-7 |
| Temporal analysis and structured memory | 2-6 |
| Isolation, agents and platform verification | 4-12 |
| CLI management and bundle workflows | 2-6 |
| Optional AI breadth and real-model checks | 2-5 |
| Performance, security and release acceptance | 4-14 |
| Total | 16-50 |

The latest build and test took 9.21 and 71.98 seconds. Demos, regression and matrix checks took 7.87 seconds combined. The preceding Windows host checks took 103.00 seconds combined. The benchmark build and run took 43.54 seconds. These measured command durations inform validation overhead. The remaining range reflects estimated implementation and review scope. Access to delegated Linux isolation, provider runtimes, hosted CI and native visual review can extend elapsed time without a reliable upper bound.

## Resume procedure

Read this checkpoint, TASKS.md, docs/REQUIREMENT_MATRIX.md and TEST_MATRIX.md. Inspect git status without resetting or cleaning. Continue the next independent implementation area, run focused tests during changes and full regression at milestones. Update the checkpoint with actual evidence. Avoid release packaging until mandatory functionality and final gates are ready.

## Superseded checkpoint

The following records describe the earlier paused state and its historical estimates.

# Paused execution checkpoint

Updated 2026-12-15, Asia/Calcutta. The user asked to save and pause. Resume only when the user asks. The master directive is in the attached `Pasted text.txt`; repository instructions are in `AGENTS.md`. Workspace: `<workspace>`, branch `main`. Preserve all existing changes, including untracked `square-image.jpg`. No commit, push, publication or deployment was made or authorized. No development command is intentionally left running.

## Current state

The full directive is **partial, not release ready**. The 40-row acceptance map is a checklist, not a measure of effort. The current map contains 8 Implemented, 30 Partial, 1 Research and 1 Planned. These counts do not measure percentage complete: the remaining Research and Planned items include major features, and Partial spans very different amounts of work. Do not infer completion from a passing build.

Recent work:

- CORE-003: Windows VS Code host benchmark measured a 256 MiB synthetic snapshot with 925,000 paths. Direct 4,525 ms, largest heartbeat gap 2,335 ms, peak external memory 1,208,123,392 bytes; worker 11,369 ms, gap 181 ms, peak 1,238,589,440 bytes. One run per mode; full streaming validation and other workloads remain open. See `docs/research/snapshot-reconstruction-resource-review-2026-12.md`.
- Historical search and inspection respect current exclusions; watcher baseline retries transient changes and rechecks policy, with safe handling of prototype-named paths. The internal causal minimizer is bounded and tested with an injected oracle; no isolated experiment provider or user-facing Causal Rewind exists.
- Local CLI and optional stdio MCP inspect selected stores, with bounded reads, explicit policy and no mutation. Portable bundles require selection and digest confirmation, validate content and stage outside the selected history directory without overwrite. Inspection replays at most 5,000 events from the start to prevent excluded rename provenance from leaking. Import stages a copy only. Independent review: `docs/review/independent-review-portable-reproduction-bundles-2026-12.md`.
- Local user notes link to events or verification runs; VS Code commands support creation and removal. The latest CLI/MCP `memory` operation returns only notes with currently available evidence. This latest addition still needs independent review and full validation.
- Opt-in `parallax.suggestVerifiedCheckpoints` prompts after a passing verification with an exact linked endpoint. Acceptance creates a checkpoint at that point. Review `docs/review/independent-review-verified-checkpoints-demo-2026-12.md` approved with follow-ups; the stop guard, warning after a saved checkpoint and feature documentation were corrected. Interactive acceptance remains unverified.
- `scripts/demo.cjs` runs lost code, recovery safety and development memory demonstrations in a newly created temporary directory. The memory demo runs real failing and passing Node verification processes, then reads notes, outcomes and changes via the CLI. All three passed in the latest build. The other three mandatory demonstrations remain open.

## Verification at pause

- Full `npm test` passed with **265 passing, 1 POSIX-only pending** before the latest checkpoint suggestion and CLI/MCP memory changes. The prior focused bundle, baseline and inspection suites passed; the reviewer independently checked 17 tests.
- Source Extension Host runs passed on Windows with VS Code 1.85 and 1.150 before those latest changes. Each host exited 0. The temporary `parallax-resume-host-32820.log` was reused for the second run. VS Code 1.150 emitted Agent Host policy warnings.
- Latest `npm run build` passed after the latest source changes. `node scripts/demo.cjs all` exited 0 and printed all three results. Latest build log: temporary `parallax-slices-build-35332.log`.
- Latest new tests and CLI/MCP memory changes have **not** had a full test run or independent review yet. Re-run source hosts on the final code and package validation. rc73 is the newest local VSIX, but it predates recent changes; do not use it as the current candidate. No rc74 exists at this checkpoint.

## First actions on resume

1. Read this checkpoint, `PROGRESS.md`, `TASKS.md`, `RELEASE_ACCEPTANCE.md` and the master directive. Check `git status` and any new user changes. Do not overwrite them.
2. Arrange an independent read-only review of the latest `memory` inspection operation and checkpoint follow-up; review evidence visibility, cancellation, pagination, stop races and failure wording. Fix findings and recheck.
3. Run `npm test` and `npm run build`; then run source hosts sequentially with `PARALLAX_VSCODE_VERSION=1.85.0` and `1.150.0` via `node out/test/integration/run.js`. Run `node scripts/demo.cjs all` again if related code changes.
4. Create a new local VSIX after validation, inspect archive and runtime hashes, and run the isolated packaged host using `npm run test:package-host` with the environment described in `test/integration/run-installed.ts`. Do not publish. Update the tracking documents and record actual results.
5. Continue the remaining directive work, including the isolation feasibility gate, rather than treating the next candidate as final. If the required isolation cannot be verified on this host, record the blocker and continue independent work.

## Remaining work and time estimate

These are rough **engineering work hours**, not a promise of wall time. They assume continued access to this checkout and a capable execution environment. The wide range includes implementation, tests, review and fixes. Some tasks depend on external systems and can take longer or remain blocked.

| Remaining area | Estimated hours |
|---|---:|
| Current slice review, fixes, full tests, host runs and new package | 1–3 |
| Remaining demos and documentation evidence | 2–5 |
| Safe isolated experiment provider, failure reproduction, causal integration and reporting | 12–30 |
| Broader selective recovery, smart checkpoints, summaries and history workflows | 5–12 |
| Remaining agent/risk integrations and real Codex runtime validation | 3–8 |
| UI polish, keyboard and visual accessibility checks | 3–8 |
| Cross-platform CI, packaging and compatibility evidence | 4–12 |
| Security, performance, storage and final acceptance work | 4–10 |
| Optional AI provider architecture and consent controls | 2–6 |
| **Total** | **36–94** |

Planning range: **about 35–95 hours**, or roughly **1–3 full working weeks** at 40 hours/week. This is an extrapolation, not a measured completion percentage. Actual elapsed time may be longer for provider access, legal review, hosted CI, manual visual checks or a missing safe isolation mechanism. The causal and experiment work has the greatest uncertainty; there is no reliable upper bound for an unavailable external prerequisite.

### Basis for the estimate

- The bundle implementation file was created at 13:20 and its independent review record at 13:28 (about 9 minutes elapsed, including fixes and overlapping validation). This was one bounded slice, not a proxy for a full isolation provider.
- The demo and checkpoint work began around 13:30; the latest build and three demos finished around 13:39 (about 9 minutes elapsed). Memory inspection work overlapped this interval.
- A full suite reported about 1 minute of test runtime; the two source host runs together took about 110 seconds in the latest log. The latest build log covered about 8 seconds, excluding the demo process. Repeated reviews, troubleshooting and packaging add time.
- These are approximate file/log timestamps in Asia/Calcutta and observed command results. They do not measure uninterrupted agent effort. The estimate includes larger unfinished work and external validation, which cannot be predicted from small slices alone.
# Active continuation — 2026-12-17

Work is continuing in the existing dirty checkout on `main`. Preserve all changes and do not push or publish. The project remains short of final release acceptance.

This continuation added read-only content auditing, first-use onboarding, keyboard and paging accessibility, bounded TypeScript reference resolution, symbol-aware selective recovery labels, explicit reproduction evidence, confirmed CLI memory management, real MCP SDK interoperability coverage, and exclusive history maintenance coordination. Focused tests passed. Independent reviews identified and prompted fixes for shorthand references, CommonJS coverage, bundle instruction screening, private-key redaction and lock acquisition failure cleanup.

Real delegated Linux isolation passed through a WSL systemd transient service. Real Codex 0.169.0 discovered hooks but failed to deliver observations. Local inference validation and sidecar archive staging are in progress. A VS Code native visual attempt was blocked by the computer-use window ownership check. Hosted CI remains unexecuted. Garbage collection and active-store merging remain unavailable pending safe coordination.

Before final acceptance, finish the in-flight work, review the integrated changes, run clean install, build, full tests, demos, matrix check, Windows source hosts, package inspection and isolated packaged host. Record exact results in `TEST_MATRIX.md` and `RELEASE_ACCEPTANCE.md`. No release is authorized.

# Active execution checkpoint · 2026-12-17

The worktree on `main` contains the preserved implementation and user changes. No push or publication has been performed. Catalog pagination and scoped recovery work are integrated. Causal hunk planning, result persistence and manual recovery preview are integrated in the extension. Historical TypeScript alias resolution is being hardened for changed or unavailable configuration. A Windows lock creation retry handles transient deletion sharing errors.

Current validation is running in command session 46440. Logs are under `artifacts/final-acceptance/*-current.log`. These checks precede the latest in-progress edits and must be rerun after the agents finish. Next run build, lint, typecheck and full tests, then sync to the isolated WSL workspace and run Linux checks. Package once, inspect the archive, and run isolated installed-host and native accessibility acceptance. Update the requirement matrix and release records with actual results. The existing VSIX is superseded.

# Active continuation · 2026-12-17

The current worktree contains the integrated verification evidence, task-linked memory, bounded semantic rename recovery, storage maintenance and filesystem identity changes. Preserve all existing changes. Independent safety reviews identified live semantic inventory and filesystem identity issues, and focused fixes are in progress. The previous `parallax-chronicle-current.vsix` is obsolete for these changes.

Windows clean installation, build, lint, typecheck, 571 tests and automated accessibility passed. Clean WSL Node 22 validation passed 563 tests. The first packaged VSIX `continuation-20261217/parallax-chronicle-release.vsix` failed the strict installed-host dense parser timeout twice. A parser performance correction is in progress. Rebuild and revalidate after that correction, then package and test the replacement. The original VSIX and logs remain as evidence of the failure.

After fixes, run clean installation, build, lint, typecheck, full tests, demos, isolated WSL validation, then package and inspect one final VSIX and exercise installed hosts. Record actual results and update the acceptance documents. Do not commit, push or publish.

## Streaming snapshot projection — 2026-12-18

Canonical single-file snapshot projection and rename replay are implemented. Build, lint, typecheck, focused tests, and maximum-size Windows benchmark passed. Independent review approved after corrections. Full-workspace and legacy fallback parsing still materialize manifests. See docs/research/snapshot-reconstruction-resource-review-2026-12.md.

## Unified provider boundaries — 2026-12-18

Unified timeline integration, refresh cache, focused unit and webview tests, build, lint and typecheck passed. Independent review approved after partial-failure and paging fixes. Windows source-host validation is recorded with the current milestone.
