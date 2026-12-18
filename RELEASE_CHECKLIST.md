# Candidate verification · 2026-12-18

- [x] Windows and clean WSL builds, lint, type checking and full suites.
- [x] Hosted Windows and Linux development and installed-VSIX hosts and dependency audit for [c54ad4c](https://github.com/Parag-098/Parallax/actions/runs/50242910619).
- [x] Exact local VSIX inspection, checksum, credential scan, SBOM and Windows installed-host verification.
- [x] Real Windows-to-WSL isolation, delegated non-monotonic recovery and representative benchmarks.
- [x] Scoped independent review of diagnostic deletion, attribution and JUnit file identity.
- [ ] Resolve remaining mandatory product criteria and external review gates in [FINAL_STATUS.md](FINAL_STATUS.md).
- [ ] Obtain separate authorization for public release or Marketplace publication.

# Verified candidate gate · 2026-12-18

- [x] Windows and clean WSL builds, lint, type checking and full suites.
- [x] Hosted Windows and Linux development and installed-VSIX hosts and dependency audit for [bbe8f85](https://github.com/Parag-098/Parallax/actions/runs/50238111748).
- [x] Exact local VSIX inspection, checksum, credential scan, SBOM and Windows installed-host verification.
- [x] Real Windows-to-WSL isolation and delegated non-monotonic recovery demonstration.
- [x] Scoped independent reviews and representative benchmarks.
- [ ] Resolve remaining mandatory product criteria and external review gates in [FINAL_STATUS.md](FINAL_STATUS.md).
- [ ] Obtain separate authorization for public release or Marketplace publication.

# Earlier integrated candidate gate · 2026-12-18

- [x] Clean Windows and WSL builds, lint, type checking and full suites.
- [x] Hosted Windows and Linux development and installed-VSIX checks and dependency audit for [f9ead91](https://github.com/Parag-098/Parallax/actions/runs/50232635514).
- [x] Exact local VSIX inspection, checksum, credential scan, SBOM and Windows installed-host verification.
- [x] Real Windows-to-WSL isolation and delegated non-monotonic recovery demonstration.
- [x] Scoped independent reviews and final representative benchmarks.
- [ ] Resolve the remaining mandatory product criteria and external review gates listed in [FINAL_STATUS.md](FINAL_STATUS.md).
- [ ] Obtain separate authorization for any public release or Marketplace publication.

# Earlier release gate

- [x] Hosted Windows and Linux validation and dependency audit passed for implementation revision `0b46968` in [run 50225517918](https://github.com/Parag-098/Parallax/actions/runs/50225517918).
- [x] Locally package and inspect the updated VSIX and verify its checksum.
- [ ] Resolve mandatory product gaps and external acceptance items listed in [FINAL_STATUS.md](FINAL_STATUS.md).
- [ ] Obtain separate authorization for publication.

- [x] Windows clean installation, build, lint, type checking and full instrumented tests
- [x] WSL clean installation, build, lint and full tests
- [x] Installed Windows VSIX and native automated accessibility checks
- [x] Dependency audit, package integrity, credential scan and SBOM
- [x] Scoped independent review of storage, attribution and hook integration
- [ ] Complete remaining mandatory product criteria in the requirement matrix
- [ ] Complete manual assistive-technology and professional legal review
- [x] Confirm hosted Windows and Linux CI for source commit `62d0b7108901d80a64569bb41896c24bacf8c64f` ([run](https://github.com/Parag-098/Parallax/actions/runs/50148553200)). The documentation-only commit is also checked by CI.
- [ ] Obtain separate publication authorization

macOS is outside the current release scope. See [FINAL_STATUS.md](FINAL_STATUS.md) for evidence and remaining gates.

## Historical checklists

# Final local release gate - 2026-12-17

- [x] Clean Windows and WSL installs, builds, lint, typecheck and full tests
- [x] Installed Windows and Linux VSIX hosts and Remote WSL lifecycle
- [x] Real delegated Remote WSL isolation, Codex and Claude hooks, Ollama and MCP fixtures
- [x] Native and simulated accessibility checks, with manual items recorded
- [x] Package inspection, dependency audit, credential scan and scoped independent review
- [x] Demonstrations, regression, coverage and performance measurements
- [ ] Complete remaining mandatory product criteria in [the requirement matrix](docs/REQUIREMENT_MATRIX.md)
- [ ] Hosted Windows/Linux CI, manual assistive-technology and legal review
- [ ] Publication authorization

The [release acceptance record](RELEASE_ACCEPTANCE.md) identifies the unpublished candidate. Full release acceptance remains blocked.

# Previous local release gate - 2026-12-17

- [x] Clean Windows and WSL installs, production builds, lint, typecheck and full tests
- [x] Windows source host and installed Windows and Linux VSIX hosts
- [x] VSIX content inspection and credential-pattern scan
- [x] Remote WSL recording, restore, reload and root switching
- [x] Native and simulated accessibility checks, with manual-review items recorded
- [x] Real Codex, delegated Linux, Ollama and MCP fixture checks
- [x] Demonstrations, regression workflow, benchmarks and independent scoped review
- [ ] Complete remaining product criteria in docs/REQUIREMENT_MATRIX.md
- [ ] Hosted CI, macOS and manual assistive-technology review
- [ ] Legal review and publication authorization

Full release acceptance remains blocked. No commit, push or publication was performed. See RELEASE_ACCEPTANCE.md for the candidate hash and evidence.

## Earlier records

- [x] Clean installs, production builds, lint, type checks and full tests on Windows and WSL.
- [x] Inspect the final VSIX and verify installed Windows and Linux extension hosts.
- [x] Verify Remote WSL file and Git recording in an installed extension host.
- [x] Run native and simulated accessibility checks and document incomplete checks.
- [x] Independently review the WSL authority and restore-preview safety changes.
- [ ] Complete the mandatory product criteria in `docs/REQUIREMENT_MATRIX.md`.
- [ ] Verify hosted CI, macOS, remaining remote workflows and manual screen-reader behavior.
- [x] Verify official Ollama and interactive AI consent with the local model fixture.
- [ ] Complete legal review.

Full release acceptance remains blocked. No push or publication was performed.

## Previous candidate gate - 2026-12-17

The local candidate has passed Windows and Linux build, test, package inspection and installed-host checks. Native Windows accessibility checks passed with incomplete automated items requiring human assessment. Full product acceptance remains open.

- [x] Clean local installs, production builds, lint, type checks and full suites on Windows and WSL.
- [x] Inspect the local VSIX and verify installed activation and feature workflows on Windows and Linux.
- [x] Run native and simulated accessibility checks and record their limitations.
- [x] Review the changed causal, historical resolution, catalog and lock scopes independently.
- [ ] Complete outstanding product criteria in docs/REQUIREMENT_MATRIX.md.
- [ ] Run hosted CI and macOS, Remote WSL, manual assistive-technology, official Ollama and interactive consent acceptance.
- [ ] Complete legal review before public release.

No remote push, publication or marketplace release was performed. Earlier checklist sections below refer to prior candidates.

## Current candidate gate · 2026-12-17

The checks below include historical candidate evidence. Current-source clean install, final build/tests, package inspection and installed-host acceptance are pending. Hosted cross-platform CI, real provider/model validation, native visual acceptance and legal review remain open. No publication or push is authorized.

- [ ] Record current clean-install and audit results.
- [ ] Record final build, full tests and host results.
- [ ] Inspect and validate the current-source VSIX in an isolated host.
- [ ] Resolve or explicitly disposition independent review follow-ups.

## Current release gate · 2026-12-16

Full acceptance remains open. The current source has no new release package. Complete remaining mandatory features and visual, cross-platform, security and clean-install acceptance before packaging and inspecting a final VSIX. Earlier candidate checks below are historical.

## Current acceptance gate · 2026-12-16

Full release acceptance is open. The current implementation has not been packaged or published. Complete the mandatory modules and outstanding checks in docs/REQUIREMENT_MATRIX.md before final clean installation, packaging, archive inspection, isolated installation and packaged workflow validation. Earlier checked items below apply to their recorded historical candidates.

# Current local candidate · 2026-12-17

Local clean installs, builds, lint, type checks, unit tests, source hosts, installed VSIX hosts and archive inspection passed on Windows and Linux. The candidate remains **release-blocked** for the complete directive. See [release acceptance](RELEASE_ACCEPTANCE.md), [requirements](docs/REQUIREMENT_MATRIX.md) and [remaining validation](docs/RELEASE_VALIDATION.md). Hosted CI, macOS, Remote WSL, manual screen-reader review, official Ollama and outstanding product requirements remain open. No push or publication was performed.

# Release Acceptance Checklist

This checklist prepares a local release candidate. Verified pushes to the existing repository are authorized for this assignment. Marketplace publication, public releases and paid services require separate authorization.

## Repository and build

- [x] Initial user changes identified and preserved (`package.json`, `square-image.jpg`).
- [x] Baseline `npm run build` passed on 2026-12-13.
- [x] Baseline `npm test` passed: 29 tests on 2026-12-13.
- [x] Fresh `npm ci` succeeds; 221 packages installed and 0 vulnerabilities reported.
- [x] Node development/test floor matches locked toolchain and is documented.
- [ ] Lint/format/type/coverage tooling decision documented; no unsupported pass claims.
- [ ] CI workflow passes on supported operating systems (workflow added; hosted run pending).

## Product behavior and data safety

- [ ] Every shipped capability matches a feature spec and status index.
- [ ] Schema-v1 data remains readable; any new data has compatibility and corruption tests.
- [ ] Capture, exclusions, privacy, pause/resume, and coverage are clear.
- [x] Default-on secret heuristic is machine-scoped and guarded across capture and restore; false-positive/negative and legacy-history limits are documented.
- [ ] Historical states and manifests are integrity verified and bounded.
- [ ] Restore preview, confirmation, pre-state, conflict handling, and partial failure are covered.
- [ ] Verification evidence labels endpoint matches accurately and is marked incomplete/inconclusive when evidence is insufficient.
- [ ] No automatic replay of recorded commands; no default raw terminal/agent output capture.
- [ ] Experiment isolation, cancellation, limits, and cleanup are tested before Causal Rewind is exposed.
- [ ] No release-blocking critical/high independent-review finding remains.

## UX, docs, and security

- [ ] Commands/settings identifiers match the built manifest.
- [ ] Visual QA covers standard, narrow, dark/light, high contrast, and keyboard use.
- [x] README, architecture, privacy, configuration, troubleshooting, contribution, and release docs describe current source boundaries.
- [x] Basic contribution, security disclosure, code-of-conduct, issue, and pull-request guidance exists.
- [ ] Demos use real code and reproducible fixtures; outputs are not fabricated.
- [x] Dependency audit is current and reports 0 vulnerabilities; a CycloneDX SBOM with declared license metadata is generated. Legal license compatibility review and an exhaustive repository secret scan remain outstanding.
- [ ] Platform claims distinguish CI results from local manual verification.

## Package and handoff

- [x] `npm run package -- --out <new-path>` creates the rc60 local VSIX candidate (60 entries; SHA-256 and archive checks are in `RELEASE_ACCEPTANCE.md`). rc59 was superseded after adding the task-sidecar restart probe; all candidates remain unpublished.
- [x] Historical rc60 VSIX contents were inspected for runtime assets, local data, secrets, profiles, and test artifacts; internal docs, `.github`, `.vscode-test`, and `artifacts/**` are excluded. See `RELEASE_ACCEPTANCE.md`.
- [x] rc60 installed into a new isolated VS Code extension directory; the packaged host passed with VER-003 path comparison and VER-004 bounded copy, marker, cleanup, recovery-preview, race, preview-recording-suppression, and task-sidecar checks in its disposable test copy.
- [x] Isolated VS Code Extension Host opened the installed rc60 package and exercised activation, recording, verification, LKW matching/stale path display, task metadata, restore privacy guards, and multi-root lifecycle. A two-process source-host probe reopens prior task summaries through the timeline reader; actual webview rendering after restart and second-window startup remain unverified. Candidate remains unpublished.
- [x] Installed-package integration passed on Windows with VS Code 1.150.0 against rc60; artifact SHA-256 and local procedure are documented in `RELEASE_ACCEPTANCE.md` and `docs/RELEASING.md`.
- [x] CycloneDX dependency inventory generated and npm audit clean. [ ] Legal compatibility review of dependency licenses remains.
- [ ] Six requested demos and a final independent acceptance review have reproducible evidence.
- [ ] Known limitations and unverified systems are included in release notes.

## Current disposition

**Not release-ready for the target product.** Current build, unit/webview, source and packaged Extension Host, audit, and VSIX content checks have evidence. Major capabilities, hosted CI, cross-platform packaged-host validation, and UI/performance evidence remain outstanding. See `RELEASE_ACCEPTANCE.md`, `KNOWN_LIMITATIONS.md`, and `TASKS.md`.
