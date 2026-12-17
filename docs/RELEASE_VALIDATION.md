# Remaining release validation

The current local results are in [TEST_MATRIX.md](../TEST_MATRIX.md). The [requirement matrix](REQUIREMENT_MATRIX.md) tracks implementation gaps separately. Full release acceptance remains open.

## Hosted Windows and Linux CI

The CI workflow targets Windows and Linux. WSL2 is covered by the local acceptance harness. macOS is outside the current release scope.

Inspect the actual run for the final commit using the repository Actions tab or the GitHub CLI:

~~~sh
gh run list --repo Parag-098/Parallax --workflow ci.yml --branch <branch>
gh run watch <run-id> --repo Parag-098/Parallax --exit-status
gh run view <run-id> --repo Parag-098/Parallax --log-failed
~~~

Retain the platform VSIX and inspection artifacts from successful jobs. Hosted results must match the final commit.

~~~sh
npm ci
npm audit
npm run build
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run package -- --out parallax-validation.vsix
npm run test:vsix -- parallax-validation.vsix
~~~

On Linux without a desktop, prefix the two host commands with `xvfb-run -a`. Set `PARALLAX_VSCODE_EXECUTABLE` to a trusted local VS Code executable to avoid the default download.

## Official Ollama and consent

Official Ollama 0.40.22 with SmolLM2 1.7B Q4_K_M passed production-provider
fixtures in a Linux network namespace with only loopback. Installed Windows
VS Code passed consent decline with zero requests and confirmation with local
Ollama requests. Results are limited to this model and environment.

To reproduce the isolated provider check on Linux, verify the downloaded
Ollama archive and GGUF against their publisher checksums, extract the archive
into a user-owned directory under `/var/tmp/parallax-ollama-*`, and build the
extension. With `unshare`, `ip`, `setpriv`, `curl` and Node installed, run

```sh
sudo unshare --net -- bash scripts/ollama-offline-validation.sh \
  /var/tmp/parallax-ollama-EXAMPLE /absolute/path/model.gguf \
  "$(command -v node)" "$(id -u)" "$(id -g)"
```

The Windows consent harness uses a local Ollama service on port 11439 and the
installed candidate VSIX. Set `PARALLAX_NATIVE_VSIX` to its absolute path,
then run `node scripts/native-local-ai-consent.cjs`. Set
`PARALLAX_OLLAMA_PORT` and `PARALLAX_OLLAMA_MODEL` if the service differs.
The following manual procedure covers additional environments.

