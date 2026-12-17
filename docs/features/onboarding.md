# Feature: Getting started

## Scope

The **Parallax: Get Started** command opens a keyboard accessible VS Code Quick Pick for history, search, recording settings, and the bundled privacy guide. On the first trusted workspace, Parallax offers a welcome notification. The user can dismiss it, explore the menu, or review recording controls. The welcome is shown at most once per VS Code profile after its state is saved. The command remains available afterward.

## Recording controls

The recording menu opens the exclusion setting directly or the full extension settings. In a trusted workspace with at least one folder, it also offers explicit Start Recording and Stop Recording actions. Choosing a settings item does not change recording state. Actions are checked again before execution because workspace trust or folders may change while the menu is open.

## Privacy and compatibility

The introduction stores only a local flag indicating that the welcome was shown. It adds no history events or network requests. Existing recording defaults and stored history remain unchanged. Review exclusions before opening sensitive workspaces. The guide is included with the extension package.

## Acceptance and limits

- The welcome is limited to trusted workspaces and concurrent automatic requests share one introduction.
- The menu offers exclusion settings and recording controls where available.
- Dismissing a menu leaves recording unchanged.
- The introduction does not establish that every file is captured or that exclusions detect every secret.
