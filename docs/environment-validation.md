# Current local validation - 2026-12-17

The candidate with SHA-256 15bc27b02fbfc7002d8a916d1f8af9c9eee29ab199dc398f23acd73cc8f7b8b0 passed Windows VS Code 1.85 and 1.150 and Linux VS Code 1.108 installed-host suites. An isolated Remote WSL 1.108 host passed file and Git recording, restore cancellation and confirmation, reload and root switching.

Real Codex lifecycle, interruption and declined-permission tests, delegated Linux x86-64 isolation, network-isolated Ollama with SmolLM2, installed AI consent and official MCP SDK checks passed within their fixtures. Native Windows accessibility reported zero axe violations with incomplete contrast and label checks for human review.

Logs are in artifacts/final-acceptance/continuation-20261217/security-final. Hosted CI, macOS, manual screen-reader review and broader provider coverage remain unverified.

## Earlier records

# Environment validation

## Current candidate validation · 2026-12-17

The VSIX with SHA-256 `eace0811ac5ba9386c8528a55bf0aac104fc35ae65e55e2d7bf9d07cd1bebf91` passed installed Windows VS Code 1.85 and 1.150 and Linux VS Code 1.108 host suites. Clean WSL Node 22 validation passed 516 tests with 11 pending. Windows passed 524 with 3 pending. The Linux host ran in a private mount namespace with an isolated profile and Xvfb. Logs are in `artifacts/final-acceptance`.

The current candidate passed native onboarding, evidence notes, declaration-move navigation and five axe states with zero violations and incomplete checks for human assessment. An isolated Remote WSL server passed file and Git recording, restore preview/cancellation, exact-byte confirmed restore, history after window reload and switching between two roots. See `remote-wsl-root-switch-final.log`.

Real-provider exercises covered Codex 0.169.0 start, stop, interrupt and declined permission, delegated Linux isolation, and official Ollama 0.40.22 with SmolLM2 1.7B. The current candidate passed the network-isolated Ollama fixture and installed Windows consent decline/confirmation. These results apply to the documented fixtures.

## Earlier records


## Final installed-extension checks

