# Parallax technical interview guide

## Two-minute overview

Parallax is a local-first VS Code extension for inspecting development history between Git commits. It records eligible text-file changes and public Git observations, then reconstructs earlier file states from verified content and an ordered event stream. Git remains the source of truth for shared version control.

The extension host owns recording, storage, validation and recovery. The React webview displays history and sends validated requests to the host. Optional verification, agent observations and local AI have separate controls. The [architecture guide](../ARCHITECTURE.md) describes the boundaries.

## Five-minute walkthrough

1. Open a disposable folder and review the recording exclusions in **Parallax: Get Started**.
2. Save a text file twice. Open **Parallax: Open Timeline** and inspect the earlier version.
3. Compare the versions and open a restore preview. Cancel to show that preview leaves the file unchanged.
4. Run `npm run demo:regression` in a source checkout to see a repeatable verification and selective recovery fixture. The [walkthrough](demos/regression-workflow.md) explains its limits.
5. Show the [native sidebar screenshots](../SHOWCASE.md) and discuss the remaining release gates in the [requirement matrix](REQUIREMENT_MATRIX.md).

## Questions worth discussing

### How does reconstruction stay trustworthy?

Events identify ordered observations and reference SHA-256 content. Snapshots accelerate reads. Reconstruction validates content and rejects missing or corrupt dependencies. Indexed reads and retention preserve the anchors needed for supported historical points. A baseline can be incomplete when limits or exclusions prevent a full inventory.

### What happens if a restore fails?

The user reviews a diff and confirms. The host rechecks current files and workspace identity, saves recovery endpoints, and writes a journal before applying a workspace plan. A failed operation attempts compensation. Interrupted work remains available for explicit journal recovery. Concurrent parent-directory swaps remain a documented filesystem risk.

### How does Parallax distinguish evidence from causation?

Verification records eligible-file fingerprints at endpoints. Optional notifications may reveal changes between matching endpoints, but notification silence cannot prove stability. Historical import bindings and rename matches are candidates within bounded analysis. Causal Rewind can test disposable candidates with the restricted Linux provider, subject to its isolation requirements and the reliability of the configured test.

### How are privacy and execution controlled?

Core history remains in local extension storage. Exclusions and heuristic secret detection reduce exposure. Verification executes a user-configured program after confirmation and inherits the host environment. Optional test reports retain hashed IDs and statuses. Local AI and agent hooks require separate opt-in controls. Review the [privacy guide](PRIVACY.md) for limitations.

### What are the tradeoffs?

Bounds protect responsiveness and limit memory use, so large or unsupported histories can produce incomplete results. Closed-store garbage collection requires a private quarantine and a separate purge confirmation. Older or independent writers can bypass the current lease. Hosted platform checks and manual assistive-technology review remain release gates.

## Code reading path

Start with `src/extension.ts`, then inspect `src/core/store.ts`, `src/core/reconstruct.ts`, `src/core/restore.ts` and the related tests in `test/`. Follow `src/core/changeImpactWorker.ts` into `semanticBindingHistory.ts` for bounded historical analysis. The [local inspection guide](LOCAL_INSPECTION.md) covers the CLI and read-only MCP server.
