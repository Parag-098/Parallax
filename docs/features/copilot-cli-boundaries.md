# Copilot CLI session boundaries

**Status** · Implemented and verified with unit tests and an offline Windows Copilot CLI session.

The opt-in adapter accepts GitHub Copilot CLI camel-case `sessionStart` and `sessionEnd` hook inputs. It stores only a workspace-scoped hash of the session ID, a local observation timestamp, the boundary kind and generated identity. A resumed session can produce another start boundary. End boundaries do not establish that a task succeeded or that the agent authored any file changes.

The user reviews a generated version 1 user-level hook configuration and installs it under the Copilot CLI hooks directory. The configuration uses direct executable and argument fields. Parallax never edits Copilot settings. The extension's machine-scoped agent capture setting, workspace trust, exact local root and fresh control file must authorize each write. The helper returns neutral JSON on failure. Prompts, tool data, paths, reasons, timestamps from the provider and raw session IDs are omitted. Subagent inputs are rejected.

The helper uses the installed Node executable and Parallax's `out/copilotHook.js`. Restart Copilot after changing its hook configuration. Remove the user-level hook file to disable it in Copilot, and disable Parallax agent capture to revoke write authorization immediately.

Boundary storage uses a bounded set of 2,000 slots under the history directory. Oldest slots are replaced under a maintenance lock after validation. An abandoned maintenance lock fails closed and requires all writers to be stopped before manual recovery. Provider session IDs are hashed with the workspace identity.

The [GitHub hook reference](https://docs.github.com/en/copilot/reference/hooks-reference#hook-event-input-payloads) defines the camel-case payloads and [CLI setup guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/use-hooks) describes user-level configuration. Windows Copilot CLI 1.0.105 delivered both boundaries through the generated direct-executable hooks in an offline loopback fixture. An earlier shell-based fixture did not deliver boundaries. The optional `PARALLAX_COPILOT_TEST_CLI` test repeats the real CLI check using a disposable local provider and no GitHub credentials.
