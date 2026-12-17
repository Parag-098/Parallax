# Independent Review — Migration-Path Risk Advisory

- Change: RISK-001 migration-path advisory follow-up
- Reviewer: Read-only independent review agent
- Review date: 2026-12-15
- Scope inspected: `AGENTS.md`, architecture §12.4, the RISK-001 specification, review protocol, evaluator and migration matcher, extension settings bridge, contributed setting, unit and Extension Host tests, and related configuration/status documentation.
- Validation performed: Source and documentation inspection. The implementer ran focused risk tests (14 passing), `npm test` (193 passing, 1 POSIX-only pending), `npm run build`, and `npm run test:integration` (exit 0); the reviewer did not rerun those commands.

## Findings

### [LOW] Document all filename forms accepted by the matcher — resolved

- File: `src/core/riskAnalysis.ts`; documented in `ARCHITECTURE.md` §12.4.
- Evidence: The initial review found that the matcher accepted a final `migration` token after start-of-name, dot, underscore, or hyphen, while the architecture listed only `.migration.*` suffixes.
- Correction: The architecture now documents all four separators, and the unit test covers both `add_migration.sql` and `add-migration.sql`.
- Follow-up review: Confirmed the documentation and test correction; no further findings.

## What was not verified

- Manual QuickPick visual, keyboard, and accessibility behavior.
- Cross-platform Extension Host behavior beyond Windows / VS Code 1.150.0.
- Whether a migration is destructive, valid, reversible, correctly ordered, or deployment-compatible; the advisory intentionally inspects paths only.

## Verdict

- APPROVE WITH NON-BLOCKING FOLLOW-UP; the only follow-up was resolved and confirmed.

## Rationale

The rule operates on already validated schema-v1 event paths, uses the existing exact event evidence and machine-scoped severity flow, adds no persistence or content reads, and describes its heuristic limits. The broader risk policy remains partial.
