# ADR 0005 — Fail-closed isolation for Causal Rewind experiments

- Status: Accepted. A Linux-only provider and structured Python unittest and pytest adapters are implemented with limited host support.
- Date: 2026-12-15
- Scope: Causal Rewind process execution and failure matching.

## Context and problem

The current verification runner starts a user-configured process with `shell: false`, bounds its runtime, and contains its process tree (Windows Job Object; POSIX process group). It still inherits the extension host's environment and the user's OS permissions. Causal Rewind can reconstruct a single-root endpoint into a temporary directory, but that directory is not an execution boundary. The current runner discards output, so a nonzero exit code cannot prove that a selected failure recurred.

Experiments execute project code and commands. A useful design must prevent that code from writing to the active workspace, reading unrelated personal files or inherited secrets, or reaching a network unless the user has explicitly chosen a provider and policy. It must also distinguish a repeated target failure from a different process failure without persisting raw output.

## Decision

1. Causal Rewind may launch a process only through a platform isolation provider that reports and verifies the capabilities required by the investigation. The launch-blocking contract covers an experiment-only writable filesystem with an enforced disk quota, an explicit read-only runtime/toolchain view, an empty or allowlisted environment, network disabled by default, a wall-clock limit per experiment, a child-process count limit, a configured maximum total experiment count, a configured concurrency limit, and complete child-process cancellation. The initial implementation must use concurrency one. A temporary directory and process-tree containment alone do not satisfy this contract. Memory-limit enforcement is reported separately; if unavailable, the confirmation must disclose that resource and require explicit user acceptance before launch.
2. The provider must stage a verified workspace copy. It must reject symlinks or aliases that escape the staged root. It must never mount the active workspace writable. If a disk quota, per-run wall-clock limit, process count limit, experiment-count budget, concurrency limit, or any other required capability is absent or cannot be verified, preflight returns an unsupported/isolation-failed result and starts no command.
3. Providers are platform-specific and optional. The first implementation may support only platforms with a tested provider. Unsupported OS versions or missing host facilities fail closed; there is no fallback to the ordinary verification runner. Windows AppContainer, Linux namespace-based tools, and macOS application sandboxing have different launch and availability constraints; this ADR does not claim any provider is implemented or universally available.
4. The ordinary Verification Recorder remains unchanged. Its current direct-executable runner is not an experiment provider and must not be reused for causal runs.
5. Do not capture or persist raw stdout/stderr, hash raw output, inherit arbitrary environment variables, or execute setup/recorded terminal commands by default. A future failure-signature adapter must produce bounded, validated structured fields (for example a test identity and failure category) from a user-approved test protocol. Free-form messages, paths, and values are excluded unless a separate privacy review approves a narrowly scoped field. A process exit code by itself is only a process outcome; it is insufficient to establish that the selected failure recurred and cannot authorize minimization.
6. Keep schema-v1 events, verification-v1 records, and endpoint-link records unchanged. When experiment execution is implemented, use a separate bounded, versioned sidecar for experiment provenance and structured signatures. Older Parallax versions must ignore it. Do not add the sidecar until its schema, retention, partial-write behavior, and compatibility tests exist.

The Linux provider and Python unittest adapter have passed synthetic integration checks on an unprivileged Ubuntu WSL host with existing delegated cgroup facilities. The feature remains Partial. The adapter is cooperative and shares an interpreter with project tests, so hostile tests can forge its result. A test ID and failure category cannot distinguish separate assertions within the same test. Unsupported hosts fail closed.

Remote WSL can use the same provider in its Linux workspace extension host. VS Code exposes native file URIs there, so eligibility also requires the WSL remote identity and distribution environment. Explicit remote URIs must match that distribution. The provider still verifies its isolation facilities on launch. Other remote extension hosts remain unsupported.

The experiment workflow returns bounded observations to the running extension. The versioned durable experiment sidecar, retention and crash recovery described in decision 6 remain planned.

## Data flow and ownership

```text
Verification records + endpoint links
        -> reconstruct and verify endpoint manifests
        -> experiment planner (change units, budgets, candidate fingerprint)
        -> platform provider (stage copy, enforce declared capabilities)
        -> approved profile adapter (structured outcome only)
        -> bounded experiment sidecar (future, versioned)
```

History/reconstruction owns source endpoint provenance. The planner owns candidate-set identity and budgets. A provider owns filesystem, environment, network, and process isolation. A profile adapter owns command identity and conversion of supported test results into a safe failure signature. The extension host validates provider claims and persists only approved structured result fields.

