# Debug session lifecycle observations

## Scope

An off-by-default machine setting enables local observations of VS Code debug session start and termination events in a trusted local workspace while Parallax is recording. The debug session must belong to an open workspace folder. Each boundary is associated with the active history session and a generated correlation ID. A missing boundary remains unknown.

## Privacy and compatibility

The separate versioned `black-box/debug-observations-v1.jsonl` sidecar stores only generated IDs, workspace and history-session identifiers, the boundary kind and observation time. It excludes debug names, configurations, adapter data, paths, variables, expressions, output and process identifiers. Older readers ignore the file. Retention is bounded to 1,000 observations and 4 MiB. This feature never launches or controls a debugger.

## Failure and acceptance

- Capture is disabled by default and requires trusted local recording context.
- Start and end notifications are recorded only while the matching context remains active. Shutdown or setting changes can leave an incomplete pair.
- Invalid records fail closed, and unavailable debug history leaves file history usable.
- The history command presents observed boundaries without inferring causation or test outcomes.
- Tests cover validation, bounded retention, storage and capture eligibility.
