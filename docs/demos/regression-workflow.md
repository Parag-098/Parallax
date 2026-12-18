# Regression investigation and recovery demo

Build the extension and run the workflow from the repository root.

~~~sh
npm run build:extension
node scripts/regression-workflow.cjs
~~~

The script creates a fresh temporary workspace and history store, then runs a real Node test against a working implementation. It records an explicitly reported manual agent task with start and end checkpoint references, introduces two file changes, and runs the same test again. Parallax links both executions to their recorded workspace endpoints and builds a regression investigation from the history. The script then adds an unrelated edit to one of the changed files, previews a selective recovery, writes a recovery journal, applies the confirmed preview, and runs the test again. Assertions check that the test passes, the later edit survives, and the journal is cleared. The temporary fixture is removed on completion or failure.

The default workflow reports the files that changed between the verified endpoints. Those observations alone do not establish which changes caused the failure. The script selects both observed changes for the demonstration. The extension provides the interactive preview and confirmation for real workspaces.

## Optional isolated causal experiment

On a supported Linux host with an explicitly delegated cgroup v2 directory, run

~~~sh
node scripts/regression-workflow.cjs --experiment --cgroup /sys/fs/cgroup/DELEGATED_GROUP
~~~

Replace the example path with the delegated directory. The provider requires an unprivileged user, trusted system Python and Bubblewrap at their supported system paths, usable user namespaces, and a delegated cgroup with writable memory and pids controls and cgroup kill support. The provider also checks its isolation requirements on each launch. The demo uses a Python unittest fixture and the matching configured verification profile.

The experiment probes isolation and tests disposable historical candidates within the provider limits. The Python fixture first records a single-change failure and its repair, then introduces interacting changes that pass individually and fail together, plus an unrelated change. The investigation must select the latest passing endpoint from this non-monotonic history. A completed one-minimal result supplies the change IDs used by recovery. Assertions verify that both interacting changes are selected and the unrelated endpoint change survives. If isolation is unavailable, cleanup is incomplete, or minimization cannot establish the result within its budget, the script exits with an error and does not apply recovery. There is no ordinary-process fallback for the experiment. The normal verification runs still execute the demo's own test fixture through the configured verification runner.

The result establishes a one-minimal set for this test and these endpoints. Other tests, environments, or change granularities can produce different results. The optional mode requires Linux and is not exercised by the default cross-platform run.

## Recorded verification

On 2026-12-18, the Linux x86-64 WSL fixture ran inside a temporary delegated systemd service as an unprivileged user. Its verification sequence was passed, failed, passed, failed, passed. The investigation selected the latest passing endpoint after the transient single-change failure. The real provider completed 18 experiment calls and returned a one-minimal result. Recovery preserved the unrelated endpoint change and the later edit, and cleared the journal. The agent boundary was explicitly recorded as a manual task. This run covers the API workflow in the temporary fixture; interactive VS Code selection and confirmation remain separate acceptance checks.