The final VSIX passed Windows 1.150 and Linux 1.108 installed-host acceptance.
Remote WSL 1.108 on Ubuntu also recorded file saves and Git transitions in a
real remote extension host. See `artifacts/final-acceptance/remote-wsl-tracked.log`
and the [reproduction instructions](RELEASE_VALIDATION.md#remote-wsl-recording-acceptance).
Remote restore and full lifecycle checks remain open. The VS Code 1.150 remote
transport failed during repeat testing, so the successful remote run used 1.108.

The final native Windows sidebar passed keyboard and cancellation checks and five
axe states. Color contrast and label checks remain incomplete for human review.
The final package hash and full test results are in [release acceptance](../RELEASE_ACCEPTANCE.md).

Official Ollama 0.40.22 and SmolLM2 1.7B Q4_K_M passed production-provider
search, grounded explanation, cancellation and failure fixtures in a Linux
network namespace with only loopback. The installed Windows extension passed
consent decline with zero requests and confirmation with local Ollama requests.
See `ollama-offline-final.log` and `ollama-consent-retry2.log` in
`artifacts/final-acceptance` and [reproduction](RELEASE_VALIDATION.md#official-ollama-and-consent).
These checks cover the tested model and local setup.

## Earlier candidate evidence

## Final local checks - 2026-12-17

The Windows and WSL build, lint, typecheck and test suites passed. The local VSIX with SHA-256 `8d7729b7134d2f8344de100b6b65a4217c9b4b093bce2612ea5fd08e4adb3d4c` passed installed-host checks on Windows VS Code 1.150 and Linux VS Code 1.108. The first Windows attempt timed out in the parser benchmark. The isolated retry passed.

The installed Windows sidebar passed keyboard and restore-cancellation checks and five axe states, including a 600-pixel sidebar. Axe reported incomplete color-contrast and label checks that require human assessment. Manual screen-reader and Remote WSL testing remain open.

The real Codex 0.169.0 offline stop, interrupt and declined-permission scenarios passed again after the lock changes. The delegated Linux isolation fixture also demonstrated that test code can falsify its own reported outcomes. The interface warns that these results are advisory and requires a separate recovery preview and confirmation.

Run the bounded credential-pattern check with `python scripts/scan-credential-patterns.py --vsix artifacts/final-acceptance/parallax-chronicle-0.1.0.vsix`. The scan found three synthetic private-key markers in tests and no matches in the VSIX. It skips binary or oversized repository files and cannot establish that secrets are absent.

## Linux isolation, 2026-12-17

The local Ubuntu WSL2 distribution has Linux x86-64, Python 3, bubblewrap and cgroup v2 with memory and pids controllers. The ordinary user cannot write the root cgroup. The WSL user systemd bus was intermittent, so a transient systemd service delegated a private cgroup to the existing `parag` user. No persistent system settings were changed.

The real provider integration fixture passed. It exercised sandbox mounts, network and keyring restrictions, syscall lockdown and fork inheritance, disk limits, target failures, timeout, cancellation, path traversal, symlinks and cleanup checks. The host session key sentinel was verified blocked. The transient service exited successfully in 3.492 seconds with a 52.7 MiB memory peak.

From the WSL shell, create a temporary script containing the following. Replace the repository path and account name for your machine. Run the service command as root in WSL. The service itself runs as the ordinary user.

~~~bash
#!/bin/bash
set -eu
cg="/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup)"
mkdir "$cg/supervisor"
echo $$ > "$cg/supervisor/cgroup.procs"
echo '+memory +pids' > "$cg/cgroup.subtree_control"
exec /usr/bin/python3 -I <linux-repository-root>/test/fixtures/linux-experiment-check.py <linux-repository-root>/resources/linux-experiment.py "$cg"
~~~

~~~bash
systemd-run --wait --pipe --uid=<user> -p Delegate=yes /bin/bash /path/to/temporary-script.sh
~~~

Expected output includes `Host session key sentinel: verified blocked` and `Linux provider integration checks passed`. The service and its delegated cgroup are removed on exit. Delete the temporary script after use. This validates the Linux provider in WSL, including the kernel controls. Windows VS Code cannot directly launch the Linux-only provider. End-to-end Remote WSL extension-host validation remains open.

## Local inference, 2026-12-17

No Ollama executable or local Ollama service was found. A download of the official Ollama 0.40.22 Windows archive from GitHub stalled. The host had no Docker Linux daemon, so a container-based Ollama run was unavailable. Official Ollama integration remains unverified.

The optional [local inference exercise](../scripts/local-ai-inference-validation.mjs) uses a separately installed, prebuilt `node-llama-cpp` 3.22.4 CPU runtime and a real GGUF model. A loopback compatibility adapter exposes the two endpoints used by Parallax and forwards generation to the model. This tests the actual Parallax provider, JSON generation and output validation. It does not establish Ollama compatibility or the interactive consent flow.

After `npm run build:extension`, install the runtime in a disposable directory outside the repository and download a model from its publisher. Verify the SHA-256 against the publisher's metadata before running it. The following PowerShell commands reproduce the 360M exercise.

~~~powershell
$dir = Join-Path $env:TEMP ("parallax-ai-validation-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $dir | Out-Null
npm install --prefix $dir --no-save --no-audit --no-fund --ignore-scripts node-llama-cpp@3.22.4 @node-llama-cpp/win-x64@3.22.4
$model = Join-Path $dir 'SmolLM2-360M-Instruct-Q4_K_M.gguf'
curl.exe -L --fail -o $model 'https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/resolve/main/SmolLM2-360M-Instruct-Q4_K_M.gguf?download=true'
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $model).Hash -ne '2FA3F013DCDD7B99F9B237717FA0B12D75BBB89984CC1274BE1471A465BAC9C2') { throw 'Model hash mismatch' }
node scripts/local-ai-inference-validation.mjs $dir $model
~~~

The 360M model returned `search accepted ["parser"]` and rejected the explanation as invalid or ungrounded. The command exited 1 because both operations did not pass. The 135M model also rejected search. Its publisher SHA-256 was `2E8040CEAE7815ABE0DCB3540B9995EAA1FA0D2CA9E797D0A635AE4433C68C2D`. The rejection demonstrates the provider's fail-closed validation on real model output. Delete the disposable directory after use after verifying its resolved path.

The 1.7B SmolLM2 Q4_K_M model, publisher SHA-256 `77665EA4815999596525C636FBEB56BA8B080B46AE85EFEF4F0D986A139834D7`, accepted search terms and rejected the explanation with the original prompt. A disposable copy of the provider using the following prompt prefix passed explanation validation with the same model and synthetic observation. The generated text was generic, so this establishes schema acceptance only.

~~~text
Return only a JSON object with this exact structure: {"explanations":[{"text":"The observation reports a file edit.","evidenceIds":["E1"]}]}. Use the example only for structure. Write a concise explanation of the supplied observations, using only their IDs and facts. Do not infer causation or propose actions. Observations:
~~~

The prefix was followed by `JSON.stringify(evidence)`. The result was `[{"text":"The observation reports a file edit.","evidenceIds":["E1"]}]`. A counterexample containing a failed verification still returned the file-edit example, so schema acceptance did not establish factual grounding. A type-only schema prompt returned the failed verification correctly in a single-observation test. A separate prompt with a dynamic first-observation example returned that first observation for both a one-observation and two-observation input, omitting the second observation in the latter. These experiments used the same strict validator and did not test the official Ollama server.

The type-only prompt also returned both observations with their respective IDs in a two-observation test. Its prefix was `Return a JSON object with one key, "explanations". Its value must be an array of objects. Each object has exactly two keys: "text" (a concise summary of the observation) and "evidenceIds" (an array containing that observation's id). For an observation with id E1, evidenceIds must be ["E1"]. Use only facts from the observations. Do not infer causation or propose actions. Observations: ` followed by the serialized evidence. These two synthetic tests establish no general guarantee of factual accuracy or coverage.

## Codex hook delivery, 2026-12-17

The [offline Codex exercise](research/codex-offline-hook-exercise.md) passed on Windows with Codex CLI 0.169.0. It discovered three hooks and completed UserPromptSubmit and Stop with one synthetic loopback model request. The stored pair had matching hashed attribution and only allowlisted fields. Interrupt delivery and permission behavior remain unverified. The exercise observed zero denied proxy requests and did not measure packet-level egress.

## Current local inference result

The type-only response instructions are now used by the production provider. The real SmolLM2-1.7B-Instruct Q4 model, SHA-256 `77665ea4815999596525c636fbeb56ba8b080b46ae85efef4f0d986a139834d7`, passed the local inference exercise through the loopback llama.cpp adapter. Search returned valid terms, and the explanation checks returned the expected references and facts for a failed verification and a successful build. The exercise exited 0.

The earlier example-based prompt reproduced an unrelated example in a counterexample. The type-only instructions avoid that observed failure on these fixtures. Model text remains advisory and may be inaccurate. Official Ollama and interactive consent remain unverified.

## Linux build and extension host, 2026-12-17

A fresh source copy in WSL used official Node 22.21.1, npm 10.9.4 and Linux x64. The Node archive SHA-256 was `680d3f30b24a7ff24b98db5e96f294c0070f8f9078df658da1bce1b9c9873c88`. The copy excluded Git metadata, dependencies, generated output, history, environment files, logs and VSIX packages. No Windows dependencies were changed.

| Command | Result | Elapsed |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | Exit 0 | 23 s |
| `npm run build` | Exit 0 | 9 s |
| `npm run lint` | Exit 0 | 5 s |
| `npm run typecheck` | Exit 0 | 11 s |
| `npm test` | Exit 0, 443 passing, 8 pending | 45 s |

Logs are in `/var/tmp/parallax-linux-final-Fsv5gB`. The initial Linux suite exposed a test fixture that retained an abandoned lock during a symlink assertion. Removing the fixture's own lock after the lock assertion resolved the failure.

The VS Code 1.108.0 Linux x64 Extension Host integration passed in 45 seconds after a POSIX fixture cleanup correction. The test exercised capture, reconstruction, navigation, restoration, restart persistence and marked-preview activation. The original fixture used `rmdir` for a directory symlink, which left a dangling link on Linux. Unlinking the symlink before attempting `rmdir` fixed cleanup. The run used the corrected fixture in the isolated snapshot. The log is `/var/tmp/parallax-vscode-validation-aGM52J/integration-fixture-fix.log`.

The VS Code package was extracted from Microsoft's `code_1.108.0-1767881962_amd64.deb`, SHA-256 `1722e0cf7b72a6806c9dc24b755067635d4831ff6f927f1a93642052cc4a364f`. Xvfb and required Ubuntu libraries were downloaded and extracted locally. A local proot binding supplied `xkbcomp` without installing system packages. The harness used an isolated home, XDG directories and an ext4 `TMPDIR` because VS Code could not trash files on WSL's `/tmp` tmpfs. The test-only launcher passed `--no-sandbox` because the environment could not use Chromium's sandbox. This covers a Linux Extension Host running in WSL. Remote WSL extension-host behavior and visual UI acceptance remain unverified.


## Native Windows sidebar validation

Windows VS Code 1.150 rendered the real Parallax webview in a disposable profile. The development extension and the installed VSIX both recorded an editor save and passed Home, End and arrow navigation. Four axe states passed with zero violations in the installed extension, covering empty history and recorded history in dark, light and high-contrast themes. Native screenshots were visually inspected and are in `docs/images/native-webview-*.png`.

The initial native run exposed a missing `type: webview` contribution and contrast and document metadata issues. The manifest, HTML and CSS were corrected and independently reviewed. Screen-reader announcements and OS accessibility settings remain unverified.

## Remote WSL causal isolation, 2026-12-17

Windows VS Code 1.108.0 connected to Ubuntu x86-64 through Remote WSL 1.104.7. The Linux server used commit `94e8ae2b28cb5cc932b86e1070569c4463565c37`. The extension host ran as UID 1000 inside a temporary delegated systemd service. The production provider passed its sandbox probe, ran a passing and a target-failing synthetic unittest, accepted cancellation, and reported complete cleanup. The [captured output](validation/remote-wsl-causal-2026-12-17.log) records the checks.

The test compiled the current extension into a private directory and copied an installed Parallax template for dependencies. A test-only, same-user Unix socket broker launched the isolated VS Code server inside the delegation. The test created and stopped a temporary systemd service using WSL root access. It kept the VS Code profile, server data, extensions and workspace separate from the user's normal locations. The full interactive investigation, profile selection and confirmation UI were not exercised.

The following PowerShell commands reproduce the run in the validated environment. Supply paths to equivalent installed binaries and an existing Parallax template on another machine.

~~~powershell
$env:PARALLAX_WSL_CODE = (Resolve-Path 'artifacts/remote-wsl-validation/vscode-1.108/Code.exe').Path
$env:PARALLAX_WSL_REMOTE_EXTENSION = (Resolve-Path 'artifacts/remote-wsl-validation/extensions/ms-vscode-remote.remote-wsl-1.104.7').Path
$env:PARALLAX_WSL_SERVER_SOURCE = '/var/tmp/parallax-remote-accepted-FhDfMCb0/server/bin/94e8ae2b28cb5cc932b86e1070569c4463565c37'
$env:PARALLAX_WSL_PARALLAX_TEMPLATE = '/var/tmp/parallax-remote-accepted-FhDfMCb0/server/extensions/parag-098.parallax-chronicle-0.1.0'
node scripts/remote-wsl-causal-acceptance.cjs
~~~

A normal WSL-launched process could not see the separate systemd service's cgroup in this environment. The production probe failed closed. An independent cgroup check confirmed that a process inside the delegated service could configure the controllers and migrate its child. Operators must arrange suitable delegation and host placement. The acceptance broker is a test fixture and is unavailable in the extension.

The same harness now exercises the integrated Causal Rewind workflow in the delegated Remote WSL host. A synthetic unittest fails only when two files change together. The fixture records passing and failing verification endpoints, opens the investigation, confirms the isolated experiment and checks its persisted one-minimal report and cleanup. It cancels the first recovery preview, confirms the second, verifies that an unrelated file is preserved and runs verification again. Fixed test-only UI selections drive the production command and webview handlers. This check does not cover physical webview interaction or dialog rendering.
