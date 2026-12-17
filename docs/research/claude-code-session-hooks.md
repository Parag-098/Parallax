# Claude Code session boundaries

Claude Code v2.1.351 delivered `SessionStart` and `SessionEnd` to command hooks on Windows in an isolated `--init-only` run. The official [hook reference](https://code.claude.com/docs/en/hooks) documents the common session ID and working directory, the start source, and the end reason. The [settings reference](https://code.claude.com/docs/en/settings) describes hook configuration and precedence.

These observations describe session boundaries. They do not establish individual model turns, tool actions, or causal responsibility for file changes. Resuming a session may produce additional boundaries with the same session key.

## Setup and privacy

Use **Parallax: Copy Claude Code Hook Setup** in a trusted, local, single-root workspace. Review the modal and merge the copied JSON into the desired Claude Code settings file. Parallax does not modify Claude configuration. Enable **Parallax: Black Box Agent Capture Enabled** to authorize capture while the matching workspace is open. Remove the two hooks and disable capture to stop. **Parallax: Show Claude Code Session Boundaries** displays the newest 100 observations.

The hook checks the exact workspace root and a fresh local authorization control. Only a workspace-scoped hash of the provider session ID, observation ID, boundary kind, timestamp, adapter and workspace identity are stored. Hook input is bounded to 32 KiB. Transcript paths, prompts, responses, commands, environment values and other input fields are discarded. Local storage is capped at 2,000 observations. At capacity, a cooperating writer replaces the oldest published slot by modification time under a bounded maintenance lock. This is an approximation of publication age. Each slot is published atomically, and older writers can only link to empty slots. The replacement rechecks authorization and file identity. The hook always returns neutral output.

Invalid records, unsafe directories, or a busy or abandoned maintenance lock fail closed. If a crash leaves the empty `.claude-boundary-maintenance.lock` directory, disable capture, close all Parallax hosts and stop Claude sessions before removing that confirmed abandoned empty directory. An interrupted temporary write may leave a private temporary file in the Parallax storage directory. Keep a private backup before moving the live boundary directory for manual inspection. Concurrent hostile pathname changes remain a limitation.

## Verification

The optional integration test runs the actual CLI with isolated home and configuration, nonessential traffic disabled, a localhost-only API base URL, and no credentials. The `--init-only` command exercises both hooks without a model request. Set `PARALLAX_CLAUDE_TEST_CLI` to the absolute executable path and run `npm run compile-tests` followed by `npx mocha out/test/claudeHook.test.js --timeout 40000 --exit`. The standard suite also tests payload minimization, workspace attribution and capture authorization. CLI validation was performed with version 2.1.351 on Windows. Other CLI versions and operating systems have not been independently verified.
