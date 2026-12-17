/* global require, exports, process */
/* eslint @typescript-eslint/no-require-imports: "off" */
const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');

exports.activate = async function () {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder || !/^\/var\/tmp\/parallax-wsl-causal-[a-f0-9]{32}\/workspace$/.test(folder.uri.fsPath)) return;
  const resultPath = path.join(folder.uri.fsPath, 'probe-result.json');
  try {
    assert.equal(vscode.env.remoteName, 'wsl');
    assert.equal(process.platform, 'linux');
    assert.equal(vscode.workspace.isTrusted, true);
    const config = JSON.parse(await fs.readFile(path.join(folder.uri.fsPath, 'probe-config.json'), 'utf8'));
    const extension = vscode.extensions.getExtension('parag-098.parallax-chronicle');
    assert.ok(extension, 'Parallax must be installed in the remote host');
    assert.equal(await fs.realpath(extension.extensionPath), config.extensionPath, 'Parallax must use the isolated fixture directory');
    await extension.activate();
    const { isLinuxExperimentWorkspace } = require(path.join(extension.extensionPath, 'out/core/nativeWorkspaceUri.js'));
    const { LinuxExperimentProvider } = require(path.join(extension.extensionPath, 'out/core/linuxExperiment.js'));
    assert.equal(isLinuxExperimentWorkspace(folder.uri, vscode.env.remoteName, process.platform, process.env.WSL_DISTRO_NAME), true,
      'Workspace URI scheme ' + folder.uri.scheme + ', authority ' + folder.uri.authority + ', remote ' + vscode.env.remoteName);
    assert.equal(isLinuxExperimentWorkspace({ ...folder.uri, scheme: 'vscode-remote', authority: 'wsl+other', fsPath: folder.uri.fsPath },
      'wsl', 'linux', process.env.WSL_DISTRO_NAME), false);
    const provider = new LinuxExperimentProvider({
      helperPath: path.join(extension.extensionPath, 'resources/linux-experiment.py'), cgroupPath: config.cgroup,
      limits: { diskBytes: 16 * 1024 * 1024, memoryBytes: 128 * 1024 * 1024, tasks: 32, timeoutMs: 10000, maxRuns: 4 }
    });
    const probe = await provider.probe();
    assert.equal(probe.outcome, 'pass', JSON.stringify(probe));
    assert.equal(probe.cleanup, 'complete');
    const input = async () => {
      const files = {};
      for (const name of ['test_example.py', 'value.txt']) {
        files[name] = createHash('sha256').update(await fs.readFile(path.join(folder.uri.fsPath, name))).digest('hex');
      }
      return { sourceRoot: await fs.realpath(folder.uri.fsPath), files, testId: 'test_example.Example.test_value', category: 'assertion' };
    };
    let request = await input();
    let run = await provider.run(request, provider.describe(request));
    assert.equal(run.outcome, 'pass', JSON.stringify(run));
    assert.equal(run.cleanup, 'complete');
    await fs.writeFile(path.join(folder.uri.fsPath, 'value.txt'), 'bad');
    request = await input();
    run = await provider.run(request, provider.describe(request));
    assert.equal(run.outcome, 'target-failure', JSON.stringify(run));
    assert.equal(run.cleanup, 'complete');
    run = await provider.run(request, provider.describe(request), () => true);
    assert.equal(run.reason, 'cancelled');
    assert.equal(run.cleanup, 'complete');
    await fs.writeFile(resultPath, JSON.stringify({ ok: true, remote: vscode.env.remoteName, platform: process.platform,
      checks: ['trusted matching WSL host', 'production extension activation', 'sandbox probe', 'passing test', 'target failure', 'cancellation', 'cleanup'] }));
  } catch (error) {
    await fs.writeFile(resultPath, JSON.stringify({ ok: false, error: String(error), stack: error.stack }));
  }
};
