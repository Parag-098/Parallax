# Feature: Experiments and Parallel Workspaces

- Status: Partial
- Related features: [Causal Rewind](causal-rewind.md), [Safe Workspace Recovery](safe-workspace-recovery.md)

## Scope

Parallax can create named independent local copies of a selected, verified historical endpoint for manual development. The user chooses a verification record and endpoint, names the experiment and opens the resulting copy explicitly. Copies do not change the active workspace or run commands. A managed copy can be edited in its own VS Code window.

These manual copies are ordinary directories with the current user's permissions. They have no execution isolation. The separate Linux provider used by Causal Rewind has its own launch requirements and never runs a command in a manual workspace.

## Explicit Codex launch

From the trusted local source workspace, choose **Manage Experiment Workspaces**,
select an active copy and choose **Launch Codex in copy**. Select the native
Codex executable, enter a task and review the executable, copy path and task
before confirming. The launch uses the documented
[Codex CLI exec interface](https://developers.openai.com/codex/cli/reference/)
with an explicit working directory, requested workspace-write sandbox and
ephemeral session. Codex uses the user's configuration and rules. The copy need not be a
Git repository. No shell command string is constructed.

Codex may send source and the task to its model provider. Authentication and
provider access are the user's responsibility. The task may appear in process
arguments and terminal output is visible in the terminal. Sandbox enforcement
depends on the installed Codex version and platform. The managed copy is an
ordinary directory and does not provide a security boundary. Close the terminal
to stop the run. No changes are merged automatically. Parallax does not capture
the output or infer authorship. The user must review changes before merging.

The launch validates the selected executable and copy again after confirmation.
Executable publisher identity and actual provider delivery require user
verification. The focused tests check argument construction and rejection
behavior without invoking a model.

## Explicit Claude Code launch

From the trusted local source workspace, select an active copy in **Manage
Experiment Workspaces** and choose **Launch Claude Code in copy**. Select the
native Claude Code executable, enter a single-line task and review the copy
path, executable and task before confirming. The terminal starts the
[documented Claude Code CLI](https://code.claude.com/docs/en/cli-reference) in
the copy with `--permission-mode default` and `--no-chrome`. The task is passed
as a literal argument. Native Unix installations may link to a version-named
executable. Shell wrappers and `.cmd` launchers are unsupported.

Claude Code may send the task and source to its provider, save its own session
history, and run configured hooks and tools under applicable permissions and
policies. The task may be visible in process arguments. The copy has the
current user's filesystem permissions and provides no security isolation.
Close the terminal to stop the session. Parallax does not capture output or
merge changes automatically. The executable and copy are rechecked after
confirmation. The focused tests verify argument construction and rejection
without invoking a provider. A Claude Code installation was unavailable in the
validation environment, so actual provider delivery remains unverified.

## Lifecycle

The extension stores up to eight copies under its global storage directory. Each copy has a versioned ownership marker and a separate record with the source workspace, verification run, endpoint fingerprint, creation time, and original file references. Source materialization requires a complete single-root endpoint, verified content, visible provenance, and current exclusion and credential checks. The initial copy is verified against the endpoint manifest. A marker reserves its own filename.

Listing and opening require a matching ownership record. Opening a folder inside managed storage must disable recording, including when its marker has been edited. Copies are never automatically merged, executed, or initialized as Git repositories. The source repository is left unchanged.

From the source workspace, **Parallax: Manage Experiment Workspaces** compares visible file hashes with the creation endpoint. Select up to 32 changes to preview a merge into the source workspace. Historical base content must have verified provenance, experiment files are rechecked against the reviewed hashes, and the existing three-way planner preserves disjoint source edits. Conflicts stop the merge. Applying requires confirmation and a durable recovery journal. Run verification explicitly after merging. A changed experiment or source file requires a new preview.

Cleanup first previews the current file count, byte count, and added, modified, and removed files. The confirmation is bound to the current tree and ownership token. A change after preview requires a new preview. Cleanup moves the managed container aside, checks the preview again, and removes only the owned copy. Interrupted deletion can be inspected and retried while its marker and record remain intact.

## Limits and failure behavior

The initial materializer limits a copy to 5,000 files, 10 MiB per file, and 64 MiB total. Cleanup inspection permits up to 10,000 files, 10,000 directories, and 128 MiB of file contents. Symbolic links, hard-linked files, path aliases, oversized trees, invalid markers, and missing ownership records block managed cleanup. Users can inspect such copies manually. A stale storage lock requires manual inspection before removal. The manager uses a filesystem lock to serialize mutations across extension hosts.

Filesystem checks reduce accidental deletion and path escape. A process with the same user's filesystem permissions can still race filesystem operations. Manual copies may contain sensitive source already present in history and are stored locally until removed. Comparison lists the first 200 visible changes and reports total counts. The current merge supports UTF-8 text up to 2 MiB per file and 16 MiB per plan. Large trees, links and unsupported files can prevent comparison. Copies can be archived and restored. Pair comparison reports bounded line and package.json dependency changes, latest verification outcomes and durations, and any recorded diagnostic samples. Diagnostic samples may describe a different state. The dedicated sidebar lab supports management and comparisons. Configured performance profiles compare the latest matching recorded verification durations, with current-copy state and repeatability unconfirmed. Creation budgets are configurable below built-in limits. Automated agent execution remains open.

## Validation

Tests cover independent copies, exact source content, naming, visible comparisons, changed-file revalidation, source exclusions, invalid IDs and markers, changed cleanup previews, and symbolic-link refusal. The test suite exercises the lifecycle against temporary history and verification stores. Interactive merge and separate-window verification still require manual validation.
