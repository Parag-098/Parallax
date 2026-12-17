# Final status

## Release assessment

The local candidate is built and tested within the scopes below. Full release acceptance remains open because the original specification includes capabilities and external checks that are still partial. No Marketplace publication or public GitHub release has been made.

| Area | Assessment |
| --- | --- |
| Implementation | Partial across the full specification. The [requirement matrix](docs/REQUIREMENT_MATRIX.md) identifies each remaining gap. |
| Local release | Candidate available for review. Full acceptance remains blocked by the gaps below. |
| Windows | Verified with the installed VSIX on VS Code 1.150 and the full local test suite. Earlier 1.85 checks are historical. |
| Linux | Clean Node 22 WSL validation passed 644 tests with 13 pending. Hosted Linux validation also passed. Earlier installed VS Code 1.108 checks are historical. |
| WSL2 | Local full suite and earlier Remote WSL recording, restore and root-switching checks passed. |
| Production safety | Guarded recovery, consent and bounded storage are tested. Windows pathname races and other documented limits remain. |
| Hosted CI | [Windows, Linux and dependency audit passed](https://github.com/Parag-098/Parallax/actions/runs/50148553200) for source commit `62d0b7108901d80a64569bb41896c24bacf8c64f`. The final documentation commit runs the same workflow. |
| GitHub | [Parallax](https://github.com/Parag-098/Parallax), default branch `main`. |
| Marketplace | Publication requires separate authorization and owner review of publisher and licensing decisions. |

## Candidate and installation

The local artifact is `artifacts/final-acceptance/semantic-20261218/parallax-chronicle-semantic.vsix`. Its SHA-256 is `a78c0eec5da473d583f11f12af25cb67723612919078f0f5759a3089fd3fdcc2`. The package contains 196 entries, 189 matching runtime files and no forbidden entries. Install through **Extensions: Install from VSIX** in VS Code. The hosted workflow also uploads inspected VSIX artifacts.

## Verification

The current candidate expands bounded historical TypeScript project membership, named default imports, explicit one-hop re-exports, unique alias transitions and guarded default-declaration recovery. Build, lint, type checking, targeted tests, package inspection and Windows installed-VSIX acceptance passed. The hosted result below covers the preceding source revision.

- Hosted CI passed Windows and Linux build, lint, type checks, unit tests, development-host integration, installed VSIX acceptance, package inspection and dependency audit. Windows reported 651 passing and 6 pending. Linux reported 644 passing and 13 pending. The [run artifacts](https://github.com/Parag-098/Parallax/actions/runs/50148553200) contain separate platform VSIX packages and inventories.
- Windows build, lint and type checks passed. The full instrumented suite reported 649 passing and 8 pending. Core-only c8 coverage was 95.98% lines and statements, 95.09% functions and 80.52% branches.
- Windows VS Code 1.150 installed-host acceptance passed against the final candidate. Native accessibility checks passed against the earlier candidate with the same UI. Five native states reported zero automated axe violations. Manual screen-reader and contrast review remain open.
- The real Claude CLI session boundary test, the official MCP SDK test with 18 tools, demos and dependency audit passed. The audit reported zero vulnerabilities. Earlier real offline Codex checks covered stop, interruption and declined permission.
- Offline Ollama inference and failure handling passed in an isolated network namespace. Copilot CLI loaded hooks but did not deliver stored boundaries in the offline fixture. Cline and Cursor runtimes were unavailable. Their adapters remain externally unverified.
- The bounded credential scan found three synthetic test markers and no VSIX matches. The software inventory is generated with `npm sbom --omit=dev --sbom-format=cyclonedx`. Professional legal review remains an owner decision.
- [Benchmarks](docs/benchmarks/workspaces.md) cover 100, 1,000 and 5,000 files, reconstruction, appends, snapshot storage growth, timeline rendering and catalog migration. The installed host activation sample took 522.67 ms and shared-host idle RSS was 245.8 MiB. Results are fixture measurements on a Windows laptop.

## Workflows and limits

The [regression walkthrough](docs/demos/regression-workflow.md) records manual task boundaries, executes real verification, previews and applies selective recovery, and checks preservation of unrelated edits. The isolated Linux option tests interacting changes with a delegated cgroup. Other runnable demos cover lost code, recovery safety, parallel workspaces, Black Box observations and development memory. Black Box hook and diagnostic demo inputs are simulated.

Causal execution is limited to configured Python unittest profiles on supported Linux x86-64 hosts with Bubblewrap and a delegated cgroup. Semantic identity remains bounded and conservative, with nested projects, inherited configurations and multi-hop re-exports unsupported. Attribution cannot establish authorship from timing. Portable sidecar archives do not include every sidecar. See [known limitations](KNOWN_LIMITATIONS.md) for exact constraints.

The [test matrix](TEST_MATRIX.md), [release acceptance](RELEASE_ACCEPTANCE.md) and [task inventory](TASKS.md) contain the detailed evidence. The local logs and SBOM are under the final candidate directory, with earlier evidence in the accepted candidate directory. The package scan found no matching credential patterns.
