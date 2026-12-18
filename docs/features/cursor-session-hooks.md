# Cursor session boundaries

**Status** · Implemented against the documented hook contract, runtime delivery unverified.

The Cursor hook reference documents `sessionStart` and `sessionEnd` command hooks, a common `hook_event_name` and `workspace_roots`, and a `session_id` identifying the composer conversation. The [current reference](https://cursor.com/docs/hooks) redirects to the Grok Build Agents Window documentation. The session hooks are fire-and-forget. An empty JSON object is the neutral response. Cloud agents do not support these session hooks.

The adapter accepts one exact authorized local workspace root and stores only a workspace-scoped session hash, observation ID, kind, timestamp and adapter identity. It discards model, email, transcript, prompt and other fields. A session boundary does not prove file authorship or represent an individual turn. Capture requires an enabled fresh Parallax control. The helper always returns an empty object, including on errors.

At 2,000 slots, a cooperating writer replaces the oldest publication-time slot under the bounded `.write-lock` shared with storage maintenance. The selected record and authorization are rechecked. A busy or abandoned lock fails closed. Close all Parallax hosts and Cursor sessions before inspecting an abandoned empty `cursor-session-boundaries-v1/.write-lock` directory. Back up private records before any manual archive operation.

An interrupted writer may leave an `entry-*.tmp` file inside the abandoned
lock. After all writers are closed and private records are backed up, inspect
and remove only that abandoned lock and its staging file. Preserve numbered slots.

## Integration

Build `src/cursorHook.ts` as `out/cursorHook.js`. The setup helper `cursorHookSetupSnippet(extensionPath, configPath)` returns version 1 Cursor hook JSON. The extension must present the snippet for manual review and use a `cursor-hook-config-v1.json` containing schemaVersion 1, adapter `cursor`, workspaceId and rootPathHash. Use the same trusted local single-root consent and fresh control lifecycle as the existing Claude hook. The helper generates shell-quoted commands for the current platform. Users merge the two hooks into their user-level Cursor configuration. Parallax should never modify that configuration automatically.

The local machine had no Cursor executable or CLI available. The tests use documented-schema fixtures and exercise the actual helper, consent checks, minimization, concurrent retention and neutral output. They do not establish Cursor delivery. Verify the hook in a supported installed Cursor release before claiming runtime compatibility. Cursor may use a different shell or payload on other versions.
