# Pending test inventory

The `0b46968` hosted Windows run reported 20 pending and Linux reported 21 pending. Pending tests do not count as passes. The subsequent harness-only revision adds cleanup tests. See [the hosted run](https://github.com/Parag-098/Parallax/actions/runs/50225517918) and [test matrix](../TEST_MATRIX.md).

| Tests | Reason and impact |
| --- | --- |
| Linux directory handles, pinned-directory swaps, private permissions, descriptor paths, and Linux maintenance | Linux-only mutation and safety checks. They pass on Linux. Other platforms exercise refusal or their native equivalents. |
| POSIX process-group escape and empty supervisor file list | POSIX-only checks. A deliberately detached process can escape a process group. |
| Windows native maintenance and workspace restore, lock retry, hook streaming, Job Object cancellation and descendant handling | Windows-only checks. They pass on Windows and remain pending on Linux. |
| Real Claude and Copilot CLI boundary delivery | Optional locally installed CLIs. Separate offline checks passed with the real providers, including Copilot CLI 1.0.105. CI does not assume these executables are installed. |

macOS is outside the current release scope. Symlink-dependent tests can also be pending on Windows when the host denies symlink creation. A pending test is not evidence of success on that host.
