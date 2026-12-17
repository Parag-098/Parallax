# Feature: Event Capture and Recording

- **Status:** Partial. File/session capture, baseline inventory, and dynamic root lifecycle are implemented. A saved multi-root Extension Development Host test exercises root addition, removal, switching, last-root removal, watcher behavior, and workspace-history isolation.
- **Related architecture:** [Architecture — capture pipeline](../../ARCHITECTURE.md#5-capture-pipeline)

## Problem

Developers make many meaningful changes between Git commits. Parallax needs to capture supported workspace activity as durable, ordered history without overwhelming the extension with duplicate or noisy notifications.

## Goals

- Observe supported workspace and editor file activity.
- Record file creation, modification, deletion, rename, and save events.
- Associate events with a workspace and development session.
- Support explicit start/stop recording and configured automatic recording.
- Respect exclusion patterns and modification debounce settings.
- Preserve stable identities and deterministic ordering according to the existing event contract.

## Non-goals

- Recording binary-file contents.
- Capturing terminal commands, test executions, debugging, or AI prompts in the current baseline.
- Inferring developer intent from file activity.
- Recording every keystroke as a separate event.

## Functional requirements

1. Recording starts only when enabled by configuration or an explicit user command.
2. Stop recording prevents new supported activity from being added to the active recording session.
3. Events identify the event type, workspace/session context, timestamp, and stable identity according to the persisted schema.
4. Excluded paths are excluded consistently across all supported capture paths.
5. Modification notifications follow the configured debounce/coalescing behavior.
6. Duplicate or overlapping notifications do not silently corrupt the historical file state.
7. File operations that race with deletion, rename, or workspace closure fail safely.
8. Pending persistence work is handled according to a documented shutdown policy.
9. Adding or removing workspace folders reconfigures watchers and storage without restarting the window; events do not leak from removed roots into another workspace identity.
10. Event appends within a session are serialized. A content event advances the in-memory sequence and duplicate-suppression hash only after its append is durable. If an append reports failure, the recorder checks for the same event identity before assigning another sequence; unresolved durability blocks later event writes for that session.
11. A changed text document saved through VS Code's save API records one content-bearing `save` event; a matching watcher notification is deduplicated against that captured version.
12. After a workspace-root change, a queued text capture whose URI is no longer in any active local root is skipped before disk access and is never redirected to the retained root set's history. Pending operations for roots that remain active continue through the normal drain path.
13. Delete deduplication state is scoped to a recording session and workspace identity. Confirmed absent paths suppress delayed duplicate deletes until the file is observed present again; beginning a new session clears path hashes and delete markers before its baseline is built.

## Privacy and security

- Do not record secrets or arbitrary terminal output.
- Do not bypass exclusion rules in snapshot or Git integration code.
- Validate file paths and workspace boundaries before reading content.
- Use the default-on local credential heuristic before baseline hashing and event blob storage; skip a matched file's content entirely rather than persist a redacted reconstruction. Exclude `.npmrc` in the default path patterns and detect registry `:_authToken=` assignments even when the user customizes those patterns.

## Acceptance criteria

- [x] Creating, modifying, renaming, and deleting a text file while recording produces events that reconstruct the expected content-bearing and absent states in the Windows Extension Host integration.
- [x] Repeated writes of unchanged bytes do not create duplicate content events after the Extension Host test observes the corresponding watcher notification.
- [x] With a configured non-zero debounce interval, create followed by modify coalesces to one initial create event containing the latest bytes.
- [x] A delayed delete notification delivered after a file has been recreated must not append a false delete or make reconstruction report the file as absent; only a local path confirmed absent without following symlinks is recorded as deleted. A later duplicate delivered beyond the one-second queue window is suppressed from confirmed absent-path state. Non-file delete URIs retain their metadata-only behavior.
- [x] Stopping during a non-zero debounce drains the accepted pending create before `session-end`; subsequent file activity is not added to that stopped session.
- [x] Extension Host shutdown drains an accepted pending create. The integration runner verifies the content blob and later `session-end` after the host exits.
- [x] Core tests verify durable-event identity after post-append index maintenance failure and repair of a malformed tail before an absent append is reconciled.
- [x] Concurrent sequencer calls persist unique contiguous event positions.
- [x] Saving a modified text document through `TextDocument.save()` records one `save` event, links the prior content hash, suppresses the watcher duplicate, and reconstructs the saved bytes in the Extension Host.
- [x] A second VS Code Extension Host process using the same user-data directory can read the prior session-end, pending file event, and verified content blob after the first process exits.
- [x] A matching exclusion pattern prevents excluded text from entering baseline snapshots, watcher create/modify/delete capture, save capture, and rename history. Windows source and rc39 packaged Extension Host fixtures verify both rename directions, reject Git metadata for excluded nested, workspace-root, and out-of-workspace repositories, preserve allowed Git metadata in single- and multi-root workspaces, and confirm excluded content hashes and paths are absent. A unit test covers repository-root matching for subtree patterns and `**` at the workspace root.
- [x] Default-on, machine-scoped content secret detection checks baseline and live text before hashing or blob storage. Matching baseline content is omitted without persisting its path and marks both inventory and omission details incomplete; matching watcher and save content creates no content event. Standard npm registry `:_authToken=` assignments are detected, and `.npmrc` is excluded by default. When enabled, the detector also blocks credential-like current or target content in single-file restore, workspace restore, and interrupted-restore recovery before preview or history writes. Unit and Windows source/package Extension Host fixtures cover common assignments, placeholder-followed-by-secret, dollar-prefixed values, npm registry credentials, user-only opt-out, workspace override rejection, and restore guards. Detection remains heuristic and can miss or overmatch content.
- [x] Stopping recording drains accepted pending work, closes the active session, and prevents subsequent activity from entering it; the Extension Host probe then starts a new session.
- [x] Recording survives a VS Code restart without losing already-persisted history; a second Extension Host verifies the prior session end and content hash, then starts a new session.
- [x] Workspace root removal disposes its watchers, including removal of the last root; extension shutdown drains capture work and disposes task/workspace subscriptions and timers.
- [x] Event ordering remains deterministic for equal timestamps; a unit test holds the clock constant while concurrent events are appended and verifies contiguous sequence order.
- [x] A `.code-workspace` Extension Development Host test observes real folder-change events for root addition, removal, switching, and removal of the last root; it verifies added/retained roots capture and removed roots stop capturing.
- [x] Windows Extension Host tests inject reordered same-path notification batches: `delete/modify/create` while the file exists produces one latest-state modify, and `create/delete` after a real deletion produces one delete. Both recorded states reconstruct; an explicit duplicate after the one-second window and later watcher callbacks do not duplicate the delete.
- [x] When a queued capture becomes out-of-scope before the workspace transition drains, the content is neither read nor stored in the old or retained-root history. After removing all roots and reopening one, a real rename produces one persisted rename event, confirming the prior workspace's rename subscription was disposed.
- [x] A same-relative-path delete in a newly selected single-root workspace is not suppressed by dedupe state from the previous workspace. A stop/restart regression verifies that deleting, recreating while stopped, building a new present-state baseline, and deleting again produces the expected second-session delete and reconstruction.

## Test strategy

Unit-test event creation, identity, ordering, append-failure reconciliation, serialization, exclusion matching, debounce/coalescing, and session transitions. Extension Host integration uses temporary workspaces for create/modify/delete/rename sequences, reordered same-path notifications, late duplicate deletes, delete-state reset across workspace and recording-session boundaries, baseline/watcher/save/Git exclusion checks, stop and shutdown draining, restart persistence across two VS Code host processes, and root lifecycle. A removed-root pending capture must not cross a workspace identity boundary.

## Open questions

- What is the exact event ordering and sequence-number scope in the current schema?
- How should history be presented when a workspace root set changes? Current behavior preserves histories under root-set-specific workspace identities and does not automatically merge them.
- Which file-system events are deduplicated against document/save events?
- The built-in detector recognizes common credential formats, credential-named assignments, and npm registry auth-token lines; it is not a substitute for a dedicated secret scanner and can miss secrets or skip legitimate examples. `.npmrc` is excluded by default. Turning detection off preserves configured path exclusions but disables this content check.

## Remote WSL recording compatibility

On a Linux extension host connected through VS Code Remote WSL, recording accepts
WSL filesystem workspace URIs matching the host's `WSL_DISTRO_NAME`. Missing or
different distribution names fail closed. Baselines, saves, watcher changes and deletions
use the same native filesystem checks and exclusions as local recording. Other
remote providers remain outside this scope. Features with explicit local-only
checks retain those restrictions.

Workspace membership, URI authority, symlink checks and resolved path boundaries
are checked before reading. Unsupported URI providers fail closed. History remains
in the extension host's local storage and retains the existing event and hash formats.

## Capture file safety

Live capture and workspace inventories use bounded reads tied to the file and root identities. Linux also checks the open descriptor's canonical path. The text capture limit is 10 MiB. Portable pathname checks on other platforms retain a concurrent ancestor-swap limitation.
