# Feature: Agent Observability and Risk

Optional [Codex tool observations](codex-tool-observations.md) use a separate machine-scoped opt-in and store categories and hashed identifiers. Provider delivery remains subject to platform and tool-path limitations.

- Status: Partial (Codex turn boundaries and Claude session boundaries; broader policy and provider coverage remain unverified).
- Related architecture: [Authorized product expansion](../../ARCHITECTURE.md#16-authorized-product-expansion-target-not-implementation).
- Hook compatibility inventory: [2026-12 research snapshot](../research/agent-hook-compatibility-2026-12.md). Disposable Windows Codex CLI 0.169.0 exercises verified discovery, trust and delivery for UserPromptSubmit, Stop and Interrupt, plus a declined escalation request. See the [offline exercise](../research/codex-offline-hook-exercise.md). Other versions, platforms and permission choices remain unverified.

## Claude session boundaries

The opt-in Claude Code adapter records session start and end with hashed session identity and allowlisted metadata. Real offline Claude Code 2.1.351 delivery passed. These boundaries have different semantics from Codex turns and do not establish authorship. See [hook compatibility](../research/agent-hook-compatibility-2026-12.md) and the [Claude exercise](../research/claude-code-session-hooks.md).

## Generic reporting

The [generic reporter](generic-agent-reporting.md) accepts explicitly confirmed task boundaries and event references for tools without a verified adapter. Reports remain statements from the caller and do not prove authorship.

## Problem

Developers using coding agents need a trustworthy account of task boundaries and supported actions, plus clear warnings when configured policies are violated.

## Goals

- Use documented hooks or APIs from individual tools; expose each adapter's capture coverage.
- Store minimal local metadata such as adapter, task/session boundary, timestamps, and explicitly reported changed paths.
- Provide deterministic advisory policy checks with references to the observed evidence.

## Non-goals

- Universal process attribution, prompt surveillance, agent rankings, automatic blocking, or autonomous workspace edits.
- Inferring that an agent caused every change made during its time window.
- Mandatory AI services or telemetry.

## User workflow

The user enables a specific adapter, reviews its capture fields, and can pause or remove it. The timeline labels observations by adapter and marks inferred relationships. Policy warnings link to the exact rule and evidence.

## AGENT-002 first slice design: Codex turn boundaries

This is a bounded, partially implemented first adapter. The user-reviewed setup command, local helper, allowlisted sidecar, and workspace-wide boundary panel are present. The [offline exercise](../research/codex-offline-hook-exercise.md) verified discovery, trust and two turn boundaries on Windows Codex CLI 0.169.0. The real Interrupt and declined escalation scenarios also passed on this runtime. Approval and persistent permission choices remain unverified.

### Scope

- Support only local OpenAI Codex command hooks for `UserPromptSubmit`, `Stop`, and `Interrupt`.
- Treat these as provider-reported turn boundaries. Do not label a turn as a successful test or a complete development task.
- Contribute a Parallax command that displays and copies a Codex hook snippet. The user manually reviews and adds the snippet to Codex's user-level `hooks.json`, then reviews/trusts the exact command in Codex. Parallax does not edit Codex settings, project `.codex` files, or hook scripts automatically.
- Capture is controlled by machine-scoped `parallax.blackBoxAgentCaptureEnabled`, default `false`. The hook helper records only while Parallax publishes a fresh enabled state for the same trusted local single-root workspace.
- Store provider-session and turn correlation keys as hashes, local observation time, adapter version, event kind, generated record ID, workspace ID, and completion state. Codex's documented common hook input does not include an event timestamp, so this time means when the local hook process observed the event.
- Store bounded, versioned agent activity separately from schema-v1 history. Show workspace-wide rows with a clear notice that they are not limited to the selected history session and do not prove that nearby file changes came from Codex.

### Exclusions and failure behavior

- Never retain prompt or response text, tool names/arguments/results, transcript path, working directory, environment, model/account identifier, or process ID. The input path and workspace root may be examined transiently to verify the configured single local root; paths are not persisted.
- Ignore unknown event types and return Codex's neutral empty JSON result. Malformed, oversized, stale-control, wrong-workspace, untrusted, disabled, or unsupported events do not append records. Storage errors do not change Codex permissions or tool inputs; the hook emits no decision or additional context.
- Bound stdin size, per-record bytes, total sidecar bytes/entries, lock wait, and hook timeout. Corrupt or unsupported agent sidecars leave Parallax file/task/diagnostic history available.
- A crash during stale-lock recovery can leave both a stale writer lock and a `.lock.reclaim` claim behind. Later hooks fail closed instead of deleting that claim by pathname, because they cannot safely distinguish a replacement claim across processes on Windows and POSIX. If this rare condition occurs, close all Parallax hosts using the storage directory before removing the abandoned claim; the JSONL observations remain untouched.
- Extension deactivation, setting disablement, workspace trust loss/change, and disposal stop the helper's write authorization. Existing observations remain available locally and are not rewritten.

### Acceptance criteria

- [ ] Manually verify the setup modal's provider, events, retained/omitted fields, local storage location, Node runtime requirement, trust step, removal instructions, and copy flow. Source inspection confirms Parallax does not modify Codex configuration.
- [x] A runnable Codex stdin fixture with prompt/response sentinels produces only boundary metadata; no sentinel, path, command, environment, or provider ID appears in the sidecar.
- [x] Unit tests cover malformed and oversized input, wrong-root input, stale/disabled control, duplicates, reordered events, interrupted turns, storage corruption, concurrent writes, abandoned-recovery fail-closed behavior, and bounded storage. The offline exercise verifies successful delivery within the configured timeout on Windows Codex CLI 0.169.0. Timeout failure behavior remains unverified.
- [x] The bounded sidecar survives concurrent hook processes, rejects unknown fields, and does not change schema-v1 history.
- [x] Source Extension Host integration verifies setting default/off behavior, trusted-local single-root gating, helper invocation, root changes, and shutdown cleanup; webview tests verify workspace-wide rows without hash exposure. Visual rendering remains unverified.
- [x] Disposable Windows Codex 0.169.0 sessions verify interrupt delivery and a declined escalation request. The command item reports declined status and only boundary metadata is stored. Other versions, platforms and permission choices remain unverified. See [the offline exercise](../research/codex-offline-hook-exercise.md).

## RISK-001 first slice design: session risk review

This first risk slice is an explicit command over one selected Parallax history session. It computes advisory signals from recent retained event metadata. It does not run in the background, persist findings, or attribute changes to an agent.

### Scope

- Add **Parallax: Review Session Risk Signals**, using the currently viewed session (or active session when no historical session is selected).
- Analyze no more than the 2,000 most recent retained events in bounded pages. The current reverse-page reader may parse records again while seeking past a newer page; the 2,000 limit is the number of distinct events passed to the evaluator. If the cap is reached, conservatively state that older events may be omitted; the command does not request a 2,001st event to test for more history.
- Apply deterministic rules to event kinds and relative paths: a configurable mass-deletion threshold; a configurable count of distinct changed paths; deletion or rename-away of test-like paths; changes to recognized dependency manifests; changes to a small documented set of security-sensitive paths; and path-only advisories for recognized migration conventions.
- On this explicit command only, the configurable secret-exposure rule scans bounded, verified text blobs referenced by recent file events. Current path exclusions apply. It reports event references and paths only; matched text and credential values are never shown or persisted.
- Count distinct changed/deleted paths using exact canonical relative-path strings; rule-name, filename, and migration-path matching is case-insensitive.
- The migration advisory only flags event paths matching documented conventions. It does not read migration content or determine whether a migration is destructive, valid, reversible, or compatible.
- The secret scan uses `containsLikelySecret`, a heuristic. It reads no more than 500 distinct content hashes, 2 MiB per blob, or 32 MiB total from the selected 2,000-event window. A cap or oversized blob is reported as incomplete; a missing/corrupt/hash-mismatched blob fails the review. It never scans paths excluded by the current settings.
- Allow the user to disable each rule with severity `off`, or select `info`, `warning`, or `high`. Keep threshold and severity settings machine-scoped so workspace configuration cannot silence the user’s local review policy.
- Show each result with its rule, advisory severity, suggestion, and exact event ID, sequence, operation, and relative path evidence. Cap evidence shown per result while reporting the full match count.

### Non-goals

- No prompt, tool, terminal, process, or diagnostic-message inspection. File content is read only by the bounded secret rule described above; no file text is included in a result.
- No conclusion that a coding agent caused a change, that an absent event did not occur, or that a heuristic indicates a confirmed vulnerability.
- No automatic checkpoint, edit, restore, command execution, enforcement, or alerting outside the explicit review command.
- No rules for declared task-scope violations, test execution being disabled, repeated failed repair attempts, secret types beyond the credential-pattern heuristic, migration-content/destructiveness analysis, or arbitrary large rewrites in this slice.

### Failure behavior

- A corrupt history page, malformed file-event path, duplicate event identity, or invalid page ordering reports an analysis error; an invalid setting falls back to documented defaults. It never reports “no risk” after an incomplete read.
- A session with no matching rules displays that no configured pattern was found in the inspected window and says this is not an overall safety assessment.
- A change in workspace/session context while reading cancels the presentation.

### Acceptance criteria

- [x] Pure unit tests cover metadata rules, threshold boundaries, rule disablement/severity overrides, deterministic ordering, evidence references/caps, exact-path counting, malformed path/identity refusal, and omission of event content.
- [x] Bounded secret scanning verifies referenced blob hashes, honors current exclusions, reports only path/event evidence, and fails incomplete on unreadable or capped content.
- [x] The command validates the selected session against the current workspace and reads no more than the bounded recent event window.
- [x] Extension Host coverage verifies command contribution, machine-scoped policy settings, and rendered evidence details for the selected session.
- [x] Policy definitions, path patterns, warning limitations, and the bounded window are documented; persisted event and sidecar schemas remain unchanged.

### Current implementation status

The partial implementation is a manually invoked, read-only command. It evaluates at most 2,000 latest distinct events in two pages, with at most 20 evidence rows per signal; the existing reverse-page store reader may parse overlapping rows again while locating the earlier page. Reaching the event cap is reported as potentially incomplete. Machine-scoped settings configure the two thresholds and six path/event severities plus the secret-exposure severity. The secret rule verifies and scans at most 500 unique blobs, 2 MiB per blob, and 32 MiB total; it honors current exclusions, supports cancellation, omits values, and labels capped scans incomplete. The migration path rule remains path-only. A separate bounded SQL advisory flags potentially destructive lexical forms. Secret detection and SQL review are heuristic. Task scope, linked test execution and repeated verification failures are covered separately. Agent causation is not inferred, and review does not run continuously.

### Affected layers and compatibility

The slice adds a pure `src/core/riskAnalysis.ts` evaluator, a separate bounded `src/core/riskContent.ts` scanner, and an extension command reading bounded `HistoryStore.eventPage` results. Secret scanning reads only existing SHA-256-verified text blobs during explicit invocation, under documented per-blob/total limits and current exclusions. It adds no persisted schema, content hash, sidecar, webview message, or data migration. Existing history remains authoritative and is read without mutation.

## Data and integration changes

Each adapter has a versioned capability declaration and bounded payload schema. Hook-specific IDs are scoped to the local workspace/session. A risk result references event IDs and policy version; it is recomputable and not a source-of-truth event.

## Privacy and security

Capture is opt-in. Agent prompts/responses and tool arguments are off by default. Redact secrets before persistence, keep paths/content local, and never run a recorded hook payload as a command. Optional external inference requires a separate explicit product decision and disclosure.

## Failure behavior

Missing hook data means “not observed.” Unsupported tools stay unsupported. Adapter errors are surfaced without disabling core recording. Ambiguous attribution is shown as correlation only.

## Acceptance criteria

- [ ] Each claimed integration cites its documented mechanism and a runnable fixture.
- [ ] Adapter capabilities and limits are visible to users.
- [ ] Prompt/output capture is disabled by default and secret-redaction tests cover enabled paths.
- [ ] Policy warnings cite exact events/rules and cannot apply edits or commands.
- [ ] Adapter crash, malformed input, cancellation, and duplicate delivery are covered.
- [ ] Removing an adapter stops capture without rewriting old observations.

## Test strategy

Use fixture-driven adapter tests, malformed-hook security tests, event-ordering tests, and visual UI review. Test each supported tool separately; do not infer compatibility from a shared interface.

## Rollout and compatibility

Keep adapters independent of core event schema and load them only when enabled. Use separate versioned sidecars until an old-reader migration is designed.

## Open questions

- Which candidate tools provide stable public hooks without installing global shell wrappers? The research snapshot finds documented command hooks for Codex and Claude Code; Copilot hooks in VS Code are preview. The Codex fixture and local Extension Host paths pass; no provider runtime has passed Parallax verification.
- What local threat model can each hook satisfy? Hooks are executable provider configuration and therefore require explicit per-adapter user review, trusted local workspace checks, input bounds, and provider-specific neutral-result/error tests.
- Which policy rules are useful without collecting source or command content?

## Manual task boundaries

For tools without a verified adapter, **Parallax: Start Manual Agent Task** records an explicitly supplied tool name and short task description after confirmation. Recording must be active. Parallax creates a checkpoint at the start. **Parallax: Review or Finish Manual Agent Tasks** lets the user report the outcome and create an end checkpoint, or compare the two checkpoints after completion.

The local versioned records contain the user-supplied labels, timestamps, outcome and checkpoint references. No prompts, command output or tool activity are captured. Labels are bounded and checked for likely credentials. The comparison describes observed changes between checkpoints and does not establish agent authorship. Comparisons require complete original history prefixes and are bounded to 5,000 events per endpoint. Missing checkpoints, unavailable history or changed exclusions can prevent a comparison. Records are immutable and remain local.

Unit tests cover record validation, immutable starts, outcomes, duplicate completion and corrupted files. Interactive command acceptance and real provider delivery remain open.

## Repeated verification failures

Set the machine-scoped `parallax.riskSignals.repairProfileIds` to explicitly selected verification profile IDs. The session review reports the latest streak of at least three failed runs of the same profile and configuration fingerprint. Each run must have complete, matching, linked endpoints, and runs must not overlap. A pass, incomplete run, changed profile, or missing link breaks the streak. Incomplete verification coverage suppresses the signal. Set `parallax.riskSignals.repeatedFailureSeverity` to off, info, warning or high. The signal links to the three most recent runs. These records do not establish that an agent made a repair attempt.

## Migration SQL advisory

The explicit session review can inspect recorded SQL versions under recognized migration paths. It flags statement forms including DROP TABLE, DROP COLUMN, DROP SCHEMA, DROP DATABASE, TRUNCATE and DELETE FROM. It also flags UPDATE statements with SET and no top-level WHERE. A nested WHERE does not limit the outer update. This is a conservative lexical signal, and joins or dialect-specific syntax can affect its precision. Comments, quoted strings and quoted identifiers are skipped. MySQL line comments and SQL Server GO batch separators are recognized. Common WITH-prefixed statements and transaction lines are also inspected. This lexical advisory can miss dialect-specific or dynamically generated SQL. The review compares batches with the verified predecessor to identify newly introduced destructive forms. See [Migration change review](migration-change-review.md) for limits. The rule does not establish deployment impact or reversibility.

The machine-scoped `parallax.riskSignals.migrationSqlSeverity` setting controls the rule. Reads require current visible original lineage, verify content hashes and use limits of 128 blobs, 2 MiB per blob and 8 MiB in total. Incomplete syntax, missing provenance or exhausted bounds are reported as incomplete coverage. Results contain event references and paths only.

The same setting and bounded predecessor review also cover direct static
Alembic drops in conventional `alembic/versions/*.py` revisions. Python is
never executed. See [Migration change review](migration-change-review.md) for
supported calls and incomplete-coverage conditions.

## Credential change review

The explicit risk review compares recognized credential fingerprints between
verified visible file versions. An unchanged recognized value in an edited file
does not generate a new exposure signal. A changed key block or newly added
recognized value can generate one. When a predecessor cannot be established,
the current version remains an advisory exposure and coverage is incomplete.

The review reads at most 128 distinct blobs, 2 MiB per blob and 8 MiB in total.
Fingerprints remain in memory and are never included in the result. Malformed
key blocks, read failures and exhausted limits make coverage incomplete.
Pattern detection remains heuristic and can miss credentials.
