# Codex offline hook exercise

This opt-in exercise tests the generated Parallax Codex hooks against an installed local Codex CLI. It uses a disposable home, Codex configuration, workspace and sidecar. The model endpoint is a synthetic HTTP server bound to IPv4 loopback. It emits a fixed Responses stream without tools. The exercise trusts only the three hooks it generated in the disposable home and deletes the temporary directory on exit.

Build the extension with `npm run build:extension`, then supply the absolute path to a trusted native Codex executable.

```text
node scripts/codex-hook-offline.cjs <absolute-codex-binary> --run
node scripts/codex-hook-offline.cjs <absolute-codex-binary> --run interrupt
node scripts/codex-hook-offline.cjs <absolute-codex-binary> --run permission
```

The script does not use the user's Codex home, API keys or configuration. It supplies a minimal environment, disables update checks, web search, apps, plugins and analytics, and configures both proxy environment variants to a loopback server that rejects all requests except the mock Responses endpoint. Local self-tests verify HTTP and CONNECT rejection. This is application-level isolation. It does not enforce an operating-system firewall against a process that ignores proxy settings. Run in an independently network-isolated environment if hard egress enforcement is required. The selected binary must be trusted.

The exercise exits nonzero unless the mock turn completes, both lifecycle hooks complete, and the real Parallax helper persists both observation kinds with matching hashed identifiers and allowlisted fields. A helper preflight checks that the same helper and synthetic configuration work independently of Codex. The interrupt scenario holds a loopback response open and sends the real app-server turn/interrupt request. It requires an interrupted turn and a completed Interrupt hook with matching hashed attribution. The permission scenario emits a synthetic exec_command request requiring escalation. The app-server must request approval, the client declines, and the command item must finish with declined status. Start and stop hooks must still complete. Other tool types, permission choices, CLI versions and operating systems remain unverified.

## Observed result

On Windows with Codex CLI 0.169.0, the exercise passed with one loopback request and zero denied proxy requests. Codex discovered and trusted all three generated hooks. UserPromptSubmit and Stop completed and stored a matching turn-started and turn-ended pair. Attribution and allowlisted-field privacy checks passed. Earlier runs timed out because Windows hook execution did not supply the expected Node executable on PATH. The generated Windows command now uses the absolute Node path resolved during setup and launches it with redirected UTF-8 input through .NET. The helper also bounds and completes JSON input without waiting for pipe closure. No packet-level egress measurement was performed. The interrupt and permission-decline scenarios also passed on Windows with Codex 0.169.0. The interrupt hook completed and persisted an interrupted end state. The escalation request reached the client, was declined, and the command item reported declined status. Both scenarios preserved matching hashed attribution and allowlisted fields, with zero denied proxy requests. The permission scenario uses a synthetic command-tool request, which the client declines before execution. Approval, persistent permission decisions, and successful tool execution remain unverified.

The generated Windows hook wrapper reads raw UTF-8 incrementally, limits input to 32 KiB, and stops at a complete JSON object within 1.5 seconds. Malformed, oversized and timed-out input returns a neutral result. Windows wrapper regression tests cover Unicode, oversized, trailing and incomplete input.
