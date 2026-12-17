# Agent integration review

The local adapters observe only explicitly enabled lifecycle boundaries. A boundary is evidence of a provider-reported session or task, and does not establish authorship of a file change. Use [generic agent reports](../features/generic-agent-reporting.md) for other agents. The reports remain explicitly unverified.

| Provider | Release assessment | Reference |
| --- | --- | --- |
| Codex | Verified with the installed CLI for stop, interruption and declined permission. Hook trust is controlled by Codex. | [Codex hooks](https://developers.openai.com/codex/hooks/) |
| Claude Code | Verified with the installed CLI for session start and end without an API request. | [Claude hooks](https://code.claude.com/docs/en/hooks) |
| GitHub Copilot CLI | Session hooks are documented. See the provider setup guide for the tested delivery scope. VS Code preview hooks and cloud sessions are outside this adapter's scope. | [Copilot hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference) |
| Cline | File hooks document task lifecycle events. Delivery requires a compatible installed Cline version. Runtime verification is recorded in the provider guide. | [Cline hook examples](https://github.com/cline/cline/blob/main/sdk/examples/hooks/README.md) |
| Cursor-compatible local agents | Hook surfaces differ by product version and surface. Check the provider guide before installing a snippet. Cloud agents are outside the local adapter scope. | [Agents Window hooks](https://cursor.com/docs/agent/hooks) |
| Roo Code | No supported user-configurable lifecycle hook contract was established in this review. Use explicit generic reports. | [Roo Code repository](https://github.com/RooCodeInc/Roo-Code) |
| Aider | The documented `--message` CLI can be wrapped in an explicitly reported task. The Python scripting interface is described as unsupported and unstable. No automatic adapter is claimed. | [Aider scripting](https://aider.chat/docs/scripting.html) |

Hook contracts can change. Review the provider configuration and disable the Parallax capture setting to stop recording. Parallax never installs provider hooks automatically. Provider payloads may contain prompts and paths, so adapters discard fields outside their allowlisted boundary records.
