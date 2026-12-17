# Dependency license inventory

This technical inventory covers the installed production dependency tree. Some dependencies are bundled into the webview and others are shipped as runtime files. Inspect the exact VSIX and its notices before redistribution. Legal approval remains with the repository owner.

| Package | Version | Declared license |
|---|---|---|
| @lezer/common | 1.5.7 | MIT |
| @lezer/highlight | 1.2.5 | MIT |
| @lezer/lr | 1.4.14 | MIT |
| @lezer/python | 1.1.19 | MIT |
| diff | 9.0.0 | BSD-3-Clause |
| js-tokens | 4.0.0 | MIT |
| loose-envify | 1.4.0 | MIT |
| react | 18.3.1 | MIT |
| react-dom | 18.3.1 | MIT |
| scheduler | 0.23.2 | MIT |
| typescript | 5.9.3 | Apache-2.0 |

Regenerate the machine-readable inventory with `npm sbom --omit=dev --sbom-format=cyclonedx`. The webview notice file is `media/main.js.LICENSE.txt`. Bundled TypeScript and parser license notices are included with their runtime packages.
