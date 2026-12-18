# Codex tool observations

## Scope

An optional Codex `PostToolUse` hook records that a supported tool reported an output. Both the existing agent capture setting and a separate machine-scoped tool setting must be enabled. The user copies and trusts the updated hook configuration. Existing boundary-only configurations continue to work.

Enable **Parallax: Black Box Agent Capture Enabled** and **Parallax: Black Box Codex Tool Capture Enabled**, then run **Parallax: Copy Codex Hook Setup** and review the copied fragment in Codex. Merge the `PostToolUse` entry into the user-level configuration and review its trust state with `/hooks`. Disable either setting to stop writes. The hook may still be invoked until the user removes it from Codex. It uses a five-second timeout and can add latency to tool completion.

## Privacy and compatibility

The local versioned sidecar stores a generated observation ID, workspace identity, hashed session/turn/tool-use identifiers, observation time and an allowlisted category of shell, edit, MCP or other. Tool names, arguments, responses, commands, paths, environment and prompts are omitted. The helper reads bounded input transiently and returns a neutral result. No raw payload is written. Existing agent boundary records and settings remain compatible. The sidecar is capped at 1,000 observations and 4 MiB.

The unified timeline displays matching time-window observations as workspace observations. Their timing does not establish a link to a Parallax session or file change. The [Codex hook reference](https://learn.chatgpt.com/docs/hooks) describes the provider contract.

## Failure and acceptance

Only trusted single-root local workspaces with fresh authorization can write. Disabled, stale, malformed, oversized or mismatched input is ignored. Duplicate tool-use identifiers are suppressed. Unsupported hooks and missing IDs produce no observation. An observed post-hook does not establish success, file authorship or complete tool coverage. Tests cover parsing, redaction, authorization, duplicates, retention and storage validation. Hook delivery must be verified separately for each Codex version and platform.

The 32 KiB input cap includes the provider's tool response, so larger responses are omitted. Some Codex execution paths may omit post hooks. The Windows Codex CLI 0.169.0 offline exercise discovered and trusted the hook, but local execution policy blocked the synthetic shell command before a post hook was delivered. Real post-hook delivery remains unverified in this environment. The opt-in `tool` scenario in `scripts/codex-hook-offline.cjs` checks delivery where local policy permits the synthetic command.
