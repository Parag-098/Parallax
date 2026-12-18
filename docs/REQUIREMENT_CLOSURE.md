# Requirement closure queue

This is the working queue for the remaining implementation and acceptance work.
The full mapping is in [the requirement matrix](REQUIREMENT_MATRIX.md) and
[TASKS.md](../TASKS.md). macOS is excluded. Local package validation is
authorized after implementation. Public release and Marketplace publication
remain unauthorized.

## Implementation and verification

| Requirements | Current boundary and next work |
| --- | --- |
| CAUSAL-001/002/003 | Linux x86-64 and explicitly delegated WSL support Python unittest, pytest and doctest with bounded isolated experiments. Native Windows isolation and additional runtimes remain unimplemented. A native provider needs enforceable filesystem, network, process and resource boundaries. |
| TEMP-002 / REC-003 | Bounded TypeScript checker witnesses cover named and unique wildcard re-exports, direct composite references, relative and uniquely named workspace-package configuration inheritance and unique moved-consumer outlines. File-scoped text search covers unsupported languages. Output redirects and transitive references remain unsupported. Keep ambiguous evidence out of automatic recovery. |
| VER-002 / BLACKBOX-002 | Opt-in per-path hashed mutation observations are available. Arbitrary runner observation and authoritative external authorship cannot be inferred from VS Code notifications. Extend only through verified provider mechanisms. |
| CORE-003 / CORE-004 / CORE-005 / TIME-001/002/003/005 / PERF-001 | Streaming, bounded indexing, inventory, search and checkpoint navigation are implemented. Broader distributions, cold-cache performance and large-history limits need further measured acceptance. Distinct-blob and 5,000-session migration measurements are documented. |
| VER-003/004 | Linked local multi-root comparison, preview and recovery are implemented. Real isolated Windows VS Code windows validated single-root and multi-root preview lifecycle and cleanup. Trust and other extensions remain controlled by VS Code. |
| INTEROP-001 / MEM-001 / EXPORT-001 | Guarded deletion, restore, linked notes, causal reports and opt-in archive evidence are implemented for supported sidecars. NTFS and WSL ext4 round trips passed with exact record checks and stricter-policy rejection, including linked generic reports. Unlinked records and unsupported external sidecars are excluded. |
| BLACKBOX-001 / AGENT-002 / EXP-001 | Windows PowerShell shell integration and Codex, Claude and Copilot boundaries have local evidence. Cline start, completion and cancellation passed with a loopback mock. Cursor Agents Window, Grok Terminal and Cline resume delivery remain unverified. Codex and Claude launchers use managed copies with explicit consent. |
| RISK-001 / PRIV-001 | Verified SQL batches, direct Alembic drops, npm and simple Python requirements policy, credential changes and bounded historical privacy review are implemented. Unsupported requirement forms and missing lineage mark coverage incomplete. Heuristics cannot guarantee detection of all secrets. |
| INTEROP-002 / CORE-006 / COMPAT-001 | Independent SDK client passed on Windows and WSL2. Remaining supported provider lifecycle checks need evidence. |
| AI-001 | Real local model and Ollama checks passed. Additional provider and environment coverage needs access and consent. |
| UI-001 / SHOWCASE-001 | Native Windows keyboard, theme and layout checks passed. Human screen-reader walkthrough remains open. |
| TEST-001 / DEMO-001 / REVIEW-001 / ACCEPT-001 / RELEASE-001 | Local integrated acceptance and scoped independent review passed. Check hosted CI for the pushed revision. No public release or Marketplace publication is authorized. |

## Requirement queue by work type

### Missing implementation or bounded scope

