# Feature: CLI, MCP, and Bug Packages

- Status: Partial. Read-only CLI and stdio MCP inspection and portable bundle staging are implemented.
- Related architecture: [Authorized product expansion](../../ARCHITECTURE.md#16-authorized-product-expansion-target-not-implementation).

## Problem

Developers and local tools need supported ways to inspect Parallax evidence without relying on the webview, and may need a minimal reproducible local package for collaboration.

## Goals

- Provide a CLI for bounded local history, search, verification, and recovery-preview operations.
- Provide an optional local MCP interface with read-only defaults.
- Export/import versioned reproduction bundles that include only explicitly selected, reconstructable evidence.

## Non-goals

- A network-hosted service, account requirement, remote sync, or automatic upload.
- Silent workspace mutation from a CLI/MCP call.
- Exporting secrets, excluded content, or an unbounded complete workspace by default.

## User workflow

The user chooses a workspace/store and runs a read-only command or connects a local tool. A mutation request produces a dry-run preview and requires explicit confirmation. Export lists included metadata/content and exclusions before writing.

## Data and integration changes

CLI output is stable, versioned JSON/text with bounded paging. MCP tools validate schemas and workspace IDs. Bundles use a manifest with format version, hashes, size limits, provenance, and included event/content references.

## Privacy and security

Local-only by default. Validate paths and archive members; reject traversal, symlink entries, oversized files, duplicate conflicting names, and hash mismatches. MCP cannot execute recorded commands. Do not export raw terminal/agent data by default.

## Failure behavior

Unknown format versions, corrupt blobs, insufficient permissions, limit overflow, cancellation, or invalid tool input fail explicitly. Partial import never becomes a trusted history without verification.

## Acceptance criteria

- [ ] CLI reads the same local store and returns stable session/history pages.
- [ ] MCP read operations are bounded and validate every field; mutation is disabled unless explicitly approved.
- [ ] Export/import preserve hashes and provenance and reject malicious archives.
- [ ] Secret/exclusion scans run before export and disclose omissions.
- [ ] The interface works offline and does not change history merely by reading it.

## Test strategy

Golden CLI outputs, protocol schema tests, path-traversal/archive-fuzz fixtures, interrupted export/import, corrupt blobs, and end-to-end local-store interoperability.

## Rollout and compatibility

Version each CLI output and bundle format. Never reinterpret event schemas in a bundle. Older clients must reject unknown write formats safely.

## Open questions

- Should MCP ship in the extension bundle or as an optional local executable?
- What user authorization mechanism is available to local MCP clients?
- What is the smallest useful, privacy-safe reproduction bundle?

## Read-only local inspection slice

The first CLI and optional stdio MCP server share a versioned inspection API. The operator explicitly supplies the absolute history directory, workspace identity, and a policy file containing current exclusion patterns and workspace root prefixes. The reader also applies conservative built-in exclusions. There is no workspace discovery or network listener. The operator must update the policy when workspace settings change.

Supported operations list sessions, page event metadata, search paths within an event page, list verification outcomes, and preview the hash of one historical file. Responses omit source text, command output, arbitrary event metadata, and paths excluded by the policy. Renames are omitted if either endpoint is excluded. Pages have a maximum of 100 entries and use exclusive cursors; an empty search page can still have a next cursor. The preview reads and verifies the selected content and returns only its hash and byte count. All operations open history read only.

The `recovery-preview` operation compares a later and an earlier historical version of one path in the same session. Both reads enforce the current policy and credential checks. The bounded selective planner returns hashes, byte counts, and aggregate hunk and line counts without returning a patch or source text. The operation never reads the live workspace or writes files. It provides planning information only, and the extension requires a separate live preview and confirmation before recovery.

The MCP server uses newline delimited UTF-8 JSON RPC over stdio, negotiates protocol version 2025-06-18, and exposes only the same inspection operations. Input messages are bounded to 64 KiB and only one tool call runs at a time. Cancellation notifications stop work at cooperative boundaries and terminate an active preview worker. A bounded file read already in progress may finish before cancellation takes effect.

The read-only `memory` operation pages user authored notes and resolves each event or verification reference against the selected workspace and current policy. Missing or excluded evidence is counted without returning the note text. The local client receives the text of notes with available evidence; the operator should trust that client. Pages contain at most 100 candidates and may have a next cursor even if every candidate was unavailable.

Event cursors and visible event sequence numbers can reveal gaps or the position of excluded events. They do not reveal excluded paths or contents. The preview limits the initial baseline snapshot to 8 MiB and 5,000 files, replays at most 5,000 events from sequence 1, and reads at most 2 MiB of file content. It refuses content carried across an excluded rename. Later snapshots cannot establish rename provenance, so retained histories without the original event prefix may be unavailable. It fails if the required history exceeds these bounds. Event files are limited to 32 MiB. The inspection CLI and MCP tools do not write files or execute commands. Bundle staging uses a separate CLI.

## Independent Python SDK acceptance

The official Python MCP SDK 1.26.0 was tested on Windows with Python 3.11.9
and Node.js 24.16.0. The client negotiated the 2025-06-18 protocol, checked all
18 read-only tool annotations, read visible fixture content, checked excluded
paths and invalid arguments, and verified that the history directory remained
byte-for-byte unchanged. This is a local interoperability test. The SDK is
installed only in a temporary environment and is not a production dependency.

The same focused harness passed on Ubuntu under WSL 2 with Linux Node.js
24.16.0 and Python 3.14.4. The built JavaScript and harness were copied into a
fresh `/tmp` directory, with runtime dependencies and SDK installed there.
Node's Linux archive was checked against the published SHA-256 sums. The
client negotiated protocol 2025-06-18, verified all 18 read-only annotations,
queried populated sessions, events, search and historical content, rejected
excluded paths and invalid arguments, and compared the history file hashes
before and after. The temporary directory was removed and checked absent.
WSL reported a systemd user-session startup warning without affecting the test.
This checks Linux stdio interoperability within WSL using the same compiled
JavaScript; it does not exercise a native Linux VS Code host.

From the repository root, build the extension and run the harness in an
isolated environment. The following PowerShell commands use a unique temporary
directory.

```powershell
npm run build:extension
$venv = Join-Path ([IO.Path]::GetTempPath()) ("parallax-mcp-" + [guid]::NewGuid().ToString('N'))
py -3.11 -m venv $venv
& (Join-Path $venv 'Scripts\python.exe') -m pip install mcp==1.26.0
& (Join-Path $venv 'Scripts\python.exe') scripts/mcp-python-sdk-acceptance.py
```

The harness creates and removes a synthetic history fixture. Remove the
temporary virtual environment after use. The SDK source is available at
[modelcontextprotocol/python-sdk](https://github.com/modelcontextprotocol/python-sdk).

## Portable reproduction bundle design

The bundle contains only explicitly selected historical file versions. A canonical UTF-8 JSON document records the format version, source workspace ID, session, sequence, path, SHA-256 and base64 encoded original UTF-8 bytes. It contains no commands, environment values, arbitrary event metadata, or unselected files. A selection is limited to 100 versions, 2 MiB per version and 16 MiB of decoded content in total; the serialized bundle is limited to 32 MiB.

The user first previews the selected paths and hashes. Export recomputes the bundle and requires the preview digest before creating a new output file. Excluded paths, likely credentials, missing evidence, invalid paths, or exceeded limits stop the whole export. Import first validates the version, canonical encoding, paths, duplicate references, content hashes, exclusions, and credential heuristics. It stages a validated copy only at an explicitly selected new destination; it never restores files or changes history. The digest identifies the reviewed bytes and is not a signature or proof of source authenticity.

## Workspace materialization and issue drafts

Bundle workspace preview and creation validate selected files and require a digest for a new destination. They do not run a project or restore the original history. A failure can leave a marked incomplete directory for inspection. Windows ACLs are inherited and concurrent pathname changes remain a limitation. The extension can open an editable issue draft after an explicit export. Supplied log excerpts undergo bounded heuristic redaction and require human review before sharing. No automatic upload is supported.
