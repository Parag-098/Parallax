# Troubleshooting

## No history appears

1. Confirm the current workspace has a folder open. Virtual workspaces do not support file restoration.
2. Check **Parallax: Start Recording** and `parallax.recordingEnabled`.
3. Check whether the file matches `parallax.excludePatterns`, is binary/non-UTF-8, or exceeds the 10 MiB per-file limit.
4. Check whether the file changed while recording was stopped or before Parallax began observing it.
5. Review the VS Code Output panel for Parallax errors; do not post private source or history data publicly.

## A historical file is unavailable

History is text-only. The content may have been excluded, unsupported, omitted by bounded inventory, or missing/corrupt. Parallax reports unavailable content rather than substituting a plausible version. A full-workspace restore requires a complete baseline snapshot.

## Recording cannot start

Only one Parallax window records a workspace identity at a time. Stop recording in the other window and retry. If a process terminated abnormally, the stale same-host lock can be recovered when its owner is no longer running.

## Codex boundary observations stop updating

Confirm that `parallax.blackBoxAgentCaptureEnabled` is enabled for this machine, the workspace is trusted and has one local root, and the Codex hooks still exist in the user-level `hooks.json`. The setup command shows the exact Parallax storage directory. If a Parallax process crashed while reclaiming a stale agent-sidecar lock, a stale `agent-observations-v1.jsonl.lock` and its `.lock.reclaim` directory may remain together, preventing later recovery. Close every Parallax host and Codex session that can run those hooks, then remove only the abandoned `.lock.reclaim` directory; the next hook can reclaim the stale lock. Do not delete `agent-observations-v1.jsonl` if you want to preserve observations.

## Workspace roots changed

Multi-root histories are isolated by the root set. A changed set receives a new history identity; Parallax does not merge old and new stores automatically. Existing history remains under the prior identity.

## Extension Development Host tests

Run `npm ci`, `npm run build`, `npm test`, then `npm run test:integration`. The first Extension Host test run may download VS Code. A network or download failure is an environment problem; report the exact command and error separately from test assertion failures.

## Safe restoration

Review the generated diff before confirmation. Excluded files are left untouched; missing/corrupt content and conflicts block writes. A concurrent local process can still race a parent path between validation and filesystem replacement; see `KNOWN_LIMITATIONS.md`.
