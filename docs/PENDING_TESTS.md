# Pending test inventory

The accepted Windows run had 8 pending tests and WSL had 13. These tests remain enabled on their supported platforms or when the optional runtime is explicitly selected. Pending results do not count as passes.

| Tests | Reason and impact |
| --- | --- |
| Linux descriptor paths and empty supervisor file list | Linux-only checks. They passed on WSL. |
| Confirmed garbage collection, quarantine restore and purge, and directory-swap regressions | Linux-only mutation checks using pinned directory handles. Other platforms verify preview and refusal. Linux results are recorded in the current CI run. |
| Manual task directory-swap and pinned-list regressions | Linux-only handle-relative checks. Other platforms retain the documented path-based limitation. |
| Private note storage and escaped POSIX process group | POSIX-only checks. They passed on WSL. A deliberately detached process can escape a POSIX process group. |
| Linked verification files and symlinked schema | Windows skipped when symlink creation was denied. Both passed on WSL. Windows pathname race limits remain documented. |
| Windows transient lock creation denial and owned lock release | Windows-only regression tests. Both passed on Windows. |
| Windows hook UTF-8 streaming | Windows-only bridge test. Passed on Windows. |
| Detached descendant after Windows verification root exits | Windows-only Job Object test. Passed on Windows. |
| Windows controller startup failure and cancellation during initialization | Windows-only Job Object tests. Both passed on Windows. |
| Orphaned process filtering and nested Windows descendants | Windows-only process tests. Both passed on Windows. |
| Windows job cancellation, timeout and unresponsive controller | Windows-only Job Object tests. All three passed on Windows. |
| Real Claude CLI boundaries | Optional executable required. The separate real CLI run passed 6 tests. |
| Real Copilot CLI boundaries | Optional executable required. The offline attempt loaded hooks without delivering records. This remains an external verification gap. |

The Linux-only and Windows-only tests do not indicate failures on the other platform. The Copilot delivery gap remains open for provider acceptance. macOS is outside the current release scope.
