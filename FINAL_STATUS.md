# Parallax final status

## Release assessment

The integrated implementation is a **verified local candidate with open acceptance gates**. The supported scopes below were tested. The original product directive remains partially satisfied, and the candidate is not cleared for public release.

| Area | Assessment |
| --- | --- |
| Implementation | Partial against the full master specification. Core workflows and the bounded extensions below are implemented. |
| Local release | Candidate packaged and tested. Full release acceptance remains open. |
| Windows | Verified on Windows x64 and VS Code 1.150 for the tested local workflows. Earlier 1.85 checks passed on a preceding candidate. |
| Linux | Hosted Ubuntu development and installed-extension hosts passed. Linux x86-64 causal execution requires Bubblewrap and delegated cgroup v2. |
| WSL2 | Clean Node 22 validation and Remote WSL recording, restore, reload and root switching passed within the tested scopes. Explicit Windows-to-WSL causal execution passed with a delegated systemd user scope. |
| Production safety | Scoped reviews and safety tests passed. Remaining filesystem race and broader sidecar limitations are listed below. |
| Hosted CI | [Windows, Linux and dependency audit passed](https://github.com/Parag-098/Parallax/actions/runs/50232635514) for the implementation revision below. |
| GitHub | Implementation is on [main](https://github.com/Parag-098/Parallax/tree/main). A documentation-only handover commit follows the tested implementation revision. |
| Marketplace | Unpublished. Full acceptance, owner legal review and separate publication authorization remain open. |

macOS is outside this release scope. No public GitHub release or Marketplace publication was created.

## Source and hosted evidence

- Repository [Parag-098/Parallax](https://github.com/Parag-098/Parallax)
- Implementation revision `f9ead9170f10903b2640370bb1a42bcd7f750e5f`
- Remote branch `main`, verified at that revision before the documentation handover
- [CI run 50232635514](https://github.com/Parag-098/Parallax/actions/runs/50232635514) completed successfully. The workflow uploaded Windows and Linux VSIX artifacts and inventories with 14-day retention.
- The latest branch revision is available in the [commit history](https://github.com/Parag-098/Parallax/commits/main). A document cannot contain its own commit hash. The handover commit changes documentation and benchmark records only.

## Implemented workflows

- Local text and Git history, verified content reconstruction, checkpoints, bounded metadata/content/symbol search and timeline navigation.
- Previewed and journaled recovery, including bounded multi-file three-way recovery, conflict handling and interrupted-operation recovery.
- Development Black Box observations, verified endpoint records and Last Known Working State lookup. Activity overlap remains non-causal evidence.
- Causal Rewind with bounded file and text-hunk experiments, signature matching, repeated verification, caching, cancellation and explicit inconclusive results. Linux and opt-in Windows-to-WSL isolation require the documented prerequisites.
- Temporal TypeScript checker evidence for supported declarations, renames, moves, aliases and bounded direct cross-project imports. Unsupported or ambiguous cases are withheld.
- Agent boundary capture, explicit generic reports and advisory risk review. Codex, Claude Code and Copilot CLI had real offline boundary checks. Cline and Cursor delivery remains unverified.
- Managed experiment copies, selective merges, evidence-linked development memory, CLI and read-only MCP inspection, reproducible bundles and optional local AI.
- Previewed export, compaction, garbage collection and guarded closed-session deletion with a private backup. Directly event-linked memory notes can be deleted and restored with their sessions. Other sidecars and indirect note links block deletion.

## Verified demonstrations

The fixture demonstrations passed for lost code, recovery safety, development memory, parallel experiments and Black Box inspection. The Black Box fixture supplies synthetic agent and diagnostic observations. The regression workflow ran real passing, failing and recovered checks and preserved a later edit.

The delegated Linux non-monotonic demonstration completed 18 isolated experiments and found a one-minimal interacting set. Recovery preserved an unrelated endpoint change and a later edit. The result applies to the tested fixture and conditions. The Windows-to-WSL probe separately verified pass, target failure, cancellation and cleanup. Earlier real-provider, MCP SDK, offline Ollama, native accessibility and Remote WSL evidence is recorded in [TEST_MATRIX.md](TEST_MATRIX.md) and [RELEASE_ACCEPTANCE.md](RELEASE_ACCEPTANCE.md).

## Tests and coverage

| Environment | Passing | Pending | Core lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Local Windows x64 | 801 | 23 | 93.24% | 94.06% | 81.52% |
| Clean WSL Node 22 | 801 | 23 | 94.13% | 95.12% | 81.21% |
| Hosted Windows | 803 | 21 | — | — | — |
| Hosted Linux | 801 | 23 | — | — | — |

Clean dependency installation, production build, lint, type checking, compilation and full Mocha suites passed. Pending checks cover platform-specific operations, unavailable local symlink privileges and optional provider execution. The separate real WSL test passed 5 checks. Hosted development and installed-VSIX hosts passed on both platforms. The exact local VSIX passed Windows VS Code 1.150 host acceptance. See [pending tests](docs/PENDING_TESTS.md) for scope.

## Performance

The final Windows x64 run used Node 24.16.0, an Intel Core i7-13620H and approximately 16 GiB RAM. Warm workspace medians were

| Files | Inventory references | Reconstruct workspace | Append 100 events |
| ---: | ---: | ---: | ---: |
| 100 | 105.37 ms | 43.58 ms | 285.64 ms |
| 1,000 | 1,061.17 ms | 384.73 ms | 293.40 ms |
| 5,000 | 5,583.30 ms | 1,862.27 ms | 274.64 ms |

Metadata and content search over 25,000 slots measured 163.98 ms and 270.90 ms p95. Snapshot creation took 61.59, 372.87 and 1,860.83 ms. Each 100-event append added 28,993 logical bytes in the fixture. One installed VS Code 1.150 host sample measured 666.95 ms activation and 229.8 MiB shared idle RSS. The host measurement completed, then its temporary profile cleanup stalled and the command was interrupted. Earlier warm measurements were faster for inventory and reconstruction. The cause was not isolated. Cold disks, distinct large blobs and extension-exclusive memory remain unmeasured. See [raw samples and limits](docs/benchmarks/workspaces.md).

## Security and licensing

Scoped independent reviews covered storage deletion and recovery, WSL isolation, semantic project boundaries and earlier security-sensitive changes. No unresolved critical or high finding was reported within those review scopes. Tests cover path validation, symlinks, privacy filters, message validation, process controls, integrity and recovery. Windows concurrent pathname races and same-user filesystem interference remain limitations. Unknown writers and unsupported sidecars fail closed.

The dependency audit passed. The credential scan found three synthetic private-key markers in tests and no package matches. Pattern scanning cannot prove absence of secrets. The package includes dependency notices and a generated CycloneDX inventory. Professional legal review and manual screen-reader assessment remain open.

## Package and installation

The unpublished local candidate is in `artifacts/final-acceptance/final-release-candidate/parallax-chronicle.vsix`. The adjacent `.sha256` file contains the checksum.

- SHA-256 `042477c206b5b5a902796505d043fabc5b206c57cd194b2d167615f082a6a48a`
- 232 archive entries, 3,248,837 bytes, 224 matching runtime files and no forbidden entries
- Adjacent reports include `vsix-inspection.json`, `credential-scan.json` and `sbom.cdx.json`

Verify the checksum with `Get-FileHash -Algorithm SHA256 <path-to-vsix>` on Windows or `sha256sum <path-to-vsix>` on Linux. In VS Code, choose **Extensions: Install from VSIX** and select the file. Open a trusted local workspace and start recording from the Parallax view. See [getting started](GETTING_STARTED.md) and [release instructions](docs/RELEASING.md).

Local logs are under `artifacts/final-acceptance/source-f9ead91/` and `artifacts/final-acceptance/final-release-candidate/`. These directories are ignored by Git. Hosted artifacts are available from the CI run while retained.

## Remaining work and external actions

- Broader semantic identity, attribution, test framework coverage, sidecar ownership and deletion, and some large-history and recovery acceptance criteria remain partial. See the [requirement matrix](docs/REQUIREMENT_MATRIX.md) and [known limitations](KNOWN_LIMITATIONS.md).
- Cline and Cursor require compatible installed providers for real delivery verification. Generic reports remain explicitly unverified. Arbitrary test programs can falsify their own outcomes.
- Manual assistive-technology and professional legal review require owner or external review. No publication authorization has been assumed.
- The benchmark cleanup left a temporary `parallax-host-benchmark-NJDKO7` profile. An earlier benchmark profile `parallax-host-benchmark-rqENLK` and an earlier installed-host profile `parallax-installed-preview-user-ueeCO3` also remain in the local temporary directory. Automated removal of the earlier installed-host profile was blocked by tool policy. Inspect these directories after closing test hosts before removing them. They are excluded from the repository and VSIX.
