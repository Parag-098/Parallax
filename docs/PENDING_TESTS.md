# Pending test inventory

The `c54ad4c` [hosted run](https://github.com/Parag-098/Parallax/actions/runs/50242910619) reported 21 pending on Windows and 23 on Linux. Local Windows reported 23 because two symlink tests require privileges unavailable on this machine. Pending tests do not count as passes. See the [test matrix](../TEST_MATRIX.md).

| Tests | Reason and impact |
| --- | --- |
| Linux directory handles, pinned-directory swaps, private permissions, descriptor paths, and Linux maintenance | Linux-only mutation and safety checks. They pass on Linux. Other platforms exercise refusal or their native equivalents. |
| POSIX process-group escape and empty supervisor file list | POSIX-only checks. A deliberately detached process can escape a process group. |
| Windows native maintenance and workspace restore, lock retry, hook streaming, Job Object cancellation and descendant handling | Windows-only checks. They pass on Windows and remain pending on Linux. |
| Windows-to-WSL causal execution | Optional test requires an explicit distribution with delegated systemd isolation. The separate Windows Ubuntu run passed with `PARALLAX_TEST_WSL_CAUSAL_DISTRO=Ubuntu`. |
| Real Claude and Copilot CLI boundary delivery | Optional locally installed CLIs. Separate offline checks passed with the real providers, including Copilot CLI 1.0.105. CI does not assume these executables are installed. |

macOS is outside the current release scope. Symlink-dependent tests can also be pending on Windows when the host denies symlink creation. A pending test is not evidence of success on that host.
