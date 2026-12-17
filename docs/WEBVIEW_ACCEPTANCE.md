# Headless webview acceptance

The harness renders the production `media/main.js` and `media/style.css` in a headless Chromium iframe. It supplies synthetic VS Code theme variables and a message bridge. No live VS Code window or workspace history is used.

## Run

Build the webview first and supply an absolute path to a Chromium or Chrome executable.

```powershell
npm run build:webview
node scripts/webview-acceptance.cjs --browser "C:\Program Files\Google\Chrome\Application\chrome.exe" --screenshots
```

Alternatively set `PARALLAX_CHROMIUM_EXECUTABLE` to the executable path. The optional `--output` argument changes the output directory. By default the report and optional screenshots go to `artifacts/webview-acceptance/`, which is ignored by Git.

The script exits with a nonzero status if an interaction fails, a page error occurs, or axe reports a violation. The JSON report contains per-state violations and items that axe could not determine automatically. Screenshot filenames and their visible headers identify the simulated theme and viewport.

## Coverage

- Light, dark, and high-contrast variables at 320 × 760 and 920 × 760.
- Empty, populated history, loading, and error states.
- Timeline Home, End, and arrow navigation, page-boundary focus and visibility, replay pausing on option focus, settings activation, paging failure and retry, focus restoration, and live status messages.
- WCAG 2 A/AA and WCAG 2.1 A/AA axe checks after finite animations settle.

The browser fixture blocks network requests and supplies synthetic file contents. It exercises the bundled React UI and CSS. It does not verify VS Code activation, webview CSP, actual theme colors, extension-host behavior, screen-reader announcements, or OS accessibility settings. Review axe's manual-review items and verify these in a VS Code Extension Development Host before release.


## Native VS Code webview

Run `npm run build` followed by `npm run test:accessibility:native`. The harness defaults to the downloaded Windows VS Code 1.150 executable in `.vscode-test`. Set `PARALLAX_VSCODE_EXECUTABLE` to use another executable.

The harness launches a disposable VS Code profile and workspace, opens the contributed Parallax sidebar, starts recording, saves a file in the editor, refreshes history, checks Home, End and arrow navigation, and opens and cancels a file restore preview while verifying unchanged workspace bytes. It runs axe against the real webview in an empty state and in dark, light and high-contrast themes with recorded history. Reports and screenshots go to `artifacts/native-webview-acceptance/`. Set `PARALLAX_NATIVE_VSIX` to an absolute VSIX path to install and test the packaged extension instead. The report includes its SHA-256. A loopback debugging endpoint is used only during the test. The temporary profile is removed after the test.

The harness also drags the native sidebar wider and audits the high-contrast layout. Axe can report incomplete checks that require human assessment. Screen-reader review remains necessary.

The Windows VS Code 1.150 development and installed-VSIX runs passed with zero reported violations in these four states. Axe identified manual-review items in its report. Screen-reader announcements and OS accessibility settings remain unverified.
