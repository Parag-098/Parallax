// Run the real multi-root preview lifecycle in an isolated VS Code profile.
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
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-lkw-multi-window-'));
  const identity = await fs.lstat(temp, { bigint: true });
  const origins = ['one', 'two'].map(name => path.join(temp, name));
  const control = path.join(temp, 'control'), user = path.join(temp, 'user');
  const extensions = path.join(temp, 'extensions'), temporary = path.join(temp, 'tmp');
  const installed = path.join(extensions, 'parag-098.parallax-chronicle-0.1.0');
  const modules = path.join(installed, 'node_modules');
  let child, port, stderr = '';
  const read = async name => JSON.parse(await fs.readFile(path.join(control, name + '.json'), 'utf8'));
  const exists = name => fs.access(path.join(control, name + '.json')).then(() => true, () => false);
  async function until(check, label) {
    const end = Date.now() + 120000;
    while (Date.now() < end) {
      if (await exists('failure')) throw new Error('Driver failed: ' + JSON.stringify(await read('failure')));
      const value = await check().catch(() => undefined);
      if (value) return value;
      if (child?.exitCode != null) throw new Error('VS Code exited: ' + stderr);
      await sleep(250);
    }
    throw new Error('Timed out: ' + label + '\n' + stderr);
  }
  async function windows() {
    const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1500) });
    return (await response.json()).filter(item => item.type === 'page' && item.url.includes('workbench'));
  }
  try {
    for (const dir of [...origins, control, temporary, installed, path.join(user, 'User')])
      await fs.mkdir(dir, { recursive: true });
    const contents = ['export const first = 1;\n', 'export const second = 2;\n'];
    for (let i = 0; i < origins.length; i++) await fs.writeFile(path.join(origins[i], 'example.ts'), contents[i]);
    const workspace = path.join(temp, 'origin.code-workspace');
    await fs.writeFile(workspace, JSON.stringify({ folders: origins.map(folder => ({ path: folder })) }));
    await fs.writeFile(path.join(control, 'config.json'), JSON.stringify({ origins, contents }));
    await fs.writeFile(path.join(user, 'User', 'settings.json'), JSON.stringify({
      'workbench.startupEditor': 'none', 'extensions.autoUpdate': false, 'update.mode': 'none',
      'telemetry.telemetryLevel': 'off', 'security.workspace.trust.enabled': false,
      'parallax.recordingEnabled': true, 'parallax.verificationEnabled': true,
      'parallax.verificationProfiles': [{ id: 'lkw-native-probe', label: 'Isolated test probe',
        program: process.execPath, args: ['-e', 'process.exit(0)'], cwd: '.', timeoutMs: 10000 }]
    }));
    const build = process.env.PARALLAX_LKW_BUILD_DIR || path.join(root, 'out');
    await fs.cp(build, path.join(installed, 'out'), { recursive: true });
    for (const name of ['media', 'resources'])
      await fs.cp(path.join(root, name), path.join(installed, name), { recursive: true });
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
    manifest.main = './lkw-multi-test-driver.cjs';
    await fs.writeFile(path.join(installed, 'package.json'), JSON.stringify(manifest));
    await fs.copyFile(path.join(__dirname, 'lkw-multiroot-window-driver.cjs'), path.join(installed, 'lkw-multi-test-driver.cjs'));
    await fs.symlink(path.join(root, 'node_modules'), modules, process.platform === 'win32' ? 'junction' : 'dir');
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    child = spawn(executable, [workspace, '--new-window', '--user-data-dir', user, '--extensions-dir', extensions,
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port, '--skip-welcome', '--skip-release-notes'],
    { env: { ...process.env, TEMP: temporary, TMP: temporary, PARALLAX_LKW_MULTI_CONTROL: control },
      stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
    await until(() => exists('history-before'), 'source verification');
    await until(() => exists('target-ready'), 'multi-root preview activation');
    const target = await read('target-ready'), history = await read('history-before');
    assert.ok(Object.keys(history).some(name => name.includes('events-')));
    assert.deepEqual(target.history, history, 'preview activation and edits must not write history');
    assert.equal(path.dirname(await fs.realpath(target.root)), await fs.realpath(temporary));
    await until(async () => (await windows()).length >= 2, 'two workbench windows');
    await fs.writeFile(path.join(control, 'close-target'), 'close');
    await until(async () => (await windows()).length === 1, 'preview window closed');
    await fs.writeFile(path.join(control, 'target-closed'), 'closed');
    await until(() => exists('complete'), 'source cleanup');
    const complete = await read('complete');
    assert.deepEqual(complete.history, history, 'cleanup must not change history');
    await assert.rejects(fs.access(target.root), { code: 'ENOENT' });
    for (let i = 0; i < origins.length; i++) {
      assert.equal(await fs.readFile(path.join(origins[i], 'example.ts'), 'utf8'), contents[i]);
      await assert.rejects(fs.access(path.join(origins[i], 'target-edit.ts')), { code: 'ENOENT' });
    }
    console.log('Real multi-root preview opened, blocked recording, closed and cleaned without changing source roots.');
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else { child.once('exit', resolve); setTimeout(resolve, 5000); }
    });
  } finally {
    if (child && child.exitCode === null) { child.kill(); await sleep(1500); }
    const current = await fs.lstat(temp, { bigint: true }).catch(() => undefined);
    if (current && current.dev === identity.dev && current.ino === identity.ino && !current.isSymbolicLink()) {
      await fs.unlink(modules).catch(() => undefined);
      await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
        .catch(error => console.warn('Temporary test cleanup:', error.message));
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
