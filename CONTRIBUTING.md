# Contributing to Parallax

Thanks for helping improve Parallax. Contributions should preserve local-first behavior, history integrity, and truthful feature status.

## Development setup

- Node.js `^20.19.0 || >=22.12.0`
- npm from that Node installation
- VS Code 1.85 or later for extension use

```sh
npm ci
npm run build
npm test
npm run test:integration
```

To create a local VSIX, run `npm run package`. Install it using VS Code's **Install from VSIX...** command. Do not publish it as part of a contribution.

## Before changing behavior

Read `AGENTS.md`, `ARCHITECTURE.md`, and the relevant specification under `docs/features/`. Inspect source and tests. Check `git status` and preserve all existing changes. For a new substantial capability, add a spec with acceptance criteria, privacy, failure behavior, test strategy, and compatibility before coding.

## Engineering expectations

- Keep existing schema-v1 history and SHA-256 byte semantics compatible. Add migration tests for any persisted contract change.
- Keep core workflows offline. Do not add telemetry, cloud services, AI APIs, or required accounts.
- Treat file paths and webview messages as untrusted; apply exclusions consistently.
- Historical inspection must stay read-only. Restore requires preview, pre-state, confirmation, conflict checks, and safe failure reporting.
- Never execute a recorded command automatically. Task execution must be user-approved and disclose its permissions.
- Add regression tests for fixes and test cancellation, corrupt/missing data, and lifecycle edges where relevant.
- Update specs, `ARCHITECTURE.md`, `CHANGELOG.md`, `KNOWN_LIMITATIONS.md`, and `TASKS.md` when behavior changes.
- Request an independent read-only review for persistence, restore, privacy/security, UI-contract, or process-execution changes.

## Pull requests

Include the problem, behavior, user-visible impact, files changed, test commands/results, data migration, privacy/security effects, and known gaps. Do not claim a feature is implemented because a design document or mock-up exists. Keep unrelated user changes out of the patch.
