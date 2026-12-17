# Feature: Release and Compatibility

- Status: Partial.

## Problem

An extension that works in one local development host still needs reproducible builds, supported-platform checks, secure packaging, useful setup documentation, and accurately bounded claims.

## Goals

- Build/test/package on supported operating systems in CI.
- Validate manifest identity, VSIX runtime files, clean install, and representative packaged behavior.
- Document actual supported VS Code/Node/platform combinations and known gaps.
- Prepare checksums, dependency inventory, release notes, and publication instructions.

## Non-goals

- Automatically publishing to the Marketplace, pushing code, or creating a public release.
- Claiming a platform passed without a CI or local result.
- Raising the VS Code engine range without a required API and compatibility analysis.

## User workflow

Maintainers run the same documented build/test/package commands locally and inspect CI artifacts. A release candidate is installed in an isolated profile and reviewed before any publication.

## Data and integration changes

CI uses least privilege and only reads repository content. VSIX files include runtime assets and exclude history, secrets, tests, and generated local data. Release checksums and inventory reference exact artifact hashes.

## Privacy and security

No tokens or secrets enter packages. CI permissions are read-only absent a separately approved release flow. Avoid untrusted pull-request execution with write credentials.

## Failure behavior

Any failed OS job, package inspection, install probe, audit, or independent review blocks a release-ready label. Environment-specific tests state what they did not verify.

## Acceptance criteria

- [ ] CI runs build and tests on Windows, Linux, and macOS using a supported Node toolchain.
- [ ] Package creation and VSIX file inventory are reproducible and contain no local history or secrets.
- [ ] A clean installed-profile test exercises activation and representative history behavior.
- [ ] Platform documentation distinguishes local manual evidence, CI evidence, and unverified capability.
- [ ] Release docs, checksum, dependency/license inventory, and review evidence are prepared without publishing.

## Test strategy

GitHub Actions matrix, `npm ci`, build/test/integration/package, artifact scan, and isolated packaged-host test where tooling allows. Headless Linux Extension Host tests run under Xvfb. Visual QA requires actual VS Code screenshots and accessibility checks.

## Rollout and compatibility

Keep the existing VS Code engine floor unless a required API forces a documented change. Do not publish in automation.

## Open questions

- Which remote/WSL/dev-container capabilities can be tested in hosted CI?
- Should packaging be performed once on a canonical OS or on every matrix host?
