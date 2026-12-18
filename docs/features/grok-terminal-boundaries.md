# Grok Build Terminal UI boundaries

The Terminal UI documents `SessionStart` and `SessionEnd` hooks and JSON inputs containing `hookEventName`, `sessionId` and `workspaceRoot`. The [hook reference](https://docs.grok.com/build/features/hooks) specifies a separate configuration and trust flow from the [Agents Window](https://docs.grok.com/build/agents-window/hooks). The Cursor Agents Window adapter remains separate.

## Scope and design

The opt-in setup command copies a reviewable project hook configuration for `.grok/hooks/`. The user chooses where to save it and handles Grok's project trust prompt. Parallax never modifies provider settings or trusts a project automatically. A local helper checks the current Parallax control and exact single trusted workspace root. It stores only the boundary kind, local observation time, generated ID and workspace-scoped hash of the provider session ID. Other input fields are discarded. Hooks return neutral output on failure and never run recorded commands.

The bounded session slot store retains an explicit provider identifier for each row. Terminal observations use a separate directory with a 2,000-slot retention limit. Older Cursor rows remain readable. Timeline labels and attribution windows keep their provider identity. Boundaries are provider reports and do not establish file authorship.

## Verification and limitations

Fixture tests cover payload validation, root and control checks, setup generation, privacy and mixed-provider storage. Real Terminal UI delivery remains unverified without the CLI. Disable Parallax agent capture and remove the project hook file to stop capture. Review any copied configuration before sharing it because it contains machine-specific paths.

An interrupted writer can leave a `.write-lock` directory containing an
`entry-*.tmp` file in `grok-terminal-session-boundaries-v1`. Close all Parallax
hosts and provider hooks using that store before inspecting or removing the
abandoned lock and its staged file. Preserve published numbered slots and back up
private records first. Writers refuse an existing lock.
