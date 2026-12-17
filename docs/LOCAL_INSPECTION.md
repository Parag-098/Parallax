# Local inspection

Build with `npm run build`. The CLI and optional MCP server run with Node from the extension checkout or installed extension directory. They read an explicitly selected Parallax history directory and never start recorded commands.

Create a policy JSON file using the current workspace exclusion patterns. For a single root, use an empty `rootPrefixes` array. For multiple roots, provide the 12 character history prefixes for every selected root. Built-in exclusions for common credential and generated paths always apply. Update the policy when the workspace settings change; the standalone tools cannot read live VS Code settings.

```json
{
  "excludePatterns": ["**/private/**"],
  "rootPrefixes": []
}
```

Supply the absolute history directory, its 64 character workspace ID, and the absolute policy file path. The workspace ID is the directory name under Parallax's VS Code global storage directory. Use the ID for the selected workspace.

```powershell
node out/cli.js --store 'C:\path\to\history' --workspace '<workspace-id>' --policy 'C:\path\policy.json' sessions
node out/cli.js --store 'C:\path\to\history' --workspace '<workspace-id>' --policy 'C:\path\policy.json' events '{"sessionId":"<session-id>","limit":50}'
```

The second positional argument is a JSON object. Operations include `sessions`, `events`, `search`, `verification`, `memory`, `investigations`, `session-summary`, `preview`, `recovery-preview`, `compare-states`, `checkpoints`, `storage`, and `diagnostics`. For example, search accepts `{"sessionId":"...","query":"src/","limit":50}`; preview accepts `{"sessionId":"...","sequence":12,"path":"src/file.ts"}`. Preview verifies the stored content and returns its hash and byte count. It does not write a file.

`recovery-preview` compares two versions of one historical file in the same session. Supply `{"sessionId":"...","path":"src/file.ts","currentSequence":12,"targetSequence":5}`. The target must precede the current sequence. Both versions must be available, visible under the policy, and free of detected credential patterns. The response includes their hashes and byte counts, a change status, and aggregate hunk, added-line, and removed-line counts. It contains no source or patch text.

The current version in this operation is the selected historical version. The tool does not inspect the live workspace, select hunks, authorize a restore, or modify files. The extension's interactive recovery workflow performs a separate live preview and confirmation. The planner accepts up to 2 MiB per version and 256 hunks, with bounded worker time and memory. Cancellation terminates active reconstruction and planning workers.

~~~powershell
node out/cli.js --store 'C:\path\to\history' --workspace '<workspace-id>' --policy 'C:\path\policy.json' recovery-preview '{"sessionId":"<session-id>","path":"src/file.ts","currentSequence":12,"targetSequence":5}'
~~~

`investigations` returns up to 32 saved causal experiment summaries with run references, status, cleanup and execution counts. It accepts a `limit` from 1 to 32. Saved reports cannot authorize recovery.

`memory` returns user authored notes with currently available evidence. It accepts `limit` (1 to 100, default 20) and the returned `next` cursor as `before`. Notes with missing or excluded evidence are omitted and counted as unavailable; a page can be empty and still have a cursor. Note text is returned to the local caller, so only connect a trusted client. The caller can use the evidence reference with the other inspection operations.

Responses have `schemaVersion: 1`, `operation`, and `data`. A page may include `next`: pass it as `before` in the next request. Event and search pages scan at most the requested number of raw events, so an empty page can have a next cursor. Event sequence gaps can reveal that some positions exist even when their paths are excluded. Search matches paths only within each page. Session catalog completeness is reported separately.

To use MCP, configure a local client to launch `node` with arguments `out/mcp.js`, `--store`, the absolute history directory, `--workspace`, the workspace ID, `--policy`, and the absolute policy file. The server speaks UTF-8 JSON RPC over stdio, supports protocol version 2025-06-18, and advertises read-only tools with the same names and input fields. It accepts one tool call at a time and supports cancellation at storage boundaries. It has no network listener.

Preview reads at most 8 MiB for the initial baseline snapshot, 5,000 baseline files, 5,000 events from sequence 1, and 2 MiB of file content. Event files are limited to 32 MiB. Corrupt or incomplete evidence can cause a refusal. Snapshot reconstruction may require a valid retained anchor.

## Portable bundles

