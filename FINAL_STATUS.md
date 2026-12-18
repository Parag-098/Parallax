# Parallax final status

## Release assessment

The Windows, Linux and WSL2 candidate has passed the scoped automated checks below. Full acceptance of the original master specification remains partial. The candidate is unpublished and is not cleared for public release.

| Area | Result |
| --- | --- |
| Implementation | Local history, recovery, verification, causal experiments, agent observations, semantic search, memory and interoperability work within the documented bounds. |
| Windows and Linux | Hosted development and installed-VSIX hosts passed. Windows VS Code 1.150 passed locally with the exact candidate. Earlier 1.85 and Linux 1.108 checks cover preceding candidates. |
| WSL2 | Clean Node 22 validation passed for the runtime revision. Remote WSL workflows passed on an earlier candidate. The current opt-in Windows-to-WSL probe passed. |
| Safety | Scoped independent reviews and integrity tests passed. Other sidecars, unsupported providers and filesystem races retain documented limitations. |
| Hosted CI | [Windows, Linux and dependency audit passed](https://github.com/Parag-098/Parallax/actions/runs/50238111748). |
| Publication | No public GitHub release or Marketplace publication was created. Owner legal review and publication authorization remain open. |

macOS is outside the current release scope.

## Source and evidence

- Repository [Parag-098/Parallax](https://github.com/Parag-098/Parallax)
- Verified code revision `bbe8f8540afc548f0ae1d535d4177905e0eba787` on `main`
- [Hosted run 50238111748](https://github.com/Parag-098/Parallax/actions/runs/50238111748) passed and uploaded Windows and Linux VSIX artifacts and inventories with 14-day retention.
- The last change to the code revision makes a restore integration fixture queue its file notifications after a Windows watcher failure. The earlier runtime revision also passed hosted CI.
- The [commit history](https://github.com/Parag-098/Parallax/commits/main) contains subsequent documentation handovers.

## Implemented workflows

- Local text and Git history, verified content reconstruction, checkpoints, bounded metadata, content and symbol search, and timeline navigation.
- Previewed, journaled recovery with bounded multi-file three-way handling, conflict detection and interrupted-operation recovery.
- Development Black Box observations, verified endpoint records and Last Known Working State lookup. Activity overlap remains non-causal evidence.
- Causal Rewind with bounded file and text-hunk experiments, signature matching, repeated verification, caching, cancellation and inconclusive results. Linux and opt-in Windows-to-WSL execution require the documented isolation prerequisites.
- Temporal TypeScript checker evidence for supported declarations, renames, moves, aliases and bounded direct cross-project imports. Unsupported and ambiguous cases are withheld.
- Agent boundaries, explicit generic reports and advisory risk review. Codex, Claude Code and Copilot CLI passed real offline boundary checks. Cline and Cursor delivery remains unverified.
- Managed experiment copies, selective merges, evidence-linked development memory, CLI and read-only MCP inspection, reproducible bundles and optional local AI.
- Previewed export, compaction, garbage collection and guarded closed-session deletion with a private backup. Directly linked memory and verification records can be deleted and restored with their sessions after validation. Other sidecars and indirect links block deletion.

## Verification

| Environment | Passing | Pending | Core lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Local Windows x64 | 811 | 23 | 93.32% | 94.12% | 81.55% |
| Clean WSL Node 22 | 811 | 23 | 94.18% | 95.17% | 81.22% |
| Hosted Windows | 813 | 21 | — | — | — |
| Hosted Linux | 811 | 23 | — | — | — |

Build, lint, type checking, compilation and full suites passed. The clean WSL run used the preceding runtime revision `6c0d880`, with only a test fixture changed afterwards. Two local Windows symlink tests lacked privileges. Pending checks are described in [the pending inventory](docs/PENDING_TESTS.md).

The exact local VSIX passed Windows VS Code 1.150 installed-host acceptance. The opt-in Windows-to-WSL probe passed five tests. The delegated non-monotonic demonstration completed 18 isolated experiments and preserved unrelated changes. The regression workflow ran real passing, failing and recovered checks. The Black Box demonstration uses synthetic observations. Earlier native accessibility, Remote WSL, provider, MCP and offline Ollama evidence is scoped in [TEST_MATRIX.md](TEST_MATRIX.md).

## Performance

The Windows x64 run used Node 24.16.0, an Intel Core i7-13620H and approximately 16 GiB RAM. Warm workspace medians follow.

| Files | Inventory references | Reconstruct workspace | Append 100 events |
| ---: | ---: | ---: | ---: |
| 100 | 83.49 ms | 31.89 ms | 235.58 ms |
| 1,000 | 839.23 ms | 319.18 ms | 254.60 ms |
| 5,000 | 4,778.42 ms | 1,660.65 ms | 270.67 ms |

Metadata and content search over 25,000 slots measured 123.99 ms and 237.66 ms p95. Snapshot publication took 57.65, 351.32 and 1,773.02 ms. Each 100-event append added 28,993 logical bytes. The earlier installed-host sample measured 666.95 ms activation and 229.8 MiB shared idle RSS. Its temporary-profile cleanup stalled after measurement. Cold disks, distinct large blobs and extension-exclusive memory remain unmeasured. See [raw samples and limits](docs/benchmarks/workspaces.md).

## Security and licensing

Independent scoped reviews covered storage deletion and recovery, verification locking, WSL isolation and semantic project boundaries. No unresolved critical or high finding was reported within those scopes. Windows concurrent pathname races and same-user filesystem interference remain limitations. Unknown writers and unsupported sidecars fail closed.

The dependency audit passed. Pattern scanning found three synthetic private-key markers in tests and no package matches. Pattern scanning cannot prove absence of secrets. The package includes dependency notices and a CycloneDX inventory. Professional legal review and manual screen-reader assessment remain open.

## Package and installation

The unpublished local candidate is [parallax-chronicle.vsix](artifacts/final-acceptance/bbe8f85-final/parallax-chronicle.vsix).

- SHA-256 `7233aab141338964b35bd198cd0f0d941db47202570607b886a7da19f94dafee`
- 233 archive entries, 3,254,319 bytes, 225 matching runtime files and no forbidden entries
- Adjacent reports include `vsix-inspection.json`, `credential-scan.json` and `sbom.cdx.json`

Verify the checksum using `Get-FileHash -Algorithm SHA256 <path-to-vsix>` on Windows or `sha256sum <path-to-vsix>` on Linux. In VS Code, choose **Extensions: Install from VSIX**. See [getting started](GETTING_STARTED.md) and [release instructions](docs/RELEASING.md).

Local logs are under `artifacts/final-acceptance/source-bbe8f85/`, `source-6c0d880/` and `bbe8f85-final/`. These directories are ignored by Git. Hosted artifacts are available while retained.

## Remaining work and external actions

- Broader semantic identity, attribution, test framework coverage, sidecar ownership and deletion, and some large-history and recovery acceptance criteria remain partial. See the [requirement matrix](docs/REQUIREMENT_MATRIX.md) and [known limitations](KNOWN_LIMITATIONS.md).
- Cline and Cursor require compatible installed providers for real delivery verification. Generic reports remain explicitly unverified. Arbitrary test programs can falsify their own outcomes.
- Manual assistive-technology and professional legal review require owner or external review. Publication requires separate authorization.
- Earlier host benchmark and installed-host runs left temporary profiles named `parallax-host-benchmark-NJDKO7`, `parallax-host-benchmark-rqENLK` and `parallax-installed-preview-user-ueeCO3` in the local temporary directory. Automated removal of the earlier installed-host profile was blocked by tool policy. Inspect them after closing test hosts before removing them. They are excluded from the repository and VSIX.
