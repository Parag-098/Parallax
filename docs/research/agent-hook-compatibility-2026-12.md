> Historical research snapshot. See the [current integration review](agent-integration-release-review.md) for implemented and verified scopes.

# Agent hook compatibility inventory — 2026-12-15

Status: research snapshot. No agent adapter is implemented or claimed as supported by this inventory. Recheck provider documentation and versions before implementation or release; hook schemas and availability can change.

## Repository facts

- Parallax currently records VS Code task metadata and diagnostic severity counts through their public VS Code APIs. The task store reduces task definitions to an allowlisted category and omits names, commands, arguments, output, process IDs, paths, and file contents. See `src/extension.ts` and `src/core/taskActivity.ts`.
- The VS Code extension API reference describes APIs extensions use to contribute chat participants and tools. It does not document a general event stream for observing every other extension's agent turns or tool calls. Agent-specific hooks are the documented observation mechanism in the reviewed provider docs. Do not infer agent identity from OS process ancestry or from time overlap with file events.
- The extension declares VS Code engine `^1.85.0`. Copilot hooks in the VS Code documentation are marked preview; do not raise the minimum engine or claim support based only on the preview documentation.

## Candidate hook sources

| Source | Documented mechanism and useful boundaries | Trust, payload, and compatibility limits | Status here |
|---|---|---|---|
| OpenAI Codex | Local command hooks configured in Codex settings. `SessionStart`, `UserPromptSubmit`, `Stop`, and `SessionEnd` can describe session/turn boundaries. Hooks receive JSON through stdin. | Non-managed hooks must be reviewed and trusted against the current hook definition before they run. Prompt hooks include prompt text; tool hooks include tool input and result. The documented common input has no event timestamp, so a future adapter must record local observation time and label it accordingly. `transcript_path` points to a format the docs explicitly do not promise as a stable hook interface. Hook commands can block, rewrite, or continue agent work depending on event/output; an observer must return neutral output and must not change decisions. | Officially documented; not installed or runtime-tested by Parallax. Candidate for a fixture-backed first adapter. |
| Anthropic Claude Code | Local command hooks configured in Claude Code settings. Documented session, prompt, stop, and tool lifecycle events receive JSON through stdin. | `UserPromptSubmit` contains prompt content; `PostToolUse` contains tool input and response, which may contain source text or command output. Transcript files may lag in-memory turns. Hook failure/exit behavior varies by event. | Officially documented; not installed or runtime-tested by Parallax. Candidate after a provider-specific fixture and failure-semantics test. |
| GitHub Copilot shared harness (VS Code, Copilot CLI, Copilot app) | Command hooks receive JSON on stdin and define session, prompt, tool, subagent, compaction, and end events. The docs state that VS Code and Copilot CLI share the Copilot harness format. | VS Code's Agent Hooks experience is explicitly preview. Hook names select payload casing; surfaces and event availability differ. Repository hooks require a trusted working folder, while user/plugin/policy sources have distinct controls. Prompts, tool arguments/results, working directories, and other identifying fields may be present; discard them unless separately authorized. | Documented, but VS Code support remains preview and has not been exercised in Parallax's VS Code 1.150.0 host suite. Defer a support claim until stable-channel compatibility and host tests are established. |

The inventory covers these first-party documented sources only. It makes no claim about Cursor, Gemini CLI, Cline, Continue, Roo Code, arbitrary agent frameworks, remote agents, or cloud sessions.

## Safe capture contract for a future adapter