Create a selection JSON file containing an array of objects with `sessionId`, `sequence` and `path`. The bundle includes the selected file contents, so review the preview before exporting. The limits are 100 versions, 2 MiB per version, 16 MiB decoded content and 32 MiB serialized.

```powershell
node out/bundle.js preview --store 'C:\path\history' --workspace '<workspace-id>' --policy 'C:\path\policy.json' --selection 'C:\path\selection.json'
node out/bundle.js export --store 'C:\path\history' --workspace '<workspace-id>' --policy 'C:\path\policy.json' --selection 'C:\path\selection.json' --output 'C:\path\new-bundle.json' --confirm '<preview-digest>'
node out/bundle.js inspect --bundle 'C:\path\new-bundle.json' --policy 'C:\path\policy.json'
node out/bundle.js import --bundle 'C:\path\new-bundle.json' --policy 'C:\path\policy.json' --store 'C:\path\history' --output 'C:\path\staged-bundle.json' --confirm '<inspect-digest>'
```

Export and import create a new file at the specified absolute destination and refuse to overwrite an existing file or write inside the selected history directory. Select the actual history directory for `--store` on import. The policy is reread before publication; a change after that check can still race with the write. Output files use mode 0600 on POSIX; Windows permissions follow the destination directory's ACL. Import validates and stages the bundle for review. It does not insert history or restore workspace files. A digest confirms the bytes reviewed, not the identity of the sender. The receiving policy must permit the bundle paths and use the appropriate root prefixes.

Inspection of file content replays at most 5,000 events from the start, using only the initial baseline snapshot when present. It will refuse content carried through an excluded rename. If the original events or initial baseline are no longer available, a version may be unavailable even when the extension can reconstruct it from a later snapshot. A copy made outside the recorded history cannot be identified from path evidence alone.


Memory search accepts a literal `query` of up to 256 characters and a `category` from the categories in Development Memory. Evidence visibility is resolved before searching. The response may omit evidence beyond the bounded provenance budget.

`compare-states` accepts `{"before":{"sessionId":"...","sequence":2},"after":{"sessionId":"...","sequence":10}}`. Each sequence must be between 2 and 5,000 and have a complete original baseline and event prefix. `checkpoints` accepts a limit and cursor. `storage` and `diagnostics` return bounded local metadata.

Offline checkpoint creation is a separate explicit management command. It requires the recorder writer lease and creates checkpoint metadata for an existing sequence without rewriting events. Preview first, then supply its confirmation digest with the same arguments.

~~~powershell
node out/manage.js checkpoint-preview --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --session '<session-id>' --sequence 12 --name 'Working state'
node out/manage.js checkpoint-create --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --session '<session-id>' --sequence 12 --name 'Working state' --confirm '<preview-digest>'
~~~

MCP remains read-only. The management command refuses a busy recording lock.

## Knowledge and reproduction workflows

The read-only `knowledge` operation returns evidence-linked observations for a selected session or up to ten sessions when no session ID is supplied. It examines at most 5,000 event positions per session. Incomplete coverage is reported. The response contains metadata and references.

The sidebar's reproduction workflow previews selected visible historical versions, exports a validated bundle and can optionally open an editable issue draft. A user can supply a bounded log excerpt for heuristic redaction. Review the draft before sharing it. No upload or issue creation occurs.

The separate bundle CLI supports `workspace-preview` and `workspace-create` for materializing selected bundle files in a new directory. Consult the command help for arguments. The preview digest binds the bundle and destination, and creation refuses an existing destination. Files are checked before writing and a marker remains if creation fails. POSIX modes are restrictive, while Windows permissions inherit the parent ACL. A hostile process concurrently changing path components can still race pathname operations. Choose a private parent directory. Materialization does not install dependencies, execute code, or import the original event history.

## Offline file-history archives

The separate `out/historyArchive.js` CLI previews, exports, inspects and stages complete closed file-history sessions. It preserves original identities and requires a new isolated destination. It does not merge into active storage or include verification, agent, diagnostic or memory sidecars. See [file history archives](features/file-history-archives.md) for commands, limits and interruption handling.

## Historical working states

The read-only `working-states` operation returns the newest complete, exact passing endpoint per verification profile. It includes the run ID, verification time and endpoint fingerprint, plus the profile fingerprint and session ID when available. A `profileId` filter and a `limit` from 1 to 100 are optional. Likely credential values in profile names are omitted.