- **CAUSAL-001/002/003** · Native Windows isolation and other test runtimes have
  no provider. Windows can use the explicit delegated WSL bridge. A native
  provider needs enforceable filesystem, network, process and resource controls.
  A bounded volume alone does not constrain writes to that volume. The documented
  [restricted-token flags](https://learn.microsoft.com/en-us/windows/win32/api/securitybaseapi/nf-securitybaseapi-createrestrictedtoken)
  and [AppContainer investigation](https://learn.microsoft.com/en-us/answers/questions/6101621/can-lpac-and-write-restricted-be-combined-to-enfor)
  do not establish a combined write-confinement guarantee. A native provider
  requires a supported confinement boundary and hostile filesystem, registry,
  network, process and quota tests before enabling execution.
- **TEMP-002 / REC-003** · Relative and declared workspace-package TypeScript
  inheritance use bounded recorded manifests. Emitted-output redirects and
  transitive references remain unavailable because the historical filesystem
  lacks verified build artifacts and a transitive project model. Semantic
  recovery remains limited to uniquely verified declarations and stable aliases.
- **VER-002 / BLACKBOX-002** · Public VS Code notifications cannot establish
  arbitrary test execution or external authorship. Additional runner evidence
  requires a documented provider protocol and explicit consent.
- **RISK-001** · SQL, direct Alembic drops, npm, Python requirements and
  credential policies are bounded. Other manifest formats and dynamic
  migration semantics lack parsers.
- **MEM-001 / EXPORT-001** · Opt-in v7 archives carry exact linked generic-agent reports alongside
  selected evidence. Guarded deletion and restoration include linked report
  slots. Older versions remain readable. Unlinked reports remain excluded.
- **INTEROP-001** · Linked generic-agent report slots now use guarded
  maintenance and a shared writer fence. Unlinked reports and noncooperating
  writers remain outside the protocol.

### Existing implementation requiring verification

- **CORE-003/004/005 / TIME-001/002/003/005 / PERF-001** · Extend measured
  workloads for cold storage, large catalogs and unsupported inventory cases.
  Native interaction with checkpoint triggers and long-history navigation has
  bounded automated coverage.
- **VER-003/004 / REC-003** · Multi-root preview and guarded recovery passed
  Windows host checks. Final integrated navigation and recovery passed in the supported
  automated host checks.
- **BLACKBOX-001/002 / AGENT-002** · PowerShell and several provider boundaries
  have local evidence. Cursor Agents Window, Grok Terminal and Cline resume
  delivery still need compatible provider runtimes.
- **INTEROP-002 / CORE-006 / COMPAT-001** · Official SDK clients passed on
  Windows and WSL. Check hosted Windows/Linux results on the integrated commit.
- **TEST-001 / DEMO-001 / REVIEW-001 / ACCEPT-001 / RELEASE-001** · Run one
  integrated acceptance, independent review, packaged-host checks and hosted CI
  after implementation closure. No public publication is authorized.
- **DOC-001/002 / OSS-001 / SHOWCASE-001** · Reconcile current guidance and
  showcase evidence after final validation. Preserve historical evidence labels.

### Genuine defects and corrections

- **VER-002 / VER-003 / VER-004** · Workspace-root directory notifications no
  longer invalidate file-level mutation evidence. Exclusions tightened after
  verification are checked against the recorded fingerprint before omitting
  hidden paths. Excluded contents are never read.
- **TIME-002 / TEMP-002 / PRIV-001** · Literal prefix-shaped directories are
  supported for verified single-root workspaces. Unscoped CLI policies remain
  fail-closed, including rename lineage through ambiguous paths.

- **INTEROP-001 / CORE-004** · Merge and sidecar writers share maintenance
  locks and pending-operation fences. Private staging cleanup verifies the
  opened file identity, and cancellation is checked immediately before
  publication.
- **TIME-002 / TEMP-002** · Search now tracks visible rename origins, blocks
  delayed creates after excluded renames, and supports file-scoped text fallback.
- **AGENT-002** · Grok Terminal configuration uses the provider's documented
  nested hook format. Cursor/Grok staging and pending-history fences were fixed.

### Owner or environment gates

- **AI-001 / EXP-001** · Authenticated model delivery and broader provider
  coverage require owner access and consent. Managed-copy launchers are present.
- **UI-001 / SHOWCASE-001** · Human screen-reader and OS accessibility review
  remain open after automated Windows interaction and theme checks.
- **PRIV-001 / PERF-001** · Secret detection is heuristic. Controlled cold-cache
  measurements require a suitable machine and cache state.
- **OSS-001 / RELEASE-001** · The owner must review redistribution obligations
  and separately authorize any publication.

### Excluded

- **COMPAT-001** · macOS execution and compatibility are explicitly outside the
  authorized release scope.

## External actions

- Native Windows isolation needs a suitable enforceable facility and approval of
  any system configuration. The existing Windows bridge requires a delegated
  WSL systemd user scope.
- Provider-backed agent delivery requires installed compatible tools and
  authorization for any real model request. Use a local mock where supported.
- A human should complete the Windows screen-reader walkthrough.
- Cold-disk performance needs a controlled cache state and machine.
- The owner must review redistribution obligations before publication.
  Publication requires separate authorization.

## Checkpoint

See [the continuation checkpoint](PAUSED_CHECKPOINT.md) and individual feature
specifications for exact validation scope. Preserve the unrelated
`square-image.jpg` in the working tree. Final acceptance covers the implemented
scope. The limitations and external gates above remain open.
