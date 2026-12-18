# Causal experiments with pytest

Status: partial. This extension supports one explicit Python pytest node ID on the existing Linux and Remote WSL provider. It shares the isolation, consent, endpoint verification, budgets and cleanup rules in [Causal Rewind](causal-rewind.md).

## Scope and design

The selected verification profile must run `/usr/bin/python3 -m pytest path/to/test_file.py::test_name` or a class-qualified node ID from the workspace root. A single parameter ID may contain 1–32 ASCII letters, digits, underscores, periods or hyphens in brackets. Recognized credential patterns are refused. Paths and identifiers are bounded and validated. Command flags, arbitrary runners and subprocess-based test workflows are outside scope. Pytest must already be available to the system interpreter in isolated mode. Parallax does not install packages or use a workspace virtual environment. Third-party plugin autoload is disabled and configured addopts are cleared. Local conftest files may still run inside the sandbox.

The supervisor passes the validated framework and node ID to a sandboxed adapter. The adapter requires exactly one matching test and a complete successful setup and teardown. It distinguishes assertion failures from other test-call errors and hashes the exception type and last workspace traceback location. Collection failures, skips, expected failures, mismatched node IDs and incomplete runs are inconclusive for minimization. Raw output and exception messages are discarded. Existing unittest profiles and persisted results remain readable.

## Acceptance and limits

Tests must cover profile and path validation, selection, outcomes, signature stability, missing pytest, collection and fixture failures, and compatibility with unittest. The existing sandbox retains its resource and network controls. Project code shares the interpreter and can falsify results; the result is advisory. The adapter does not establish causation or support Windows-native execution. A changed failure location can prevent matching even when the underlying defect is the same.

No new network, telemetry, or credential access is introduced. Only bounded outcome metadata is returned to the extension.
