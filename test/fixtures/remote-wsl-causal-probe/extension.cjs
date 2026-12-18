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
  const base = path.dirname(folder.uri.fsPath);
  const resultPath = path.join(base, 'probe-result.json');
  try {
    assert.equal(vscode.env.remoteName, 'wsl');
    assert.equal(process.platform, 'linux');
    assert.equal(vscode.workspace.isTrusted, true);
    const config = JSON.parse(await fs.readFile(path.join(base, 'probe-config.json'), 'utf8'));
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
    await fs.writeFile(path.join(folder.uri.fsPath, 'value.txt'), 'good');
    const workflow = await exerciseWorkflow(vscode, extension, folder, config);
    await fs.writeFile(resultPath, JSON.stringify({ ok: true, remote: vscode.env.remoteName, platform: process.platform,
      checks: ['trusted matching WSL host', 'production extension activation', 'sandbox probe', 'passing test', 'target failure', 'cancellation', 'cleanup'],
      workflow }));
  } catch (error) {
    await fs.writeFile(resultPath, JSON.stringify({ ok: false, error: String(error), stack: error.stack }));
  }
};

// Use the public verification/investigation commands and the actual webview message
// handlers. Only the interactive UI choices and display are replaced in this fixture.
async function exerciseWorkflow(vscode, extension, folder, config) {
  const root = folder.uri.fsPath;
  const bridge = action => vscode.commands.executeCommand('_parallax.testWslCausalWorkflow', action);
  const settings = vscode.workspace.getConfiguration('parallax');
  const profile = { id: 'wsl-causal-fixture', label: 'Synthetic interaction', program: '/usr/bin/python3',
    args: ['-m', 'unittest', 'test_interaction.Interaction.test_combination'], cwd: '.', timeoutMs: 30000 };
  await settings.update('excludePatterns', [...settings.get('excludePatterns', []), '**/__pycache__/**'], vscode.ConfigurationTarget.Workspace);
  await settings.update('verificationProfiles', [profile], vscode.ConfigurationTarget.Global);
  await settings.update('verificationEnabled', true, vscode.ConfigurationTarget.Global);
  await settings.update('linuxExperimentCgroupPath', config.cgroup, vscode.ConfigurationTarget.Global);
  try {
    await vscode.commands.executeCommand('parallax.startRecording');
    const ready = await bridge('ready');
    assert.ok(ready.recording && ready.sessionId && ready.workspaceId && ready.storageRoot, 'fresh active recording');
    const { VerificationStore } = require(path.join(extension.extensionPath, 'out/core/verification.js'));
    const verification = VerificationStore.forHistory(ready.storageRoot, ready.workspaceId);
    const first = await bridge('verify');
    let runs = await verification.runs();
    assert.equal(runs.length, 1, 'one passing verification');
    assert.equal(runs[0].status, 'passed-same-endpoints', JSON.stringify({ runs, first }));
    assert.equal(runs[0].sessionId, ready.sessionId);
    for (const name of ['a.txt', 'b.txt', 'decoy.txt']) {
      await fs.writeFile(path.join(root, name), 'bad');
      await vscode.commands.executeCommand('_parallax.testQueueFileNotification', name, 'modify');
    }
    const second = await bridge('verify');
    runs = await verification.runs();
    assert.equal(runs.length, 2, 'one failing verification');
    const failure = runs.find(run => run.status === 'failed');
    assert.ok(failure, JSON.stringify({ runs, second }));
    assert.equal(failure.sessionId, ready.sessionId);
    let selected = await bridge('investigate');
    assert.equal(selected.profileMatch, 'same', JSON.stringify(selected));
    assert.deepEqual(selected.changes.sort(), ['a.txt', 'b.txt', 'decoy.txt']);
    selected = await bridge('experiment');
    assert.deepEqual(selected.units.sort(), ['a.txt', 'b.txt'], JSON.stringify(selected));
    assert.ok(selected.confirmations.some(message => message.includes('Run isolated assertion experiment')), 'experiment was explicitly confirmed');
    const { CausalResultStore } = require(path.join(extension.extensionPath, 'out/core/causalResults.js'));
    const reports = await new CausalResultStore(ready.storageRoot, ready.workspaceId).list();
    assert.equal(reports.unavailable, 0);
    assert.equal(reports.reports.length, 1, 'one causal report persisted');
    assert.equal(reports.reports[0].failingRunId, failure.runId);
    assert.equal(reports.reports[0].result.status, 'one-minimal');
    assert.equal(reports.reports[0].result.cleanup, 'complete');
    const cancelled = await bridge('recover');
    assert.deepEqual(cancelled.units.sort(), ['a.txt', 'b.txt']);
    assert.ok(cancelled.previews.some(text => text.includes('Selective recovery preview') && text.includes('a.txt') && text.includes('b.txt')), 'recovery preview shown: ' + JSON.stringify(cancelled));
    assert.ok(cancelled.confirmations.some(text => text.includes('Apply the reviewed recovery')), JSON.stringify(cancelled));
    assert.equal(await fs.readFile(path.join(root, 'a.txt'), 'utf8'), 'bad', 'cancel leaves first file unchanged');
    assert.equal(await fs.readFile(path.join(root, 'b.txt'), 'utf8'), 'bad', 'cancel leaves second file unchanged');
    const applied = await vscode.commands.executeCommand('_parallax.testWslCausalWorkflow', 'recover', true);
    assert.ok(applied.confirmations.some(message => message.includes('Apply the reviewed recovery')), 'apply was explicitly confirmed');
    assert.ok(applied.previews.some(text => text.includes('Selective recovery preview')), 'apply followed a preview');
    for (const name of ['a.txt', 'b.txt']) assert.equal(await fs.readFile(path.join(root, name), 'utf8'), 'good', 'confirmed recovery restores ' + name);
    assert.equal(await fs.readFile(path.join(root, 'decoy.txt'), 'utf8'), 'bad', 'unselected file remains unchanged');
    const { RestoreJournalStore } = require(path.join(extension.extensionPath, 'out/core/restoreJournal.js'));
    assert.equal(await new RestoreJournalStore(ready.storageRoot, ready.workspaceId).read(), undefined, 'recovery journal cleared');
    assert.deepEqual(applied.errors, []);
    const final = await bridge('verify');
    runs = await verification.runs();
    assert.equal(runs.filter(run => run.status === 'passed-same-endpoints').length, 2, JSON.stringify({ final, runs }));
    return { checks: ['recorded passing and failing verification', 'investigation of three changed files',
      'isolated interaction minimization', 'cancelled recovery preview', 'confirmed recovery preserves decoy', 'post-recovery verification'],
      selectedFiles: selected.units, previewCount: cancelled.previews.length + applied.previews.length };
  } finally {
    await vscode.commands.executeCommand('parallax.stopRecording');
  }
}
