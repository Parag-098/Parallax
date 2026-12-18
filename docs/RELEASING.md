# Local Release Candidate Procedure

The mandatory platforms are Windows, Linux and WSL2 within their documented test scopes. macOS is outside this release scope. The [final status](../FINAL_STATUS.md) records the exact candidate, evidence and remaining gates. GitHub Actions validates Windows and Linux and uploads the inspected VSIX and inventory for each platform.

Before publication, check the workflow for the exact commit and review the [release acceptance](../RELEASE_ACCEPTANCE.md). Run `python scripts/generate-requirement-matrix.py --check` and `python scripts/inspect-vsix.py <path-to-vsix> --report <report-path>` against the built source. Run `python scripts/scan-credential-patterns.py --vsix <path-to-vsix> --fail-on-package` and generate the inventory with `npm sbom --omit=dev --sbom-format=cyclonedx`. Record the SHA-256 checksum with `Get-FileHash -Algorithm SHA256` on Windows or `sha256sum` on Linux.

This process prepares a VSIX for maintainer review. It does not publish to the VS Code Marketplace, push to GitHub, or create a public release.

1. Confirm `git status --short --branch` and preserve user changes.
2. Check the current feature status, known limitations, changelog, and `RELEASE_CHECKLIST.md`.
3. Use a clean dependency install: `npm ci`.
4. Run `npm run build`, `npm test`, and `npm run test:integration`.
5. Run `npm audit` and review package/dependency licenses.
6. Run `npm run package` to produce a `.vsix`.
7. Inspect the archive file list and metadata. Confirm no `.env`, local storage, test output, credentials, or unrelated files are included.
8. Run `npm run test:vsix -- <path-to-vsix>` to install the exact artifact in a temporary profile and exercise the packaged host. Linux hosts need a display, such as `xvfb-run -a npm run test:vsix -- <path-to-vsix>`.
9. Record the artifact checksum, dependency inventory/SBOM, platform evidence, test outputs, independent review, and remaining limitations.
10. Hand the artifact and publication instructions to the maintainer for review. Marketplace publication remains a separate, explicit action.

The existing script `npm run package` defaults to a filename derived from the manifest. To preserve existing artifacts during local validation, pass `--out <new-path>` through npm and choose a path that does not already exist.

The VSIX acceptance runner uses VS Code 1.150.0 by default. Set `PARALLAX_VSCODE_VERSION` or `PARALLAX_VSCODE_EXECUTABLE` to select another test host. It installs into a unique temporary profile, checks the installed extension identity and version, and runs the existing packaged-host probes. The runner checks the temporary directory identity and attempts cleanup afterward. Cleanup errors fail acceptance and preserve any host failure. Inspect any retained temporary directory only after closing the test hosts. VS Code downloads may require network access during development validation.

## Marketplace publication after approval

Complete the open gates in `RELEASE_ACCEPTANCE.md` and obtain explicit authorization to publish. Verify the publisher and version in `package.json`, the artifact checksum, marketplace description and license. Review the exact VSIX and dependency inventory. Authenticate using an authorized publisher account with `VSCE_PAT` in the process environment or the supported Azure credential option. Keep credentials out of files and logs.

To publish the reviewed artifact, run the following from the repository root with the approved path. This command changes the public Marketplace and has not been run for this assignment.

~~~sh
npx --yes @vscode/vsce@4.1.0 publish --packagePath <approved-vsix-path>
~~~

Use `--pre-release` only for an explicitly approved pre-release artifact with a compatible version. Verify the published listing and installation afterward. Verified pushes to the existing repository require maintainer authorization. Release tags and public releases require separate authorization.