## Alternatives considered

- **Reuse the temp materializer and current verification runner:** rejected. The runner inherits user permissions and secrets, the directory is not a sandbox, and output is discarded.
- **Treat exit code as a failure signature:** rejected for causal matching. Equal nonzero codes do not imply equal failures.
- **Capture output and persist a digest:** rejected. Hashing does not prevent dictionary matching or reveal of low-entropy secret/output values, and output is not needed for a structured test adapter.
- **Require Docker for every platform:** rejected as a baseline. It is not built into the extension host, adds daemon/image setup and mount policy, and does not provide one uniform security contract across installations. A future explicit provider may use a container runtime if it proves the same contract.
- **Implement one cross-platform native sandbox:** rejected. OS facilities and availability differ; a single unverified abstraction would overstate the protection.

## Resource limits and privacy/security implications

The planner enforces a maximum total experiment count and concurrency; the first implementation is serial. The provider enforces a per-run wall-clock timeout, an isolated writable-disk quota, child-process count, and process-tree shutdown. If the provider cannot enforce any of these mandatory limits, the run is refused. The provider reports whether it can enforce a memory ceiling; if not, the confirmation identifies memory as unbounded and the user must explicitly accept before starting.

No project code runs during materialization. A provider must not expose home directories, credential stores, VS Code storage, unrelated workspaces, or host secrets to the child. Network is denied by default. Environment configuration is an explicit allowlist with values supplied at run time and never persisted. Any inability to enforce these boundaries is a hard preflight failure. The user must approve the exact profile, isolation provider, resource budget, and experiment before launch.

Platform research supports a provider model rather than a portable claim. Windows 11 documents [Experimental_CreateProcessInSandbox](https://learn.microsoft.com/en-us/windows/win32/secauthz/createprocessinsandbox), which supports AppContainer filesystem/network policies, but the API is explicitly experimental, dynamically loaded from `processmodel.dll`, takes a FlatBuffer specification, and has no documented disk or memory quota field. It is a candidate provider mechanism, not an adopted or tested implementation. The older [AppContainer launch API](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer) also requires process attributes and explicit resource ACLs. [Linux bubblewrap](https://github.com/containers/bubblewrap) depends on namespace facilities that may be unavailable or disabled, and its maintainers state that the arguments define the actual security model. [Apple App Sandbox](https://developer.apple.com/documentation/security/app-sandbox) is an application entitlement model, not a generic VS Code extension API for launching arbitrary commands.

The 2026-12-15 Windows provider review also evaluated [Windows Sandbox configuration](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file) and its [CLI](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-cli), which is documented starting with Windows 11 version 24H2. These expose networking, mapped-folder, memory, start/exec/stop controls, but the documented configuration does not establish a disk quota or child-process cap. The CLI's `exec` returns an exit code and currently has no process I/O. The experimental AppContainer API accepts an explicit environment block, but a null block inherits the caller environment and handle inheritance is unsupported. [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) can enforce active-process limits and process-tree shutdown, but do not provide a storage quota or sandbox boundary on their own. No candidate currently proves the complete launch contract. The detailed comparison and next evidence gates are recorded in [Experiment Provider Evaluation](../../research/experiment-provider-evaluation-2026-12.md).

## Compatibility, migration, and rollback

There is no data migration in this decision. Existing verification records and history links stay byte-compatible. Causal execution additionally requires matching recorded profile fingerprints and the exact supported unittest or [pytest configuration](../../features/causal-pytest.md). A future experiment sidecar is additive and versioned; older releases ignore it. Rolling back an implementation does not alter event history.

## Consequences and next work

- Implement and test a capability-reporting provider for one supported OS before adding minimization. It must enforce per-run wall time, disk quota, child-process count, cancellation, and isolation; unsupported mandatory limits block launch.
- Choose a structured failure-signature source with no raw output persistence and test same-failure, different-failure, malformed-result, timeout, cancellation, and flaky-result cases.
- Define experiment sidecar retention and crash recovery before writing records.
- Cross-platform support, network-dependent tests, large dependency trees, and memory ceilings that the host cannot enforce remain explicit limitations; the user must see that gap before confirming and it must not be silently approximated. Process-count enforcement is mandatory and blocks launch if unavailable.
- The provider evaluation does not prove that a suitable Windows implementation is impossible. It establishes only that the reviewed and currently tested interfaces are insufficient as a launch-ready provider. Reopen implementation when a quota-backed writable volume and a bounded structured-result channel can be verified together with isolation, process limits, timeout, and cancellation.
