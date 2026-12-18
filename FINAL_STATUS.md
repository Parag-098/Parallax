# Parallax final status

## Integrated local checkpoint - 2026-12-19

The implemented scope passed the local checks below. Full master-specification
acceptance remains partial. The [closure queue](docs/REQUIREMENT_CLOSURE.md)
records the remaining technical and owner gates. macOS is excluded.

- Windows build, lint, type checking and full suite passed with 956 passing and
  24 pending. WSL Node 22 passed build, lint, type checking and 958 tests with
  24 pending. Platform-specific skips remain in the suites.
- Windows VS Code 1.150 passed source and installed-VSIX hosts. Six opt-in
  Windows-to-WSL isolation checks passed. Remote WSL passed the isolated
  investigation, minimization, cancelled and confirmed recovery, and verification
  workflow.
- NTFS/ext4 sidecar round trips passed in both directions with four exact
  record checks and six policy rejections, including linked generic reports.
- Installed-sidebar keyboard and theme checks and six simulated layouts had
  zero axe violations. Some automated checks were marked incomplete. Human
  screen-reader review remains open.
- Fixture demonstrations, regression workflow, workspace and temporal parser
  benchmarks passed. [Workspace measurements](docs/benchmarks/closure-windows-2026-12-19.json)
  cover warm synthetic workloads.
- Dependency audit found zero vulnerabilities. The production inventory check
  passed and a CycloneDX SBOM was generated. The package scan found no matches.
  Three synthetic private-key markers were found in tests.
- The unpublished local VSIX contains 249 entries and 240 matching runtime
  files, with no forbidden entries. SHA-256
  `7eab564178034d272116675021388b06e19ae2f85ffbd55380e4509320a60a1c`.
- Independent scoped reviews identified and corrected stale history, workspace
  package and legacy restore issues. No high-severity findings remain in the
  reviewed scope.

