# Cline task hooks

Cline documents task start, resume, cancellation and completion hooks. The VS Code hook factory discovers executable extensionless files on Unix and explicit .ps1 files on Windows. See the [Cline hook reference](https://github.com/cline/cline/blob/main/.clinerules/hooks/README.md) and [hook factory](https://github.com/cline/cline/blob/main/apps/vscode/src/core/hooks/hook-factory.ts).

Parallax's opt-in helper checks the exact single workspace root and a fresh local authorization control. It retains a workspace-scoped hash of the task ID, boundary kind, observation time and generated ID. Prompt text, user IDs, tool arguments, output and workspace paths are omitted. The helper always returns a neutral cancel=false response. Boundaries reflect Cline reports and do not establish file authorship or verification success.

The setup command presents file contents for manual review. Save each file under the workspace's .clinerules/hooks directory using the indicated filename. Enable hooks in Cline's feature settings. On Unix, make the files executable. Review existing hooks before replacing anything. Remove the files and disable Parallax capture to stop recording. Hooks require a local Node executable. Workspace hooks can be shared by Git, so keep machine-specific paths private.

Reports use a bounded 2,000-slot store in cline-task-boundaries-v1. Compaction and garbage collection coordinate its writer lock and preserve validated slot bytes. An abandoned .write-lock requires closing all writers before manual inspection and removal.

## Windows runtime verification

Cline 4.1.30 on VS Code 1.150.0 delivered TaskStart, TaskComplete and TaskCancel through the generated PowerShell hooks. The test uses a disposable VS Code profile, a temporary Cline data directory, a trusted temporary workspace and a loopback OpenAI-compatible mock. It checks task correlation and the exact persisted field allowlist. It redirects the Windows Documents lookup and blocks non-loopback Node socket connections in the isolated extension host. The temporary Cline bundle exposes its existing cancel controller method for the test because the public API has no cancel method. The source hook files remain unchanged.

The [Cline SDK hook adapter](https://github.com/cline/cline/blob/main/apps/vscode/src/sdk/hooks-adapter.ts) explicitly defers TaskResume in this version. Resume delivery, Unix hosts, other Cline versions and real provider models remain unverified. Cline 4 also requires its own trusted-workspace entry before a task can start. The test creates that entry only in its temporary data directory.

To reproduce, compile the extension with `npm run build:extension`, then supply the absolute paths of Code.exe and the [Open VSX Cline 4.1.30 VSIX](https://open-vsx.org/api/saoudrizwan/claude-dev/4.1.30/file/saoudrizwan.claude-dev-4.1.30.vsix) in `PARALLAX_VSCODE_EXECUTABLE` and `PARALLAX_CLINE_VSIX`. Run `node scripts/cline-boundary-acceptance.cjs` on Windows. The script verifies the pinned SHA-256 `73f3977fff0746239c4d1084d25168e78b7d9777cff014c726e8cece2b9bec87` before extracting the VSIX into temporary storage. It closes the isolated host and removes the temporary files. It does not install into the user's extension directory.
