# Experiment Provider Evaluation — 2026-12-15

- **Status:** Research checkpoint; no execution provider selected or implemented.
- **Scope:** Determine whether a Windows provider can satisfy the launch-blocking EXP / Causal Rewind contract without weakening the accepted fail-closed policy.
- **Decision:** No candidate is ready to run project code. Keep causal execution unavailable. Do not fall back to the Verification Recorder runner.

## Required launch contract

Before Parallax can start project code for an experiment, a provider must verify an experiment-only writable workspace, no writable access to the active workspace, a read-only runtime/toolchain view, an explicit environment allowlist, default-deny network, a per-run wall-clock bound, a disk-usage bound, an active-process bound, total experiment and concurrency budgets, and complete cancellation. A separate approved adapter must return a bounded structured result that distinguishes the selected failure from unrelated process failures. Missing or unverifiable mandatory capabilities block launch.

## Candidate evaluation

| Candidate | Supported controls in current documentation | Blocking gaps for Parallax |
|---|---|---|
| Windows Sandbox configuration and CLI | Windows Sandbox configuration can disable networking, map host folders with read-only or writable access, and set a memory amount. Starting with Windows 11 version 24H2, the CLI can start, execute a command, and stop a sandbox. | The documented configuration has no disk quota or child-process limit. The CLI's `exec` returns an exit code and currently has no process I/O. A writable host mapping is persistent host storage, so it would need a separately bounded backing store and a narrowly scoped result channel. The command-result path is not a structured failure-signature adapter. |
| Experimental `CreateProcessInSandbox` AppContainer API | The API documents AppContainer file-system policies and network isolation; it is dynamically loaded from `processmodel.dll` and uses an experimental sandbox specification. The caller can provide an explicit Unicode environment block. | If the environment block is null, the child inherits the caller's environment. Handle inheritance is unsupported, so a pipe-based result channel cannot be assumed. Experimental API stability is unsuitable as an assumed baseline. The documented specification does not establish a disk-usage quota or a complete process-count/runtime policy for this workflow. No tested integration or safe structured-result transport exists. |
| Windows Job Object around a process | Windows documents active-process limits and kill-on-job-close behavior, which can support process-count enforcement and cancellation for processes assigned to the job. | A Job Object is not a filesystem quota or security boundary. It does not by itself keep a process from reading host files or using inherited environment and network access. No experiment provider composes it with the other required controls yet. |

The documentation does not prove that no lower-level Windows implementation is possible. It shows that none of these candidates, as currently specified and tested in Parallax, satisfies the whole launch contract. In particular, a process-count limit and a directory size check after execution are not substitutes for an enforced disk quota.

## Workspace staging direction

Use the existing verified endpoint materializer as the source for any future experiment copy: reconstruct from persisted history, verify the linked manifest and content hashes, validate paths and exclusions, and write a bounded fresh tree. Start with full copies. Reflinks or shared writable layers would add platform-specific aliasing and copy-on-write behavior that has not been measured or tested. The materializer is only a staging primitive; its temporary directory is not an execution sandbox.

## Next evidence required

1. Select a concrete supported host configuration and demonstrate that all mandatory capabilities are enforced before a command starts.
2. Prove disk exhaustion stays inside a quota-backed experiment volume and leaves the active workspace unchanged.
3. Prove process-count overflow, timeout, cancellation, provider crash, and host shutdown terminate all experiment processes.
4. Demonstrate a bounded structured-result channel that does not persist raw output and cannot be confused with an arbitrary nonzero exit.
5. Run end-to-end hostile fixture tests, including symlinks, path aliases, attempted active-workspace writes, network access, environment leakage, cleanup failure, and repeated/corrupt result records.

Until this evidence exists, EXP-001 and CAUSAL-002 remain Planned and no experiment command is exposed.

## Sources

- [Windows Sandbox CLI](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-cli) — available starting with Windows 11 version 24H2; start/exec/stop/share operations; `exec` returns an exit code and currently has no process I/O.
- [Windows Sandbox configuration](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file) — documented network, mapped-folder, and memory controls.
- [Create Process in Sandbox APIs](https://learn.microsoft.com/en-us/windows/win32/secauthz/createprocessinsandbox) — experimental AppContainer API, environment-block inheritance rules, no handle inheritance, and documented file/network policy fields.
- [Job Object basic limits](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_limit_information) — active-process and process/job time controls.
- [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) — process association and containment semantics.
