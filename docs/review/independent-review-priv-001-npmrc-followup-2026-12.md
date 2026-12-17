# Independent Review — PRIV-001 npm Registry Token Follow-up

- **Change:** Detect registry-style npm `_authToken` assignments and exclude `.npmrc` by default.
- **Reviewer:** Independent review agent.
- **Review date:** 2026-12-14.
- **Scope inspected:** `src/core/secretDetection.ts`, `package.json` default exclusions, unit and Extension Host regressions, and privacy/configuration/feature documentation.
- **Validation evidence from implementer:** `npm test` passed (142 passing, 1 Windows-only pending); `npm run test:integration` exited 0; rc46 packaged-host exited 0. The reviewer did not rerun these commands.
- **Reviewer probe:** The exact 16-character sample returned `true`; a longer `npm_` token returned `true`; the `your_token_here_1234` placeholder returned `false`.

## Findings

None.

## What was not verified

- The reviewer did not rerun the unit, source-host, or packaged-host suites.
- The host test does not add an npm-specific restore fixture. Restore and interrupted recovery use the same detector function, and existing host tests cover those guards with other credential formats.

## Verdict

**APPROVE**
