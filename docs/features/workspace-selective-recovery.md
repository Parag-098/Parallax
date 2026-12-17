# Selective recovery across files

The planner in `src/core/workspaceSelectiveRecovery.ts` compares a selected failing endpoint with a desired working endpoint and the current text of each selected file. It can carry disjoint current edits forward while applying the selected changes. It reports conflicts for overlapping edits, ambiguous repeated context, and incompatible changes to file existence. A file created or removed by the selected change can be recovered when the current endpoint permits it.

## Contract

The caller supplies canonical relative paths and the three text values. An undefined value represents an absent file. The planner accepts up to 32 paths, 2 MiB per text value and 16 MiB of input text in total. It limits line count and diff work, rejects credential-like content, and returns a preview and fingerprint for each ready change. A conflict blocks application of the entire plan. Selecting a smaller set requires a fresh preview.

The application helper requires the reviewed fingerprint and rechecks every affected current file before calling the existing rollback capable restore operation. It refuses symlink paths and unsupported text. The caller must enforce current workspace identity and exclusions, obtain explicit user confirmation, and persist the pre-state and restore journal before calling the helper. The helper does not establish that a change caused a failure.

This is a textual merge. It does not infer renames, resolve semantic conflicts, or support binary files. Repeated lines and edits near a selected change can require manual resolution even when a person could merge them. The filesystem checks inherit the existing restore layer's documented concurrent directory swap limitation.

## Verification

`test/workspaceSelectiveRecovery.test.ts` covers multiple files, preserved later edits, overlapping and repeated context, creation and deletion, bounds and credential checks, preview changes, cancellation and live conflicts. Product integration and end-to-end recovery verification remain necessary before this workflow is complete.
