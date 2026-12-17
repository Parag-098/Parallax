# Timeline rendering benchmark

Run `npm run build`, set `PARALLAX_CHROMIUM_EXECUTABLE` to an absolute Chromium executable path, then run `node scripts/benchmark-timeline.cjs`.

The Windows Chrome run measured synthetic webview messages through two animation frames after rendering at 360 × 800. Three runs per size gave median times of 75 ms for 100 events, 106 ms for 1,000 and 111 ms for 5,000. At most 200 rows were rendered. [Raw samples](timeline-windows-continuation-2026-12-17.json) include JavaScript heap estimates. This excludes extension-host query time and native VS Code rendering.
