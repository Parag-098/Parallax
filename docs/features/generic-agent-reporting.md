# Generic agent reporting

The generic reporter supports tools without a verified Parallax hook. It records explicit statements supplied by an operator or integration. A report can describe a task boundary or reference an observed file event. It does not establish that an agent authored an edit. Codex and Claude retain their separate provider-specific adapters.

## Usage

Build the extension with `npm run build`. Use the local history directory and workspace identity for the intended workspace, plus the same exclusion policy file used for CLI inspection. Keep these paths and files private. The request must be a regular UTF-8 JSON file of at most 4 KiB.

Example request for a task boundary

~~~json
{"agent":"Example Agent","taskId":"task-123","kind":"started"}
~~~

Allowed kinds are `started`, `completed`, `failed`, `interrupted` and `change-reported`. The last kind requires exact evidence from a visible recorded event

~~~json
{
  "agent":"Example Agent",
  "taskId":"task-123",
  "kind":"change-reported",
  "evidence":{"path":"src/example.ts","sessionId":"session-id","eventId":"event-id","sequence":3}
}
~~~

Preview the sanitized report first. Replace each placeholder with an absolute path or the workspace hash as appropriate.

~~~sh
node out/manage.js agent-report-preview --store <absolute-history-directory> --workspace <workspace-hash> --policy <absolute-policy-file> --request <absolute-request-file>
~~~

Review the output, then use the returned confirmation value for the same request and policy

~~~sh
node out/manage.js agent-report --store <absolute-history-directory> --workspace <workspace-hash> --policy <absolute-policy-file> --request <absolute-request-file> --confirm <confirmation>
~~~

An integration can invoke these commands after obtaining the operator's consent. Confirmation binds the sanitized report to the selected store and policy. A changed request or policy requires a new preview. The CLI cannot prove a human reviewed the preview. Repeated confirmed submissions create separate observations.

## Privacy and limits

Only the bounded agent label, workspace-scoped hash of the task ID, kind, observation timestamp and optional validated event reference are persisted. The reporter never accepts prompts, tool arguments, command output or arbitrary metadata. The task ID is limited to 128 ASCII letters, digits, underscores and hyphens. Agent labels are limited to 48 characters. Avoid sensitive labels even when they pass the heuristic credential detector.

Change reports must match an existing create, modify, delete or rename event in the selected workspace. Current exclusion rules are checked before publishing and must be checked again before displaying. Rename origins must also be visible. A report is an explicit statement, not direct observation of authorship or proof of causation.

The sidecar uses at most 2,000 fixed slots in `generic-agent-reports-v1` under the history directory. At capacity, a cooperating writer atomically replaces the oldest published slot by modification time under a bounded writer lock. The timestamp is an approximation of publication age. The selected record is validated and authorization is checked before replacement. Concurrent older writers can only link into empty slots. A corrupt selected record, changed directory or busy or abandoned lock stops publication. Close all hosts and integrations before manually inspecting an abandoned empty `.write-lock` directory. Keep a private backup before removing any stored reports.



## Verification

`test/genericAgentReports.test.ts` covers request validation, hashed correlation, policy and event checks, confirmation, concurrent publication, corrupt storage and the CLI boundary.
