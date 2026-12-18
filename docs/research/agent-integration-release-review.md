# Agent integration review

The local adapters observe only explicitly enabled lifecycle boundaries. A boundary is evidence of a provider-reported session or task, and does not establish authorship of a file change. Use [generic agent reports](../features/generic-agent-reporting.md) for other agents. The reports remain explicitly unverified.

| Provider | Release assessment | Reference |
| --- | --- | --- |
| Codex | Verified with the installed CLI for stop, interruption and declined permission. Hook trust is controlled by Codex. | [Codex hooks](https://developers.openai.com/codex/hooks/) |
| Claude Code | Verified with the installed CLI for session start and end without an API request. | [Claude hooks](https://code.claude.com/docs/en/hooks) |
| GitHub Copilot CLI | Windows CLI 1.0.105 session boundaries passed in an offline fixture using direct-executable hooks. VS Code preview hooks and cloud sessions are outside this adapter's scope. | [Copilot hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference) |
| Cline | File hooks document task lifecycle events. Delivery requires a compatible installed Cline version. Runtime verification is recorded in the provider guide. | [Cline hook examples](https://github.com/cline/cline/blob/main/sdk/examples/hooks/README.md) |
| Cursor-compatible local agents | Hook surfaces differ by product version and surface. Check the provider guide before installing a snippet. Cloud agents are outside the local adapter scope. | [Agents Window hooks](https://cursor.com/docs/agent/hooks) |
| Roo Code | The publisher announced the May 15, 2026 shutdown and archived the extension repository. No supported user-configurable lifecycle hook contract was established. Use explicit generic reports. | [Roo sunset notice](https://github.com/RooCodeInc/Roo-Code-Docs/blob/main/docs/sunset.md) |
| Aider | The documented `--message` CLI can be wrapped in an explicitly reported task. Notifications can invoke a custom command when a response is ready, which does not establish a task start or completion. The Python scripting interface is described as unsupported and unstable. No automatic task adapter is claimed. | [Aider scripting](https://aider.chat/docs/scripting.html), [Aider notifications](https://aider.chat/docs/usage/notifications.html) |

## Roo Code and Aider evaluation

The archived Roo extension has no maintained hook contract established by this review. Aider's notification command can run after an LLM response, but its documented interface does not supply a task identity or a matching start event. Treating it as task completion would overstate the evidence. A user-controlled wrapper around the documented CLI can submit explicit reports through the [generic reporter](../features/generic-agent-reporting.md) after operator consent. Parallax does not launch Aider or read prompts, transcripts, command output or credentials. No live provider delivery is claimed for either tool.

Hook contracts can change. Review the provider configuration and disable the Parallax capture setting to stop recording. Parallax never installs provider hooks automatically. Provider payloads may contain prompts and paths, so adapters discard fields outside their allowlisted boundary records.