Install and start a trusted local Ollama service. Use a locally available GGUF file and create a model from a private directory containing a `Modelfile` with `FROM ./model.gguf`. The [Ollama import guide](https://docs.ollama.com/import) describes GGUF import.

```sh
ollama create parallax-validation -f Modelfile
ollama show parallax-validation
```

With the service listening on loopback port 11434, build and exercise the real provider with synthetic data.

```sh
npm run build:extension
node -e 'const {OllamaEvidenceProvider}=require("./out/core/localAi.js"); const p=new OllamaEvidenceProvider({model:"parallax-validation",port:11434}); Promise.all([p.searchTerms("Where is the parser?"),p.explain([{id:"E1",observation:"The verification command failed with exit code 1."}])]).then(console.log).catch(e=>{console.error(e.message);process.exitCode=1})'
```

In a trusted local VS Code workspace, configure `parallax.localAiModel` in User settings, record a disposable session, then run **Parallax: Explain Development Session with Local AI**. Review the exact request preview, decline once and confirm once. Stop the service and verify the deterministic history workflow still works. Review generated text against its cited observations.

## Native visual and remote checks

The Windows native harness passed light, dark, high-contrast and wide-sidebar automated checks. Axe reported incomplete items for human assessment. Install the local VSIX in an isolated VS Code profile and use the OS screen reader to inspect focus, timeline navigation, loading, empty, error, retry and cancellation states. Check Tab, Shift+Tab, arrow keys, Home and End. Record the VS Code and OS versions.

For Remote WSL, open a disposable Linux folder through VS Code Remote WSL and install Parallax in the remote extension host. Verify recording, history, root switching, restart and guarded recovery. For the causal provider, provision an unprivileged delegated cgroup v2 with memory and pids controllers and bubblewrap as described in [environment validation](environment-validation.md). Run the provider fixture there, then use the extension's isolated investigation workflow. The delegated Remote WSL fixture passed using a temporary delegated systemd service. Ordinary WSL hosts may lack cgroup delegation. The interactive profile and confirmation UI were outside that fixture. See acceptance-final/remote-wsl-causal.log.

## Implementation gaps

Closed-store journaled collection supports cooperating verification and memory sidecars. Other sidecar writers, active-store merging, broader causal providers, semantic identity and several acceptance criteria remain incomplete. Track these in the [requirement matrix](REQUIREMENT_MATRIX.md) before declaring a full release.
## Current Remote WSL scope

The current candidate passed file and Git recording, restore preview and cancellation, exact-byte confirmed restore, history after a window reload and switching between two roots in VS Code 1.108 on Ubuntu. The test used a copied client and Remote WSL extension with a test-only server-folder override and explicit isolated server and extension directories. The installed Parallax runtime was unmodified. See `artifacts/final-acceptance/remote-wsl-root-switch-final.log`.

The harness creates and removes its own temporary profile and synthetic WSL fixtures. Set `PARALLAX_WSL_ACCEPTANCE_ROOT` to a private test directory containing the test-only `extensions` directory and `PARALLAX_WSL_VSCODE_EXECUTABLE` to the test client. Set `PARALLAX_WSL_SERVER_ROOT`, `PARALLAX_WSL_SERVER_LINK` and `VSCODE_AGENT_FOLDER` to the isolated server root and its Linux link, with `VSCODE_AGENT_FOLDER` equal to the server root. The script verifies the server process uses the designated extension directory before recording. Install the candidate into that isolated server first. The Remote WSL test extension must be configured to use that server folder.

Set `PARALLAX_WSL_LIFECYCLE=1` for lifecycle checks. With that enabled, set `PARALLAX_WSL_APPLY_RESTORE=1` for confirmed restoration of the synthetic fixture and `PARALLAX_WSL_SWITCH_ROOT=1` to test switching between disposable roots. Restore cancellation requires the confirmation dialog to appear and close. Confirmed restore compares the complete earlier file bytes. The root-switch check verifies a second-root-only event disappears when returning to the original history.

## Earlier Remote WSL recording acceptance

The installed final VSIX was tested with VS Code 1.108, Remote WSL 1.104.7 and
Ubuntu. The sidebar showed saved file changes and Git transitions in the remote
extension host. This covers recording and history display. Remote restore,
root switching and restart acceptance remain open. VS Code 1.150 connected
initially but its remote agent transport failed during the repeat test.

Use a disposable WSL distribution and an isolated Windows VS Code profile.
Install `ms-vscode-remote.remote-wsl` in the isolated Windows extensions
directory, connect once to provision the VS Code server, and install the VSIX
with that server's `code-server` CLI. Check the existing remote extension list
first to avoid replacing an existing installation. Set
`PARALLAX_WSL_VSCODE_EXECUTABLE` to the Windows `Code.exe` path and optionally
`PARALLAX_WSL_DISTRO` to the distribution name. The checked-in harness expects
the isolated Windows extensions directory at
`artifacts/remote-wsl-validation/extensions`.

~~~powershell
code --user-data-dir artifacts/remote-wsl-validation/setup-profile --extensions-dir artifacts/remote-wsl-validation/extensions --install-extension ms-vscode-remote.remote-wsl
wsl.exe -d Ubuntu -- sh -c 'ls -d ~/.vscode-server/bin/*/bin/code-server'
# Substitute the server path returned above and the Linux path to the VSIX.
wsl.exe -d Ubuntu -- /home/<user>/.vscode-server/bin/<commit>/bin/code-server --install-extension <linux-repository-root>/artifacts/final-acceptance/parallax-chronicle-final.vsix
$env:PARALLAX_WSL_VSCODE_EXECUTABLE = 'C:\path\to\Code.exe'
node scripts/remote-wsl-acceptance.cjs
~~~

The harness creates a uniquely named fixture under `/var/tmp`, commits its own
synthetic file, and checks the rendered history. Remove the remote extension
after testing only if it was installed solely for this test. The fixture and
its recorded history can be removed after inspecting the evidence.