The operation reads recorded verification evidence only. `currentStateCompared` is always false. A later failure or live workspace change can make the historical endpoint unsuitable for the current workspace. Use the VS Code verification workflow to compare the live eligible-file manifest.

~~~powershell
node out/cli.js --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' working-states '{"profileId":"unit","limit":10}'
~~~

The MCP server exposes the same read-only tool and arguments.

## Reading historical content

The `historical-content` operation returns the text of one explicitly selected visible file version, its hash and its reference. The limit is 64 KiB of UTF-8 content. Excluded paths, likely credentials, missing or corrupt content, and incomplete lineage are refused. The CLI prints the source to stdout and MCP returns it to the connected client. Connect only a client trusted to receive that source. Credential detection is heuristic, and the policy file must reflect the current exclusions.

~~~powershell
node out/cli.js --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' historical-content '{"sessionId":"<session-id>","sequence":12,"path":"src/example.ts"}'
~~~

The `preview` operation remains available when only the hash and byte count are needed.

## Managed experiment copies

The read-only `experiments` operation lists verified catalog metadata for the selected workspace, including copy ID, source run, phase, fingerprint, creation time, status and a screened name when available. It accepts a `limit` from 1 to 32. It omits filesystem locations and workspace contents. Unavailable or foreign entries are counted without exposing their metadata. An absent catalog is left untouched.

~~~powershell
node out/cli.js --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' experiments '{"limit":10}'
~~~

The MCP tool provides the same view. The VS Code workflows can open, compare, archive and remove copies.

The local management CLI can also archive or restore a catalog entry. It changes the catalog metadata only. It does not delete, open or modify the experiment's files. Preview first, then provide the returned confirmation with the same store, workspace and experiment ID.

~~~powershell
node out/manage.js experiment-archive-preview --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --experiment '<copy-id>'
node out/manage.js experiment-archive --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --experiment '<copy-id>' --confirm '<preview-confirmation>'
node out/manage.js experiment-restore-preview --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --experiment '<copy-id>'
node out/manage.js experiment-restore --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --experiment '<copy-id>' --confirm '<preview-confirmation>'
~~~

The confirmation binds the catalog state, ownership token, container identity, store and requested action. The command checks it again while holding the catalog write lock. Changed, foreign, unavailable or already transitioned entries are refused. An interrupted write can leave a uniquely named temporary file in the catalog container. It does not block subsequent updates. Inspect abandoned files after closing all Parallax hosts before removing them. MCP exposes no mutation tool.

## Memory management

The separate management CLI can add an evidence-linked note or remove an explicitly identified note. Preview each operation and supply its confirmation digest to make the change. The request is a private JSON file containing `text`, `evidence`, and optionally `category` and `decision`. Event evidence uses `kind`, `sessionId`, `sequence` and `eventId`. Verification evidence uses `kind` and `runId`.

~~~powershell
node out/manage.js memory-add-preview --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --request '<draft.json>'
node out/manage.js memory-add --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --request '<draft.json>' --confirm '<preview-confirmation>'
node out/manage.js memory-remove-preview --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --id '<note-id>'
node out/manage.js memory-remove --store '<history>' --workspace '<workspace-id>' --policy '<policy.json>' --id '<note-id>' --confirm '<preview-confirmation>'
~~~

Adding requires currently available evidence. Removal checks the selected note again while holding the memory write lock. These commands change memory notes only. MCP remains read-only. The official MCP SDK interoperability test exercises negotiation, tool discovery, a successful read and invalid input over a real stdio process.

The read-only `storage-audit` tool reports conservative inventory results. Candidate hashes are advisory and cannot authorize deletion. See [content storage audit](features/content-storage-audit.md).
# MCP client interoperability check

The opt-in check uses the official Model Context Protocol TypeScript SDK client over stdio against the built Parallax server. It creates and removes a disposable history, checks session listing, visible events, search, invalid input, read-only annotations, and verifies the history bytes remain unchanged.

```sh
npm run build:extension
node scripts/mcp-sdk-acceptance.cjs
```

To use a separate SDK installation, install `@modelcontextprotocol/sdk@1.32.2` in a temporary directory and set `PARALLAX_MCP_SDK_ROOT` to that directory before running the check. The project also pins the SDK as a development dependency for its automated client test.
