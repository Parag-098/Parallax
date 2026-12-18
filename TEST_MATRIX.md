# Current verification · 2026-12-18

- [Hosted CI](https://github.com/Parag-098/Parallax/actions/runs/50242910619) validates `c54ad4c` on Windows and Linux, including development and installed VSIX hosts and dependency audit. The completed jobs reported 820 passing and 21 pending on Windows, and 818 passing and 23 pending on Linux. Both installed hosts passed.
- Windows core coverage on runtime revision `8e044e1` passed 818 tests with 23 pending. Lines 93.35%, functions 94.14%, branches 81.60%.
- A clean WSL Node 22 archive of `c54ad4c` passed 818 tests with 23 pending. Lines 94.21%, functions 95.19%, branches 81.24%.
- The exact local VSIX passed Windows installed-host acceptance. The opt-in WSL probe passed five tests, and the delegated non-monotonic demonstration completed 18 experiments.
- Diagnostic deletion, schema-less preview, endpoint attribution and real Node JUnit reporter cases have focused regression coverage. Node 22 may omit file identifiers.

# Previous verification

# Final verification · 2026-12-18

- Code revision `bbe8f8540afc548f0ae1d535d4177905e0eba787` passed [hosted Windows, Linux and dependency audit](https://github.com/Parag-098/Parallax/actions/runs/50238111748). Windows reported 813 passing and 21 pending. Linux reported 811 passing and 23 pending. Development and installed-VSIX hosts passed on both platforms.
- Local Windows passed 811 tests with 23 pending after build, lint, type checking and compilation. Core c8 coverage was 93.32% lines, 94.12% functions and 81.55% branches.
- A clean WSL Node 22 archive of runtime revision `6c0d880` passed 811 tests with 23 pending. Core coverage was 94.18% lines, 95.17% functions and 81.22% branches. The following code change was limited to an integration fixture.
- The exact local VSIX passed Windows VS Code 1.150 installed-host acceptance. The opt-in Windows-to-WSL probe passed five tests. The delegated non-monotonic demonstration completed 18 experiments and preserved unrelated changes.
- See [pending tests](docs/PENDING_TESTS.md) and [final status](FINAL_STATUS.md) for limits and remaining gates.

# Earlier integrated verification · 2026-12-18

- Source `f9ead9170f10903b2640370bb1a42bcd7f750e5f` passed [hosted Windows, Linux and dependency audit](https://github.com/Parag-098/Parallax/actions/runs/50232635514). Windows reported 803 passing and 21 pending. Linux reported 801 passing and 23 pending. Both development and installed-VSIX hosts passed.
- Local Windows passed 801 tests with 23 pending after a clean installation, build, lint and typecheck. Core c8 coverage was 93.24% lines, 94.06% functions and 81.52% branches. Two additional symlink checks were pending on this machine.
- A clean WSL Node 22 archive passed build, lint, typecheck and 801 tests with 23 pending. Core coverage was 94.13% lines, 95.12% functions and 81.21% branches.
- The exact local VSIX passed Windows VS Code 1.150 installed-host acceptance. The opt-in Windows-to-WSL probe passed five tests. The delegated non-monotonic demonstration completed 18 experiments and preserved unrelated changes.
- See [pending tests](docs/PENDING_TESTS.md) for platform and optional-provider reasons and [final status](FINAL_STATUS.md) for remaining gates.

# Earlier integrated acceptance checks

## Current evidence

- Source `c6e1e22` passed [hosted Windows, Linux and audit](https://github.com/Parag-098/Parallax/actions/runs/50224129833). Windows reported 773 passing and 20 pending. Linux reported 772 passing and 21 pending. Both hosted installed-VSIX checks passed.
- A clean WSL Node 22 installation of `c6e1e22` passed build, lint, type checking and 772 tests with 21 pending. Core c8 coverage reached 94.95% lines, 95.46% functions and 81.05% branches.
- [Hosted CI for `0b46968`](https://github.com/Parag-098/Parallax/actions/runs/50225517918) passed Windows with 776 passing and 20 pending, Linux with 775 passing and 21 pending, and dependency audit. Both packaged-host jobs passed.
- The local Windows installed-VSIX run passed on VS Code 1.150 against `c6e1e22`. The subsequent test-harness cleanup change adds three focused tests for identity checks, bounded retries and combined failures. The updated harness passed installed VSIX runs on Windows VS Code 1.85 and 1.150.
- Real provider checks and platform-specific pending reasons are recorded in [pending tests](docs/PENDING_TESTS.md). Manual assistive-technology and legal review remain open.

## Earlier checks

| Check | Result |
| --- | --- |
| Windows | Clean install, build, lint and type checking passed. Full instrumented Mocha suite passed 649 with 8 pending. |
| WSL2 | Clean Node 22 install, build, lint and type checking passed. Full suite passed 644 with 13 pending. |
| Installed host | Windows VS Code 1.150 installed the preceding pytest candidate and passed activation and feature checks. Earlier Linux 1.108 and Windows 1.85 checks are historical. |
| Native UI | Five installed VS Code states reported zero axe violations. Manual screen-reader, contrast and accessible-name review remain open. |
| Integrations | Real Claude, Codex, Copilot CLI, MCP and offline Ollama fixtures passed within their documented scopes. |
| Security | Audit reported zero vulnerabilities. The VSIX scan had no matches. Three synthetic test markers were detected in source. |
| Package | Current causal archive candidate contains 197 entries, 190 matching runtime files and no forbidden entries. SHA-256 is recorded in FINAL_STATUS.md. |
| Coverage | Core-only c8 measured 95.98% lines and statements, 95.09% functions and 80.52% branches. |
| Hosted CI | [Windows, Linux and dependency audit passed](https://github.com/Parag-098/Parallax/actions/runs/50148553200) for `62d0b7108901d80a64569bb41896c24bacf8c64f`. Windows 651 passing, 6 pending. Linux 644 passing, 13 pending. Both installed VSIX hosts passed and artifacts were uploaded. |

The preceding [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50170293105) passed Windows and Linux builds, full tests, source and installed hosts, package checks and audit. Windows had 667 passing and 6 pending, and Linux had 660 passing and 13 pending. The current causal archive changes passed targeted tests, build, lint, type checking and package inspection.

The full Windows suite uses c8 with the compiled Mocha tests and a 30-second timeout. The normal test command uses 10 seconds. Platform skips and optional provider checks are explained in [pending tests](docs/PENDING_TESTS.md). macOS is outside this release scope.

## Historical checks

# Final acceptance checks - 2026-12-17

| Check | Observed result |
|---|---|
| Windows | Clean offline npm ci, build, lint, typecheck and full suite passed with 608 passing and 7 pending. |
| WSL | Clean Node 22 install, build, lint, typecheck and full suite passed with 603 passing and 12 pending. The snapshot predates only a test-harness fixture adjustment. |
| Hosts | Windows source host, installed Windows 1.85/1.150 and Linux 1.108 passed. Remote WSL passed recording, restore, reload, root switching and delegated causal execution. |
| Native UI | Installed Windows semantic rename navigation and five axe states passed. Six simulated theme/layout cases passed. Manual screen-reader, contrast and label assessment remains open. |
| Integrations | Real offline Codex stop/interrupt/declined permission, Claude session hooks, official MCP SDK with 18 tools, offline Ollama and installed consent checks passed. |
| Integrity | npm audit reported zero vulnerabilities. VSIX inspection matched 172 runtime files across 179 entries. Credential scan found three synthetic test markers and no VSIX matches. |
| Coverage | Core-only c8 measured 95.98% lines/statements, 94.82% functions and 80.70% branches. |
| Workflows | Demo and regression passed. Black Box demo hook and diagnostic observations are simulated. |
| Performance | Search, parser, workspace, timeline, catalog migration and content-publication benchmarks passed. See [benchmark records](docs/benchmarks/). |
| Open | Hosted CI, macOS, manual assistive-technology and legal review, plus product gaps in the requirement matrix. |

Logs and inspection are in `artifacts/final-acceptance/continuation-20261217/acceptance-final` and `security-final`. The candidate SHA-256 is `3d28a4b12ea347a862e1116f096d6cbd5c6a1335fc0893a7f9508c7c7ebb8ff7`. Full release acceptance remains open.

# Previous acceptance checks - 2026-12-17

| Check | Observed result |
|---|---|
| Windows | Clean offline npm ci, production build, lint, typecheck and full tests passed. 589 passing, 5 pending. See security-final/windows-*-final.log. |
| WSL | Clean Node 22 snapshot /var/tmp/parallax-continuation-TJFYWWOK passed install, build, lint, typecheck and tests. 583 passing, 11 pending. See security-final/wsl-accepted.log and snapshot logs. |
| Hosts | Windows VS Code 1.150 source host and Windows 1.85/1.150 and Linux 1.108 installed-VSIX suites passed. See security-final/*-installed.log and windows-source-final.log. |
| Package | 174 entries, 167 matching runtime files, no forbidden entries. SHA-256 15bc27b02fbfc7002d8a916d1f8af9c9eee29ab199dc398f23acd73cc8f7b8b0. See security-final/vsix-inspection.json and credential-scan.json. |
| Remote WSL | File and Git capture, restore cancellation and confirmed restore, reload and root switching passed. See security-final/remote-wsl.log. |
| Accessibility | Six simulated theme/width cases and five native states reported zero axe violations. Contrast and labels require human review. See security-final/accessibility.log and native/results.json. |
| Real integrations | Codex stop, interrupt and declined permission, delegated Linux isolation, offline Ollama, installed consent and official MCP SDK checks passed. See security-final logs. |
| Workflows | Demo and regression workflows passed. The Black Box demo uses simulated hook and diagnostic observations. |
| Performance | Search, snapshot, workspace and timeline benchmarks have local evidence. Snapshot-host measurements and other earlier benchmark logs are in the parent continuation directory. |
| Security and review | npm audit reported zero vulnerabilities. The bounded credential scan found three synthetic test markers and no VSIX matches. The final independent review approved corrections with follow-ups. |
| Open | Hosted CI, macOS, manual screen-reader review, legal review and remaining product criteria. |

Log paths are relative to artifacts/final-acceptance/continuation-20261217 unless stated otherwise. Full release acceptance remains open.

## Earlier records

| Check | Observed result |
|---|---|
| Windows | Clean offline install, build, lint, typecheck and 489 passing tests with 3 pending. See `artifacts/final-acceptance/tests-final-windows.log` and the `*-final.log` build logs. |
| WSL Linux | Clean offline install, build, lint, typecheck and 481 passing tests with 11 pending. Logs are in `/var/tmp/parallax-final-hIELSDKZ`. |
| Installed VSIX | Windows 1.150 and Linux 1.108 passed installed-path activation and copied-harness suites. See `windows-final-installed.log` and `linux-final-installed.log` in `artifacts/final-acceptance`. |
| Minimum VS Code | Windows 1.85 source integration, restart and marked-preview probes passed. See `windows-185-final-source.log`. |
| Remote WSL | VS Code 1.108 with Remote WSL 1.104.7 on Ubuntu showed recorded file saves and Git transitions from the installed VSIX. See `remote-wsl-tracked.log`. |
| Native accessibility | Five installed-sidebar states reported zero axe violations, including a 600-pixel high-contrast sidebar. Color contrast and label checks remain incomplete. See `native-final-results.json` and `native-final.log`. |
| Package | `vsix-inspection-final.json` matched 152 runtime files across 159 entries. SHA-256 `62193557a54090fab1abb106fde66afe27ea8c73bf8add7301711e9bec77e82b`. |
| Ollama | Official 0.40.22 and a local 1.7B model passed network-isolated provider fixtures. Installed Windows VS Code passed consent decline and confirmation checks. See `ollama-offline-final.log` and `ollama-consent-retry2.log` in `artifacts/final-acceptance`. |
| Security | Bounded credential scan found three synthetic test markers and no VSIX matches. New restore-preview tests reject static symlink escapes. A hostile ancestor-swap race remains. |

Hosted CI, macOS, manual screen-reader review and broader remote workflows remain open. Earlier candidate results follow.

# Previous acceptance checks - 2026-12-17

| Check | Result |
|---|---|
| Windows clean install | npm ci --offline --no-audit --no-fund passed in an isolated directory. |
| Windows build and tests | Build, lint, typecheck and npm test passed. 486 passing, 3 pending. Logs are in artifacts/final-acceptance/*-acceptance.log. |
| Linux WSL | Clean offline install, build, lint, typecheck and npm test passed. 478 passing, 11 pending. Logs are in /var/tmp/parallax-final-hIELSDKZ. |
| Source hosts | Windows VS Code 1.85 and 1.150 passed integration, restart and marked-preview probes. |
| Installed hosts | Windows 1.150 and Linux 1.108 passed installed-path activation and the copied-harness suite for SHA-256 8d7729b7134d2f8344de100b6b65a4217c9b4b093bce2612ea5fd08e4adb3d4c. The first Windows attempt timed out in the parser benchmark; the retry passed. |
| Native accessibility | Installed Windows VS Code sidebar passed recording, keyboard, restore cancellation and five axe states, including a 600-pixel sidebar. Zero violations were reported. Incomplete axe checks require human assessment. |
| Simulated accessibility | Six theme and viewport cases passed interaction checks with zero axe violations. |
| Package inspection | scripts/inspect-vsix.py verified 158 entries and 151 matching runtime files. |
| Demos and audit | Both demo workflows and offline npm audit passed. |

Workspace benchmark: Windows 100, 1,000 and 5,000-file runs passed. Raw samples are in docs/benchmarks/workspaces-windows-final-2026-12-17.json.

The bounded credential scan found three synthetic test markers and no VSIX matches. Real Codex stop, interrupt and declined-permission scenarios passed. Local llama.cpp and delegated Linux isolation evidence is in docs/environment-validation.md.

Earlier entries below are historical. Hosted CI, macOS, Remote WSL, official Ollama, interactive consent and manual assistive-technology acceptance remain open.

## Current validation gate · 2026-12-17

| Check | Observed result |
|---|---|
| Clean install | `npm ci --offline --no-audit --no-fund` passed on Windows. WSL clean install passed with Node 22. |
| Build and static checks | Production build, lint and type checking passed on Windows and WSL. |
| Full tests | Windows 449 passing, 3 pending. WSL 444 passing, 8 pending. Pending cases cover platform-specific behavior. |
| Source hosts | Windows VS Code 1.85 and 1.150 passed, including restart and marked-preview probes. The 1.150 run used a temporary path containing spaces and an ampersand. Local Linux VS Code 1.108 also passed. |
| Installed VSIX | `npm run test:vsix -- artifacts/final-acceptance/parallax-chronicle-0.1.0.vsix` passed on Windows 1.150. Actual installed-path activation, recording and shutdown passed, followed by the broader copied-harness suite. The same SHA-256 passed the Linux 1.108 installed-host suite. |
| Package inspection | 153 entries, 146 matching runtime files, including dependencies and no forbidden development entries. SHA-256 `31adf4d6e114aefc6994b28900cf2c30ae09b678306cb60359be3b13658f7d8c`. |
| Accessibility | Six simulated theme and viewport cases passed 24 axe audits with zero violations. Native visual and assistive-technology review remains open. |
| Demonstrations and audit | Both demo scripts, requirement-matrix check and offline npm audit passed. Real MCP SDK interoperability also passed. |
| Independent review | The final scoped review approved the corrected changes with no unresolved high or critical findings. See [review](docs/review/independent-review-final-2026-12.md). |

Real Codex start/stop, delegated Linux isolation and local llama.cpp SmolLM2 1.7B search and grounded explanation fixtures passed. Hosted CI and macOS, Remote WSL, official Ollama compatibility, manual screen-reader and native wide-layout review and broader mandatory product features remain open. Local provider evidence is in [environment validation](docs/environment-validation.md).

Earlier candidate evidence follows.

## Earlier validation gate · 2026-12-17

The following earlier gate describes a prior source state. Earlier results below describe their recorded source states. New focused coverage includes sidecar archives, isolated history merge, managed memory, bundle evidence, hook revocation and reconstruction gaps. Final build, tests, package inspection and installed-host results will be recorded when observed. Hosted CI and native visual acceptance remain open.

# Test Matrix

This matrix separates baseline evidence from planned acceptance work. “Pass” refers only to the command and date shown; it does not imply all feature criteria pass.

## Validation evidence (updated 2026-12-15)

| Area | Command / fixture | Result | Coverage limits |

|---|---|---|---|
| CORE-003 interactive worker | Build, npm test, source hosts 1.85/1.150, rc71 package-host | Passed: 222 passing, 1 POSIX-only pending; independent review approved after fixes | Six worker tests cover parity, errors, read-only storage, cancellation, disposal and superseded requests; webview tests cover stale responses. First source-host run failed in a copy scenario; isolated reruns passed. No peak memory or large-host delay measurement. |
| Temporal parser research benchmark | `npm run benchmark:temporal-parser` | Passed: 53-file / 959,016-byte source corpus median 143.06 ms; dense 512 KiB / 1 MiB / 2 MiB parse+walk medians 49.20 / 83.32 / 239.06 ms; first-run retained AST heap deltas 16,441,816 / 32,218,512 / 63,657,496 bytes; Windows x64 / Node v24.16.0 | Parse-only TypeScript 5.9.3 AST construction and declaration walk; no historical-store reads or semantic type checking. Separate runtime-worker validation is recorded below. |
| TEMP-002 minimum-host worker benchmark | `$env:PARALLAX_VSCODE_VERSION='1.85.0'; npm run test:integration` | Passed on Windows x64 / VS Code 1.85.0 / Node 18.15.0. A 512 KiB input with 11,153 declarations ran in 690.17 / 272.19 / 267.12 ms (median 272.19 ms). | Actual Extension Host worker/runtime parsing plus historical command flow. Synthetic fixture only; does not measure macOS/Linux or representative production histories. |
| Extension + webview build | `npm run build` | Pass after dependency fixes: TypeScript compile and production webpack bundle | Extension Development Host is separate evidence below. |
| Unit/core and webview interactions | `npm test` | 216 passed, 1 POSIX-only detached-child limitation test pending on Windows (217 total) | Includes TEMP-002 parser scope/incomplete coverage, legacy sequence-zero search and page-floor handling, unsupported extension reporting, cancellation of an active worker and recreation, UTF-8/content failures, secret/exclusion behavior and bounds, plus CORE-003 in-place snapshot map replay and prototype-named paths, prior causal, snapshot, restore, event, search, sidecar, and webview coverage. |
| Source Extension Host | `npm run test:integration` | Passed on Windows / VS Code 1.150.0; integration runner exit code 0 | Includes TEMP-002 exact historical-symbol navigation and exclusion checks, exact migration-path and secret-scan event evidence, value omission, machine-scoped setting checks, the Codex pilot's default-off setting, trusted single-root setup descriptor, synthetic fixture helper invocation, root-change gating, disablement, and shutdown cleanup, plus activation, recording, privacy, restore, search, verification, restart, and workspace lifecycle checks. The test does not install Codex or verify real provider event delivery, permission flow, actual second-window startup, or webview rendering after restart. Existing Agent Host policy-context/account diagnostics and one deleted-file editor warning appeared. |
| History Search benchmark | `npm run benchmark:history-search` | Passed: median/p95 136.80/140.29 ms; retained heap p95 1,502,504 bytes (1.43 MiB), Windows x64 / Node v24.16.0 | One warm-up plus five warm-cache searches over a local one-session JSONL/sparse-index fixture; all 25,000 events match and 5,000 results are retained. Fixture enforces p95 under 500 ms and 8 MiB. Large catalogs and cold storage are not measured. |
| Historical Content Search benchmark | `npm run benchmark:historical-content-search` | Passed: median/p95 230.69/240.54 ms; retained heap p95 139,200 bytes, Windows x64 / Node v24.16.0 | One warm-up plus five warm-cache searches over a local one-session JSONL fixture with 25,000 mixed create/modify/save events sharing one SHA-verified blob; scan/result limits are exercised. Fixture enforces p95 under 500 ms and 8 MiB. Large catalogs and cold storage are not measured. |
| Snapshot read-bound benchmark | `npm run benchmark:snapshot-read-bound` | Passed: exact 256 MiB valid schema-v1 snapshot accepted in 180.11 ms; sampled RSS delta 537,079,808 bytes, external delta 536,901,362 bytes, ArrayBuffer delta 268,435,873 bytes; Windows x64 / Node v24.16.0 | Valid empty manifest with trailing JSON whitespace exercises the inclusive bounded read/decode/parse path. The 5 ms sampler may miss synchronous peaks; see the manifest-bound row for a separate key-heavy fixture. Cold storage remains unmeasured. Fixture was created under OS temp and removed. |
| Snapshot manifest-bound benchmark | `npm run benchmark:snapshot-manifest-bound` | Passed: exact 256 MiB valid schema-v1 snapshot with 925,000 path keys (220 characters each) accepted in 2,806.87 ms; sampled RSS delta 1,075,331,072 bytes, heap-used delta 441,031,152 bytes, external delta 532,423,253 bytes; Windows x64 / Node v24.16.0 | Exercises locale key ordering, path/hash validation, and incremental fingerprinting with a generated near-full manifest. Five-millisecond sampling may miss synchronous peaks; other manifest shapes and cold storage remain unmeasured. Fixture was created under OS temp and removed. |
| Current packaged VSIX host | `npm run test:package-host` | Passed against the extracted rc70 package in an isolated profile on Windows / VS Code 1.150.0; outer command exit 0 | Includes activation, recording, privacy, restore, read-only history, multi-root lifecycle, RISK-001 migration/secret evidence, machine-scoped setting checks, packaged TypeScript worker navigation, and reconstruction workflows. Manual visual UI review remains open. |
| Current VSIX creation | `npm run package -- --out artifacts/local-release-candidate-20261215/parallax-chronicle-0.1.0-rc70.vsix` | Passed: 73 archive entries, 2,691,687 bytes; SHA-256 `A359DE85948278862D955B5AF62D01964C339CB82B8A8C0BF2E4E11C9547B182` | No forbidden test/docs/artifact/map entries; exact TypeScript 5.9.3 runtime/license/notice files plus compiled worker are present. Packaged `out/core/reconstruct.js` hash matches the built source. rc70 remains local and unpublished. |
| TEMP-002 independent review | Focused parser/search suite plus rc69 inspection | Approved with non-blocking follow-ups; 14 focused tests passed, package hash and 73-entry contents verified, parser source has no literal NUL | Reviewer did not independently rerun the full suite or Extension Host runs; legal, representative-history, platform, and visual/accessibility review remain open. See the review record. |
| CORE-003 single-file reconstruction review | `npm run compile-tests`; `npx mocha out/test/core.test.js --timeout 10000 --exit` | Approved with non-blocking follow-ups; focused core suite passed (88 tests) | Reviewer verified mutation is limited to a freshly parsed snapshot object and ordinary rename/path semantics are preserved. Streaming/full-manifest resource work remains open. See the review record. |
| Lint, formatting, line coverage | No scripts found | Unavailable | Add only after selecting maintained, Node-compatible tooling. |
| Security/dependency audit | `npm audit`; `npm sbom --package-lock-only --sbom-format=cyclonedx --sbom-type=application` | 0 vulnerabilities; rc60 local CycloneDX SBOM lists 220 components, all with declared license metadata | `artifacts/local-release-candidate-20261215/parallax-chronicle-0.1.0-rc60.sbom.cdx.json`. License metadata inventory is not a legal compatibility opinion. Re-run audit in CI for future advisories. |
| Visual, accessibility, perf | Not run this session | Unverified | Need screenshots/theme checks and repeatable benchmark fixtures. |

## Required feature coverage

| Capability / risks | Unit | Integration / Extension Host | UI / manual | Status |
|---|---|---|---|---|
| Event model, ordering, dedupe, exclusions | Identity/order/coalescing/secret exclusion | Create/modify/delete/rename, confirmed unchanged-byte dedupe, non-zero debounce coalescing, stale-delete suppression after recreation, late duplicate suppression, reset across workspace/session boundaries, pre/post reconstruction, stop drain, shutdown drain, post-stop rejection, multi-root | Recording coverage/status | Partial; source Extension Host lifecycle is verified on Windows, while macOS/Linux, remote workspaces, and wider event-provider behavior remain unverified. |
| Content and reconstruction | UTF-8 hash, blob integrity, diff, missing/corrupt blobs | Old schema, snapshots, truncation, range/index rebuild | Read-only historical document | Partial; baseline covers major paths. |
| Secret privacy boundaries | Common credential patterns, placeholders, later assignments, `$` values, npm registry tokens, baseline omission, default `.npmrc` exclusion, and bounded risk-time scan with value omission | Baseline, watcher, save, User opt-out, rejected workspace override, restore blocks, risk-time scan honors exclusions and displays only path/event evidence | Generic errors; the risk UI never previews matched content | Partial; detection remains heuristic and cross-platform validation remains open. |
| Checkpoints and snapshots | Fingerprint byte compatibility, retention, corruption, 1,200-checkpoint fixture, cutoff snapshot after event-prefix pruning, invalid/oversized first-event anchor, 10,000-checkpoint/1,001-snapshot benchmark, exact 256 MiB padded and 925,000-entry manifest benchmarks; seeded randomized create/modify/save/rename/delete histories compare event-only, snapshot-assisted, and indexed reconstruction at every event | Restart and page/session switching | Replay/checkpoint selection | Partial; other key distributions, cold storage, and behavior beyond measured fixtures remain unmeasured. |
| Metadata History Search | Query grammar, filters, UTC dates, sequence zero, exact targets, deterministic ordering, 25,000-slot/5,000-result caps, in-memory 200-result paging, cancellation, exclusions, sparse-index repair, 1,000-row catalog heads, source freshness and incomplete coverage; 1,200-checkpoint anchor-preserving retention fixture | Command contribution/registration | Webview focus behavior covered; interactive metadata QuickPick paging not exercised | Partial; beyond-head search paging, flat-directory migration discovery cost, maintenance scan latency at larger scales, and interactive QuickPick verification remain. |
| Historical Content Search | Deleted/multiple versions, Unicode/BOM, repeated hashes, current exclusions, prefix collisions, corrupt/missing/invalid-UTF-8/oversized blobs, full-head session filtering before 100-session processing cap, event/blob/byte/result caps, cancellation, exact reconstruction, catalog freshness/incomplete state | Source Extension Host verifies exact `parallax-history` navigation, picker-time exclusion changes, and pre-search exclusion; packaged host verifies the historical provider | Manual keyboard/theme and real-user picking remain unverified | Partial; baseline-only snapshots, pruned events, and catalog beyond-head paging remain open. |
| Historical Symbol Search | Exact named declarations and same-scope occurrences, named class expressions, unsupported object/anonymous scopes, parser diagnostics, invalid UTF-8/missing/corrupt/credential blobs, exclusion-before-read, repeated hashes, legacy sequence zero, unsupported and extensionless source paths, worker cancellation/termination/recreation, event/blob/byte/file/result/time bounds | Source Extension Host exercises exact search/navigation and pre-search/picker-time exclusion checks; minimum-host 1.85 run exercises the parser worker and command | Installed-VSIX worker probe pending; manual keyboard/theme and syntax coverage review remain open | Partial; recent one-session event-linked TS/JS only, no semantic identity, persistent index, baseline-only snapshots, pruned events, or cross-platform runtime evidence. |
| Restore | Traversal, symlink, conflict, rollback injection, bounded journal validation, endpoint classification, temp conflict/cleanup, workspace identity context | Single-file and workspace preview/confirm; source host checks every planned path heading and unchanged bytes/events/journal before cancellation; root-switch probes, partial apply, explicit second-process restart recovery and journal cleanup; rc37 package host confirms recovery UI | Manual keyboard/screen-reader preview review and restore progress cancellation not exercised | Partial; TOCTOU residual and broader accessibility evidence remain. |
| Verification | Canonical fingerprints, pass/fail/stale/inconclusive, profile bounds, output omission, timeout/cancel, Windows Job Object descendant containment, pre-start cancellation handshake, forced controller shutdown, sidecar corruption/retention, cross-window lock, legacy link reading and root-count validation; bounded deterministic path diff; managed-root-only regular non-symlink preview marker reads capped at 1 KiB | Source and rc60 packaged hosts exercise endpoint persistence/materialization, matching and stale LKW comparisons, changed path lists, bounded temp copy/marker/cleanup, canceled recovery preview/no writes, current exclusions, missing-link fallback, exclusion/workspace-context races, preview file/task suppression, privacy and no-write assertions | Command registration and machine scope; profile picker, modal decline, confirmed same-endpoint result and omission of executable/args/output exercised in both host suites; actual second-window startup/trust remains manual | Partial; eligible-text manifest only, no arbitrary VS Code test IDs, multi-root profile-selection, direct corrupt-link locator scenario, and a dedicated multi-root marked-root add/remove host test. |
| Development Black Box tasks | Type allowlist, unknown/failed/cancelled outcomes, incomplete starts, schema validation, corrupt sidecar isolation, invalid timestamp rejection, concurrent append, bounds/whole-run retention; Codex fixture redaction, turn ordering, stale/disabled/wrong-root/oversized failure, concurrent writes and retention | VS Code process task start/end, Codex synthetic hook helper, workspace trust/root/disable/shutdown checks, and command/output redaction; no real Codex runtime | JSDOM webview checks exact task-session filtering, Codex workspace-wide rows without hash exposure, category/outcome filters, event navigation, incomplete-task and non-causality wording, and unavailable-sidecar behavior. Consent modal visual review, task history command UI, mid-run setting changes, and actual webview rendering after restart are not exercised. | Partial; arbitrary terminal/test/agent prompt/tool capture, real provider compatibility, state fingerprint, and causal file attribution remain unsupported. |
| Development Black Box diagnostics | Severity count schema and bounds, 200 URI candidates per 500 ms window / 50 sampled URI / 200 per URI / 5,000 total caps, truncation, 100-row exact-session page, corruption isolation, cross-window locking, retention, and exclusion/redaction | Source Extension Host diagnostic-collection probe verifies opt-in default, local trusted capture, count coalescing, severity totals, exclusion suppression, all collection caps, exact session linking, and omission of diagnostic fields | JSDOM checks exact-session filtering, severity filtering, zero-count wording, schema rejection, and unavailable-sidecar isolation from file events | Partial; only changed eligible local URI counts are observed; zero counts do not establish workspace-wide resolution. Actual restart rendering and visual accessibility review remain open. |
| Session risk review | Thresholds, seven rules, machine-scoped overrides, deterministic ordering, exact paths, evidence caps, secret-value omission, exclusions, content/hash/byte/blob caps, malformed paths/IDs, and the 2,000-event/two-page bound | Source Extension Host verifies exact test, migration, and secret event evidence plus machine scopes; package-host check uses the installed VSIX | QuickPick details are stub-verified; manual visual/accessibility review remains open | Partial; secret matching is heuristic and bounded. Migration-content/destructiveness, task-scope/test-execution, arbitrary rewrites, and agent-attribution rules remain. |
| History Search | Query grammar, filters, UTC dates, sequence-zero compatibility, exact result targets, deterministic ordering, 25,000-slot/5,000-result caps, 200-result UI pages, between-read cancellation, exclusion enforcement, content non-search, sparse-index rebuild, bounded catalog page reads and incomplete state | Command contribution/registration in Extension Host | Production-bundle tests verify exact focus and missing-target preservation; unit tests cover catalog backfill, overflow, corruption recovery, older metadata additions, stale-lock recovery, no-rescan page slices and cancellation; interactive QuickPick paging not exercised | Partial; paging beyond the retained/scanned/catalog-head caps, flat-directory migration discovery, and checkpoint retention bounds remain. |
| Causal Rewind | Persisted run/link requirement, empty multi-root refusal, complete-state materialization, 8 MiB snapshot and 5,000-file bounds, content integrity, path/exclusion/alias/secret/size refusal, BOM byte preservation, disposable-directory cleanup | Fresh-session before/after endpoint links are required and both are materialized against recorded fingerprints; no process experiment | Evidence report and recovery plan | Research/Planned; infrastructure prototype only. |
| Terminal/agent capture | Codex hook input bounds, redaction, event ordering, sidecar bounds/corruption | Synthetic Codex stdin fixture and source Extension Host setup/lifecycle; no terminal or real-provider runtime | Default-off Codex boundary panel and setup consent source; visual modal review remains | Partial for Codex turn boundaries; arbitrary terminal and other agent capture remain Planned. |
| Parallel experiments | Isolation/merge plan | Multiple copies, cleanup, disk/time limits | Compare and select | Planned. |
| CLI/MCP/export | Schema, path, archive, linked memory and verification evidence, confirmation and isolated merge tests | Local CLI and MCP fixture coverage | Preview and consent UI coverage is partial | Partial; real MCP clients and cross-platform interoperability remain open. |
| Cross-platform/package | Path/URI tests | Windows/macOS/Linux and VSIX-installed host | Theme, accessibility, narrow layout | Partial. |

## Security and failure cases to preserve

- Path traversal, static symlinks, concurrent swaps, untrusted webview values, invalid session/event IDs.
- Missing/corrupt content, interrupted JSONL append, truncated lock, stale lock owner, extension shutdown, disk failure.
- Excluded secrets through watcher, initial inventory, Git metadata, export/import, logs, task/agent data, and webview errors.
- Restore conflict, cancellation, partial apply rollback, and active workspace unchanged before confirmation.
- Verification command/task explicit authorization, exact fingerprint semantics, workspace mutation, flaky result, and interrupted run.
- Experiment timeout/cancellation, no environment-secret inheritance by default, network limits, and temp cleanup.

## Validation policy

Run targeted tests for each change, followed by `npm run build` and `npm test`. Run `npm run test:integration`, `npm run package`, and `npm run test:package-host` for extension integration, packaging, or manifest changes when the environment permits. Report commands that were not run. Never interpret documentation or a passing build as behavioral evidence.

## Integrated validation on 2026-12-16

- Build passed in 8.69 seconds. The full test command passed with 396 passing and 2 pending in 68.00 seconds.
- Demo scenarios passed in 5.19 seconds, the regression workflow in 3.08 seconds, and the requirement-matrix check in 0.13 seconds.
- The Windows VS Code 1.85.0 source host passed in 43.78 seconds. The first 1.150.0 run failed after timing out on post-close subscription source capture. An isolated retry passed in 55.09 seconds. This intermittent watcher/host behavior remains an acceptance risk.
- The workspace benchmark passed, with build and benchmark taking 43.54 seconds. See [measurements and budgets](docs/benchmarks/workspaces.md).


## Integrated milestone on 2026-12-16

The latest build passed in 8.44 seconds. The full test command passed with 402 passing and 2 pending in 68.34 seconds. Demos passed in 5.23 seconds, the regression workflow in 2.18 seconds and the requirement matrix check in 0.13 seconds. Windows VS Code source hosts passed sequentially on 1.85.0 in 43.45 seconds and 1.150.0 in 56.67 seconds.

The new checks cover structured decision cancellation and persistence in the source host, historical-content size and provenance restrictions, overlapping verification completion ordering, and read-only experiment metadata through CLI and MCP. The independent review records are in [structured decisions and benchmarks](docs/review/independent-review-structured-decisions-and-benchmark-2026-12.md) and [local inspection](docs/review/independent-review-local-inspection-2026-12.md). The earlier 1.150.0 run timed out on post-close watcher capture before passing in isolation. The intermittent host behavior remains a risk.

The [workspace benchmark](docs/benchmarks/workspaces.md) ran against 100, 1,000 and 5,000 synthetic files. Its build and benchmark took 43.54 seconds. Measurements use warm caches and repeated content. Native visual accessibility, hosted CI, real provider delivery, delegated Linux isolation, a real local AI model and final packaged acceptance remain open.


## Catalog management validation on 2026-12-16

The experiment archive and restore CLI requires a preview confirmation and rechecks catalog ownership under the write lock. Targeted tests passed for replacement ownership, stale previews, foreign workspaces and abandoned staging files. The final build passed in 9.21 seconds, the full test command passed with 403 passing and 2 pending in 71.98 seconds, demos passed in 5.52 seconds, the regression workflow in 2.22 seconds and the matrix check in 0.13 seconds.

The preceding integrated run passed Windows source hosts 1.85.0 in 42.96 seconds and 1.150.0 in 60.04 seconds. Those host runs preceded the final catalog token and staging-file corrections. The corrections were verified by focused tests and the full suite. Independent review approved the corrected source. Packaged acceptance remains open.