Hosted Windows, Linux and dependency-audit checks run on the pushed revision.
See [CI](https://github.com/Parag-098/Parallax/actions/workflows/ci.yml).

Native Windows isolation, unlinked sidecars, unsupported semantic cases,
additional provider delivery, human accessibility, controlled cold-storage
measurement and owner legal approval remain open. No public release or
Marketplace publication was performed.

## Earlier local checkpoint

Earlier assessments below are historical.

## Release assessment

The Windows, Linux and WSL2 candidate has passed the scoped automated checks below. Full acceptance of the original master specification remains partial. The candidate is unpublished and is not cleared for public release.

| Area | Result |
| --- | --- |
| Implementation | Local history, recovery, verification, causal experiments, agent observations, semantic search, memory and interoperability work within the documented bounds. |
| Windows and Linux | Hosted development and installed-VSIX hosts passed. Windows VS Code 1.150 passed locally with the exact candidate. Earlier 1.85 and Linux 1.108 checks cover preceding candidates. |
| WSL2 | Clean Node 22 validation passed for the runtime revision. Remote WSL workflows passed on an earlier candidate. The current opt-in Windows-to-WSL probe passed. |
| Safety | Scoped independent reviews and integrity tests passed. Other sidecars, unsupported providers and filesystem races retain documented limitations. |
| Hosted CI | [Windows, Linux and dependency audit passed](https://github.com/Parag-098/Parallax/actions/runs/50242910619). |
| Publication | No public GitHub release or Marketplace publication was created. Owner legal review and publication authorization remain open. |

macOS is outside the current release scope.

## Source and evidence

- Repository [Parag-098/Parallax](https://github.com/Parag-098/Parallax)
- Verified code revision `c54ad4cf631cee99e1f7684715e813d81eda799a` on `main`
- [Hosted run 50242910619](https://github.com/Parag-098/Parallax/actions/runs/50242910619) passed and uploaded Windows and Linux VSIX artifacts and inventories with 14-day retention.
- The final test-only change accounts for Node 22 JUnit reports that omit file attributes. Runtime changes add guarded diagnostic deletion, safer endpoint attribution and opt-in file-aware JUnit identities.
- The [commit history](https://github.com/Parag-098/Parallax/commits/main) contains subsequent documentation handovers.

## Implemented workflows

- Local text and Git history, verified content reconstruction, checkpoints, bounded metadata, content and symbol search, and timeline navigation.
- Previewed, journaled recovery with bounded multi-file three-way handling, conflict detection and interrupted-operation recovery.
- Development Black Box observations, verified endpoint records and Last Known Working State lookup. Activity overlap remains non-causal evidence.
- Causal Rewind with bounded file and text-hunk experiments, signature matching, repeated verification, caching, cancellation and inconclusive results. Linux and opt-in Windows-to-WSL execution require the documented isolation prerequisites.
- Temporal TypeScript checker evidence for supported declarations, renames, moves, aliases and bounded direct cross-project imports. Unsupported and ambiguous cases are withheld.
- Agent boundaries, explicit generic reports and advisory risk review. Codex, Claude Code and Copilot CLI passed real offline boundary checks. Cline and Cursor delivery remains unverified.
- Managed experiment copies, selective merges, evidence-linked development memory, CLI and read-only MCP inspection, reproducible bundles and optional local AI.
- Previewed export, compaction, garbage collection and guarded closed-session deletion with a private backup. Directly linked memory, verification and diagnostic records can be deleted and restored with their sessions after validation. Other sidecars and indirect links block deletion.

## Verification

| Environment | Passing | Pending | Core lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Local Windows x64 | 818 | 23 | 93.35% | 94.14% | 81.60% |
| Clean WSL Node 22 | 818 | 23 | 94.21% | 95.19% | 81.24% |
| Hosted Windows | 820 | 21 | — | — | — |
| Hosted Linux | 818 | 23 | — | — | — |

Build, lint, type checking, compilation and full suites passed. Windows coverage used runtime revision `8e044e1`. The final change adjusts a test for Node 22 reporter differences and documents the option. File-aware JUnit identity is opt-in and requires a file attribute on each case. Two local Windows symlink tests lacked privileges. Pending checks are described in [the pending inventory](docs/PENDING_TESTS.md).

The exact local VSIX passed Windows VS Code 1.150 installed-host acceptance. The opt-in Windows-to-WSL probe passed five tests. The delegated non-monotonic demonstration completed 18 isolated experiments and preserved unrelated changes. The regression workflow ran real passing, failing and recovered checks. The Black Box demonstration uses synthetic observations. Earlier native accessibility, Remote WSL, provider, MCP and offline Ollama evidence is scoped in [TEST_MATRIX.md](TEST_MATRIX.md).

## Performance

The Windows x64 run used Node 24.16.0, an Intel Core i7-13620H and approximately 16 GiB RAM. Warm workspace medians follow.

| Files | Inventory references | Reconstruct workspace | Append 100 events |
| ---: | ---: | ---: | ---: |
| 100 | 93.26 ms | 33.99 ms | 244.81 ms |
| 1,000 | 883.69 ms | 352.13 ms | 252.98 ms |
| 5,000 | 4,860.82 ms | 1,685.03 ms | 299.05 ms |

Metadata and content search over 25,000 slots measured 135.05 ms and 243.97 ms p95. Snapshot publication took 55.25, 355.72 and 1,747.57 ms. Each 100-event append added 28,993 logical bytes. The earlier installed-host sample measured 666.95 ms activation and 229.8 MiB shared idle RSS. Its temporary-profile cleanup stalled after measurement. Cold disks, distinct large blobs and extension-exclusive memory remain unmeasured. See [raw samples and limits](docs/benchmarks/workspaces.md).

## Security and licensing

Independent scoped reviews covered storage deletion and recovery, verification and diagnostic locking, mutation attribution, JUnit identity, WSL isolation and semantic project boundaries. No unresolved critical or high finding was reported within those scopes. Windows concurrent pathname races and same-user filesystem interference remain limitations. Unknown writers and unsupported sidecars fail closed.

The dependency audit passed. Pattern scanning found three synthetic private-key markers in tests and no package matches. Pattern scanning cannot prove absence of secrets. The package includes dependency notices and a CycloneDX inventory. Professional legal review and manual screen-reader assessment remain open.

## Package and installation

The unpublished local candidate is [parallax-chronicle.vsix](artifacts/final-acceptance/c54ad4c-final/parallax-chronicle.vsix).

- SHA-256 `470624480bf1ace862e7225f2babd2389c392a9833581eb41e8730cb6af39554`
- 234 archive entries, 3,257,210 bytes, 226 matching runtime files and no forbidden entries
- Adjacent reports include `vsix-inspection.json`, `credential-scan.json` and `sbom.cdx.json`

Verify the checksum using `Get-FileHash -Algorithm SHA256 <path-to-vsix>` on Windows or `sha256sum <path-to-vsix>` on Linux. In VS Code, choose **Extensions: Install from VSIX**. See [getting started](GETTING_STARTED.md) and [release instructions](docs/RELEASING.md).

Local logs are under `artifacts/final-acceptance/source-8e044e1/`, `source-c54ad4c/` and `c54ad4c-final/`. These directories are ignored by Git. Hosted artifacts are available while retained.

## Remaining work and external actions

- Broader semantic identity, attribution, test framework coverage, sidecar ownership and deletion, and some large-history and recovery acceptance criteria remain partial. See the [requirement matrix](docs/REQUIREMENT_MATRIX.md) and [known limitations](KNOWN_LIMITATIONS.md).
- Cline and Cursor require compatible installed providers for real delivery verification. Generic reports remain explicitly unverified. Arbitrary test programs can falsify their own outcomes.
- Manual assistive-technology and professional legal review require owner or external review. Publication requires separate authorization.
- Earlier host benchmark and installed-host runs left temporary profiles named `parallax-host-benchmark-NJDKO7`, `parallax-host-benchmark-rqENLK` and `parallax-installed-preview-user-ueeCO3` in the local temporary directory. Automated removal of the earlier installed-host profile was blocked by tool policy. Inspect them after closing test hosts before removing them. They are excluded from the repository and VSIX.
