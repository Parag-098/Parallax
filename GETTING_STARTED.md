# Supported platforms

Windows, Linux and WSL2 are the release targets. macOS is outside the current release scope. See [release acceptance](RELEASE_ACCEPTANCE.md) for platform-specific limits.

# Get started with Parallax

Parallax records supported text-file and Git activity locally in VS Code. It complements Git. History is stored in VS Code extension storage for each workspace identity.

## Your first session

1. Open a trusted local folder in VS Code. Run **Parallax: Get Started** and choose **Recording Settings**. Review file exclusions before working with sensitive files. Recording is enabled by default.
2. Edit and save a text file. Open the Parallax activity bar and select History, or run **Parallax: Open Timeline** from the Command Palette.
3. Select a session and an event to inspect its details. Open a historical version read-only, or compare two points in the timeline.
4. Create a checkpoint for a useful state. Use **Parallax: Search History** to find it later.
5. To recover text, review the proposed diff and confirm only when it matches your intent. Guarded recovery may refuse conflicts, missing content or unsafe paths. Preserve your own backup before attempting a restore.

Use the recording controls in Get Started, or run **Parallax: Stop Recording** to stop the current recorder and **Parallax: Start Recording** to start it again. The settings control persists independently of this session action.

## Privacy and safety

- Source text can be stored in local history. Built-in exclusions and heuristic credential detection reduce exposure, but cannot identify every secret. Configure exclusions before opening a sensitive workspace.
- Recording covers eligible text files within bounded inventory limits. Binary files and arbitrary terminal, debugger and agent output are outside the core recording contract.
- Verification runs only after you choose and confirm a configured profile. A profile can execute code with your user permissions. Inspect its executable and arguments in User settings first.
- Optional agent capture and local AI have separate controls. Review their privacy implications before enabling them. The core extension requires no account or network connection.
- See [VS Code settings](https://code.visualstudio.com/docs/getstarted/settings) for User and Workspace settings scopes. For repository-specific privacy details, consult `docs/PRIVACY.md` in the source checkout.

## Install from a local VSIX

In VS Code, open Extensions, select the `…` menu and choose **Install from VSIX**. Select the trusted `.vsix` file and reload if prompted. Open a disposable folder to try the first-session steps.

For a source checkout, install the project dependencies with `npm install`, then run `npm run build`. Use the repository's documented packaging command when you need a local VSIX. See `docs/RELEASING.md` in the checkout for release checks.

## Exporting selected history

Stop recording in every window using the workspace. Run **Parallax: Export Selected File History Sessions**, select closed sessions, and review the paths, metadata and destination before confirming. The source remains unchanged. File-history exports exclude sidecars. See [file history archives](docs/features/file-history-archives.md) for CLI commands and limits.

## Deleting or restoring closed sessions

Stop recording in every window and close older Parallax hosts. Run **Parallax: Delete Closed History Sessions** to select sessions, choose a private backup outside the workspace and review the preview. Confirm to delete the selected metadata. Content blobs remain until separately collected. **Parallax: Restore Deleted History** previews restoration from the retained backup. Validated event-linked notes and completed, exactly linked verification runs can be included. The private backup may contain other verification metadata. Unsupported sidecars and indirect links are refused. See [closed-session deletion](docs/features/history-session-deletion.md) for limits and interrupted recovery.

## Troubleshooting

If no events appear, confirm the workspace is trusted, recording is enabled, and the file is eligible under the exclusion settings. Check the Extension Host log for errors. A changed set of workspace roots uses a separate history identity. Existing history remains in its original storage.

For a repeatable demonstration in a source checkout, follow `docs/demos/regression-workflow.md`. Run demonstrations in disposable directories.
