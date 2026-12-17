# Independent Review — Master Directive Acceptance

- **Scope:** Current Parallax worktree against the user-provided master engineering directive, especially §34; `AGENTS.md`, `ARCHITECTURE.md`, `TASKS.md`, `RELEASE_ACCEPTANCE.md`, relevant specifications, and implementation.
- **Reviewer:** Independent review agent.
- **Review date:** 2026-12-14.
- **Validation:** Read-only inspection. The reviewer confirmed the rc45 artifact's recorded size and SHA-256 but did not rerun builds, tests, benchmarks, or host suites.

## Findings and disposition

### [CRITICAL] Default secret detection missed an npm registry token assignment — resolved

The detector missed `//registry.npmjs.org/:_authToken=abcdefghijklmnop`, and `.npmrc` was not excluded by default. This could persist credentials through baseline and live capture. The follow-up fix adds colon-boundary recognition, a default `.npmrc` exclusion, exact and longer token tests, baseline omission, and watcher/save Extension Host probes. Unit, source-host, and rc46 packaged-host runs passed. A separate targeted review approved with no findings in [`independent-review-priv-001-npmrc-followup-2026-12.md`](independent-review-priv-001-npmrc-followup-2026-12.md).

### [HIGH] Full directive acceptance criteria remain unmet — open

The reviewer identified unimplemented or unverified criteria covering Causal Rewind, selective recovery, agent adapters and risk signals, isolated experiments, structural search, development memory, CLI/MCP, reproducible bug packages, mandatory demos, hosted CI, cross-platform host execution, and broader security/performance/UI verification. `TASKS.md` and `RELEASE_ACCEPTANCE.md` continue to mark these requirements Planned, Research, or Partial. The product remains explicitly not release-ready for the full directive.

### [MEDIUM] Master specification status contradicted implementation — resolved

The reviewer found that the current-boundary paragraph and status table described event/content search, task metadata, and verification as unimplemented or planned. [`MASTER_SPECIFICATION.md`](../../MASTER_SPECIFICATION.md) now describes those areas as partial and distinguishes unavailable capabilities.

### [LOW] Release documents referenced superseded candidates as current — resolved

The reviewer found stale rc23, rc25, and rc41 references in handoff documentation. The README, known limitations, checklist, acceptance record, test matrix, and task inventory now identify rc46 as the latest local candidate and label superseded candidate evidence as historical. rc46 remains unpublished.

## Verdict

**REQUEST CHANGES** for full master-directive acceptance. The CRITICAL privacy defect and documentation findings above are resolved; the HIGH acceptance gaps remain open.
