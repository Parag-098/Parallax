// Real source-extension window lifecycle test. No VSIX or user profile is used.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const executable = process.env.PARALLAX_VSCODE_EXECUTABLE;
  assert.ok(executable && path.isAbsolute(executable), 'Set PARALLAX_VSCODE_EXECUTABLE to Code.exe');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-lkw-window-test-'));
  const identity = await fs.lstat(temp);
  const origin = path.join(temp, 'origin'), control = path.join(temp, 'control');
  const user = path.join(temp, 'user'), extensions = path.join(temp, 'extensions'), temporary = path.join(temp, 'tmp');
  const installed = path.join(extensions, 'parag-098.parallax-chronicle-0.1.0');
  const modules = path.join(installed, 'node_modules');
  let child, port, stderr = '';
  const read = async name => JSON.parse(await fs.readFile(path.join(control, name + '.json'), 'utf8'));
  async function until(check, label, timeout = 120000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const failure = await read('failure'); const diagnostic = await read('target-diagnostic').catch(() => undefined);
        throw new Error('Driver failed: ' + failure.error + ' ' + JSON.stringify(diagnostic)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const value = await check().catch(() => undefined);
      if (value) return value;
      if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error('VS Code exited: ' + stderr);
      await sleep(250);
    }
    throw new Error('Timed out: ' + label + '\n' + stderr);
  }
  const signalExists = name => fs.access(path.join(control, name + '.json')).then(() => true, () => false);
  async function windows() {
    const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1500) });
    return (await response.json()).filter(item => item.type === 'page' && item.url.includes('workbench'));
  }
  try {
    for (const dir of [origin, control, temporary, installed, path.join(user, 'User')]) await fs.mkdir(dir, { recursive: true });
    const content = 'export const historical = 42;\n';
    await fs.writeFile(path.join(origin, 'example.ts'), content);
    await fs.writeFile(path.join(control, 'config.json'), JSON.stringify({ origin, content }));
    await fs.writeFile(path.join(user, 'User', 'settings.json'), JSON.stringify({
      'workbench.startupEditor': 'none', 'extensions.autoUpdate': false, 'update.mode': 'none',
      'telemetry.telemetryLevel': 'off', 'security.workspace.trust.enabled': false,
      'parallax.recordingEnabled': false, 'parallax.verificationEnabled': true,
      'parallax.verificationProfiles': [{ id: 'lkw-native-probe', label: 'Isolated test probe',
        program: process.execPath, args: ['-e', 'process.exit(0)'], cwd: '.', timeoutMs: 10000 }],
    }));
    for (const name of ['out', 'media', 'resources']) await fs.cp(path.join(root, name), path.join(installed, name), { recursive: true });
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
    manifest.main = './lkw-test-driver.cjs';
    await fs.writeFile(path.join(installed, 'package.json'), JSON.stringify(manifest));
    await fs.copyFile(path.join(__dirname, 'lkw-window-driver.cjs'), path.join(installed, 'lkw-test-driver.cjs'));
    await fs.symlink(path.join(root, 'node_modules'), modules, process.platform === 'win32' ? 'junction' : 'dir');
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    child = spawn(executable, [origin, '--new-window', '--user-data-dir', user, '--extensions-dir', extensions,
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port, '--skip-welcome', '--skip-release-notes'],
    { env: { ...process.env, TEMP: temporary, TMP: temporary, PARALLAX_LKW_CONTROL: control }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
    const before = await until(() => signalExists('history-before'), 'origin verification and history');
    assert.ok(before);
    await until(() => signalExists('target-ready'), 'real target window activation');
    const target = await read('target-ready'), history = await read('history-before');
    assert.ok(Object.keys(history).some(name => name.includes('events-')), 'source history must be populated');
    assert.deepEqual(target.history, history, 'opening and editing the target must leave source history unchanged');
    assert.equal(path.dirname(await fs.realpath(target.root)), await fs.realpath(temporary), 'target stays in isolated temporary storage');
    await until(async () => (await windows()).length >= 2, 'two isolated workbench windows');
    await fs.writeFile(path.join(control, 'close-target'), 'close');
    await until(async () => (await windows()).length === 1, 'target window closed');
    await fs.writeFile(path.join(control, 'target-closed'), 'closed');
    await until(() => signalExists('complete'), 'source cleanup');
    const complete = await read('complete');
    assert.deepEqual(complete.history, history, 'cleanup must leave history and verification unchanged');
    await assert.rejects(fs.access(target.root), { code: 'ENOENT' }, 'tracked copy was removed after closing');
    console.log('Real VS Code target window opened, recording blocked, target closed, and tracked copy cleaned.');
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); setTimeout(resolve, 5000); } });
  } finally {
    if (child && child.exitCode === null) { child.kill(); await sleep(1500); }
    const current = await fs.lstat(temp).catch(() => undefined);
    if (current && current.dev === identity.dev && current.ino === identity.ino && !current.isSymbolicLink()) {
      // Unlink the dependency junction before removing the disposable tree.
      await fs.unlink(modules).catch(() => undefined);
      await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
        .catch(error => console.warn('Temporary test cleanup:', error.message));
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