1. The user chooses and enables each provider adapter. Show the exact provider, hook events, local destination, fields retained, and how to disable it before installing any hook configuration. Do not silently edit provider settings or repository files. Provide a reviewable snippet and explicit rollback instructions.
2. Begin with lifecycle/turn boundaries only. Treat `SessionStart` and `SessionEnd` as session boundaries. Treat a user-prompt event and its matching stop event as a provider-reported turn window only after fixtures prove how duplicate delivery, continuation, interruption, and resume behave. Do not call a turn window a complete agent task unless the provider defines that boundary.
3. Keep only a local generated observation ID, adapter ID/version, event kind, observed timestamp, and a workspace-scoped opaque session correlation key. Link an observation to a Parallax session only when the local workspace is trusted, the root identity is verified, and the active Parallax session matches. Otherwise retain it as unlinked or drop it; never guess from process IDs or nearby file edits.
4. Drop prompt/response text, tool arguments/results, transcript paths, environment variables, raw working directories, commands, process IDs, model/account identifiers, and provider payload fields not explicitly allowlisted. Never read a provider transcript as a substitute for a documented hook field. Do not send hook data over the network.
5. Parse a bounded JSON stdin message with a provider-specific schema; reject malformed, oversized, stale, or mismatched workspace/session events. A capture hook must not deny, approve, or rewrite the agent operation. Hooks run synchronously on some provider paths and therefore add latency; keep processing bounded and test/document provider-specific timeouts and failure behavior rather than assuming fail-open semantics. Return the provider's documented neutral result.
6. Keep the adapter in a bounded versioned sidecar separate from schema-v1 history. Make capture default off, locally stored, removable, and safe when the adapter or Parallax is unavailable. Removing an adapter stops new capture and does not rewrite prior observations.
7. Test each provider independently with redacted synthetic stdin fixtures and a disposable real-provider session where available. A shared parser fixture does not prove that a provider emits that event, that the configured hook runs, or that another surface has the same schema.

### Initial implementation recommendation

Prototype one local command-hook provider at a time, beginning with Codex's documented lifecycle hooks. Keep Claude Code as the next candidate after independent fixture/runtime coverage. Defer VS Code Copilot hook support while it is preview and until a stable VS Code version is shown to provide the exact event path. The first vertical slice should capture session/turn boundaries only; tool-level observations and risk policy rules remain separate work.

This recommendation is a research result, not an implementation or compatibility promise. Existing extension task capture remains independent and continues to mean “VS Code task observed,” not “agent process identified.”

## Reproducible validation still required

- Add a synthetic fixture per provider containing a harmless prompt and tool payload sentinel, then assert the adapter emits only the allowlisted boundary metadata and does not persist any sentinel.
- Validate malformed JSON, oversized input, duplicate/reordered delivery, missing IDs, resume, interruption, and timeout/nonzero-hook behavior.
- In a disposable local session for each claimed provider/surface, confirm hook discovery and event delivery, then confirm the agent follows its ordinary permission flow unchanged.
- Verify opt-in setup and removal leave unrelated provider configuration untouched.
- Repeat Copilot validation in stable VS Code after the hook feature exits preview; test CLI separately rather than assuming cross-surface behavior.

At the time this inventory was completed, no provider runtime session or adapter fixture had been executed. Subsequent repository work added a fixture-backed Codex turn-boundary pilot and Windows Extension Host checks; these do not verify Codex hook discovery, trust, event delivery, timeout behavior, or permission non-interference. No provider runtime is claimed as supported.

## Official references

- [OpenAI Codex hooks](https://developers.openai.com/codex/hooks) — command-hook configuration, input fields, event behavior, and limitations.
- [Claude Code hooks reference](https://code.claude.com/docs/en/hooks) — hook event payloads, command hooks, matching, and exit behavior.
- [Configure agent hooks in Visual Studio Code](https://code.visualstudio.com/docs/agent-customization/hooks) — harness selection, setup, trust, preview status, and payload handling.
- [GitHub Copilot hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference) — Copilot event schemas and surface-specific behavior.
- [VS Code Extension API](https://code.visualstudio.com/api/references/vscode-api) — APIs available to extensions; reviewed as a source of extension-observable activity, not a universal agent observer.

## Claude documentation recheck, 2026-12-16

The [Claude Code hooks reference](https://code.claude.com/docs/en/hooks) documents session start/end and prompt/stop events. The documented prompt and stop examples include a session ID and sensitive content, and do not show a shared turn ID. Stop can occur during a continuation and does not cover every interruption. A future adapter needs a separately verified correlation contract. This environment has no `claude` executable on PATH, so runtime discovery and delivery were not tested. No Claude adapter is exposed as implemented.
