# Independent Review

- Change/PR: CORE-003 opt-in snapshot host benchmark
- Reviewer: Independent follow-up reviewer
- Review date: 2026-12-15
- Scope inspected: Benchmark launcher, VS Code host test, manifest fixture and command guard, package script, TypeScript outputs, and resource research notes.
- Validation performed after fixes: `npm run compile-tests` passed. `npx mocha out/test/verification.test.js --timeout 10000 --exit` passed with 33 tests and one platform-specific pending test. The implementer reported a successful Windows benchmark run.

## Findings

### [MEDIUM] The benchmark can load a missing or stale extension build

- Status: Resolved on follow-up review.

- File/line: `package.json` in `benchmark:snapshot-host` and `main`, `tsconfig.test.json`, `test/integration/runSnapshotBenchmark.ts` in `extensionDevelopmentPath`
- Evidence: The command compiles tests into `out/src`, while the development extension points at `out/extension.js` and activates on startup. A clean checkout lacks that build and an existing build may be stale.
- Impact: The host can report activation errors or run unrelated old extension code during measurement, affecting the baseline and reproducibility.
- Recommended correction: Build the extension before launching the host or use a minimal dedicated test extension. Document whether extension activation contributes to the baseline.
- Follow-up evidence: The benchmark script builds the extension first. The host explicitly activates it with recording disabled before publishing its PID and establishing the baseline.

### [MEDIUM] PID publication and startup failure handling can compromise the monitor

- Status: Resolved on follow-up review.

- File/line: `test/integration/runSnapshotBenchmark.ts` in the PID polling and cleanup, `test/integration/snapshotBenchmarkHost.ts` in PID publication
- Evidence: The host creates the PID file before its contents are fully written. The launcher accepts its first read as the PID. A startup timeout or monitor failure can enter cleanup while the `runTests` host is still running.
- Impact: The monitor can target an invalid or incorrect process, or the host can continue using a profile the launcher is removing.
- Recommended correction: Publish the PID atomically and validate it before starting the monitor. Bound host lifetime and ensure the launched host is stopped before deleting its profile on startup or monitor failure.
- Follow-up evidence: The host publishes its PID by rename. Windows uses the existing Job Object controller and requires a confirmed empty job before cleanup. Linux terminates and checks the process group, with a forced shutdown after the grace period. The launcher retains the temporary directory when shutdown cannot be confirmed. Monitor startup and host execution have timeouts.
- Additional follow-up evidence: The shared controller handles asynchronous input pipe errors before its initial write. Benchmark and verification callers record the failure and request shutdown. Verification waits for the controller shutdown outcome.

### [LOW] Research notes describe the old interactive call path as current

- Status: Resolved on follow-up review.

- File/line: `docs/research/snapshot-reconstruction-resource-review-2026-12.md:9`, `docs/research/snapshot-reconstruction-resource-review-2026-12.md:13`
- Evidence: These paragraphs say the historical document provider parses on the Extension Host. Later text describes the worker implementation.
- Impact: Readers may attribute direct caller measurements to the current interactive path.
- Recommended correction: Label the direct path as the baseline and identify the remaining direct callers. Describe the external OS monitor alongside the Node high water measurement.
- Follow-up evidence: The research notes identify the former direct path, the current worker path, and the external high water monitor.

## Questions

- A focused simulation of an asynchronous controller input pipe failure would provide additional regression coverage. Existing verification tests cover controller startup failure, cancellation, timeout, and forced shutdown.

## What was not verified

- I did not independently execute the full VS Code benchmark or verify its output on Windows or Linux. The implementer reported a successful Windows run.
- macOS external peak monitoring is explicitly unsupported. Linux requires a VS Code environment with a working display.

## Verdict

**APPROVE WITH NON-BLOCKING FOLLOW-UPS**

## Rationale

The synthetic manifest uses fixed-width sorted keys and the schema-v1 fingerprint, and the host verifies the requested content. The separate OS monitor can observe process high water during synchronous parsing, while the heartbeat measures host scheduling delay. The revised launcher builds and activates the extension, publishes the PID atomically, and confirms process scope shutdown before removing temporary files. The reported Windows run and focused verification tests passed.
