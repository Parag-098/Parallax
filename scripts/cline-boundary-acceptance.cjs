// Real Cline extension test in a disposable VS Code profile. Supply the pinned VSIX locally.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const syncFs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { clineHookSetupFiles } = require('../out/core/clineHookSetup');
const root = path.resolve(__dirname, '..');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const pinnedHash = '73f3977fff0746239c4d1084d25168e78b7d9777cff014c726e8cece2b9bec87';
function waitForExit(child, timeout) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); child.removeListener('exit', done); resolve(); };
    const timer = setTimeout(done, timeout);
    child.once('exit', done);
    if (child.exitCode !== null || child.signalCode !== null) done();
  });
}

async function main() {
  assert.equal(process.platform, 'win32', 'This probe currently supports Windows only');
  const executable = process.env.PARALLAX_VSCODE_EXECUTABLE, vsix = process.env.PARALLAX_CLINE_VSIX;
  assert.ok(executable && path.isAbsolute(executable) && vsix && path.isAbsolute(vsix),
    'Set PARALLAX_VSCODE_EXECUTABLE and PARALLAX_CLINE_VSIX to absolute paths');
  assert.equal(sha(await fs.readFile(vsix)), pinnedHash, 'Expected Open VSX Cline 4.1.30');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-cline-host-'));
  const identity = await fs.lstat(temp);
  const workspace = path.join(temp, 'workspace'), user = path.join(temp, 'user');
  const extensions = path.join(temp, 'extensions'), driver = path.join(temp, 'driver');
  const storage = path.join(temp, 'storage'), configDir = path.join(storage, 'black-box');
  let child, server, modelRequests = 0;
  try {
    for (const dir of [workspace, path.join(user, 'User'), extensions, driver, configDir,
      path.join(temp, 'home', 'Documents'), path.join(temp, 'tmp')]) await fs.mkdir(dir, { recursive: true });
    await promisify(execFile)('tar', ['-xf', vsix, '-C', temp]);
    const cline = path.join(extensions, 'saoudrizwan.claude-dev-4.1.30');
    await fs.rename(path.join(temp, 'extension'), cline);
    const manifestPath = path.join(cline, 'package.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    manifest.main = './parallax-isolated-entry.cjs';
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    await fs.copyFile(path.join(__dirname, 'cline-boundary-guard.cjs'), path.join(cline, 'guard.cjs'));
    await fs.writeFile(path.join(cline, 'parallax-isolated-entry.cjs'),
      "require('./guard.cjs'); module.exports = require('./dist/extension.js');\n");
    // The public Cline API has no cancel method. Expose the same controller method
    // used by its UI in this pinned, temporary copy only.
    const bundlePath = path.join(cline, 'dist', 'extension.js');
    const bundle = await fs.readFile(bundlePath, 'utf8');
    const apiMarker = 'function TOu(t){return{startNewTask:';
    assert.equal(bundle.split(apiMarker).length, 2, 'Pinned Cline API marker changed');
    await fs.writeFile(bundlePath, bundle.replace(apiMarker,
      'function TOu(t){return{__parallaxTestCancel:()=>t.cancelTask(),startNewTask:'));
    await fs.writeFile(path.join(driver, 'package.json'), JSON.stringify({ name: 'parallax-cline-probe',
      publisher: 'parallax-test', version: '1.0.0', engines: { vscode: '^1.85.0' }, main: './empty.cjs' }));
    await fs.writeFile(path.join(driver, 'empty.cjs'), 'exports.activate = () => {};');
    await fs.copyFile(path.join(__dirname, 'cline-boundary-driver.cjs'), path.join(driver, 'test.cjs'));
    const id = sha('isolated-cline-workspace');
    const configPath = path.join(configDir, 'cline-hook-config-v1.json');
    await fs.writeFile(configPath, JSON.stringify({ schemaVersion: 1, adapter: 'cline', workspaceId: id,
      rootPathHash: sha(await fs.realpath(workspace)) }));
    await fs.writeFile(path.join(configDir, 'agent-hook-control-v1.json'),
      JSON.stringify({ schemaVersion: 1, workspaceId: id, enabled: true, updatedAt: Date.now() }));
    const hooks = path.join(workspace, '.clinerules', 'hooks');
    await fs.mkdir(hooks, { recursive: true });
    for (const [name, content] of Object.entries(clineHookSetupFiles(root, configPath)))
      await fs.writeFile(path.join(hooks, name), content, { mode: 0o700 });
    server = http.createServer((request, response) => {
      modelRequests++;
      request.resume();
      if (syncFs.existsSync(path.join(temp, 'hold'))) {
        syncFs.writeFileSync(path.join(temp, 'held-request'), 'started');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const chunk = delta => ({ id: 'local-probe', object: 'chat.completion.chunk', created: 1, model: 'local-probe',
        choices: [{ index: 0, delta, finish_reason: null }] });
      response.write('data: ' + JSON.stringify(chunk({ role: 'assistant', content: 'Hello.' })) + '\n\n');
      response.write('data: ' + JSON.stringify({ ...chunk({}),
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n');
      response.end('data: [DONE]\n\n');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const clineData = path.join(temp, 'cline-data');
    await fs.mkdir(clineData);
    await fs.writeFile(path.join(clineData, 'globalState.json'), JSON.stringify({ hooksEnabled: true,
      welcomeViewCompleted: true, isNewUser: false, mode: 'act', actModeApiProvider: 'openai', planModeApiProvider: 'openai',
      openAiBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
      actModeOpenAiModelId: 'local-probe', planModeOpenAiModelId: 'local-probe' }));
    await fs.writeFile(path.join(clineData, 'secrets.json'), JSON.stringify({ openAiApiKey: 'local-probe' }), { mode: 0o600 });
    await fs.mkdir(path.join(clineData, 'settings'));
    await fs.writeFile(path.join(clineData, 'settings', 'providers.json'), JSON.stringify({ version: 1,
      lastUsedProvider: 'openai-compatible', providers: { 'openai-compatible': { settings: {
        provider: 'openai-compatible', apiKey: 'local-probe',
        baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' },
        model: 'local-probe', updatedAt: new Date().toISOString() } } }), { mode: 0o600 });
    await fs.writeFile(path.join(clineData, 'settings', 'trusted-workspaces.json'),
      JSON.stringify({ trustedWorkspaces: [await fs.realpath(workspace)] }));
    await fs.writeFile(path.join(user, 'User', 'settings.json'), JSON.stringify({
      'telemetry.telemetryLevel': 'off', 'extensions.autoUpdate': false, 'update.mode': 'none',
      'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none',
    }));
    child = spawn(executable, [workspace, '--new-window', '--user-data-dir', user, '--extensions-dir', extensions,
      '--disable-workspace-trust', '--disable-updates', '--skip-welcome', '--skip-release-notes',
      '--extensionDevelopmentPath=' + driver, '--extensionTestsPath=' + path.join(driver, 'test.cjs')],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: {
      ...Object.fromEntries(['SystemRoot', 'WINDIR', 'ComSpec', 'PATH', 'PATHEXT', 'PROCESSOR_ARCHITECTURE']
        .filter(key => process.env[key]).map(key => [key, process.env[key]])),
      USERPROFILE: path.join(temp, 'home'), HOME: path.join(temp, 'home'), TEMP: path.join(temp, 'tmp'),
      APPDATA: path.join(temp, 'appdata'), LOCALAPPDATA: path.join(temp, 'localappdata'), DO_NOT_TRACK: '1',
      TMP: path.join(temp, 'tmp'), PARALLAX_CLINE_PROBE: temp, PARALLAX_CLINE_NODE: process.execPath,
      CLINE_DATA_DIR: clineData,
      PARALLAX_CLINE_DOCUMENTS: path.join(temp, 'home', 'Documents') } });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    const end = Date.now() + 90000;
    let result;
    while (Date.now() < end) {
      try { result = JSON.parse(await fs.readFile(path.join(temp, 'result.json'), 'utf8')); break; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (child.exitCode !== null) throw new Error('VS Code exited: ' + stderr);
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    const slots = path.join(storage, 'cline-task-boundaries-v1');
    const names = await fs.readdir(slots).catch(() => []);
    const rows = await Promise.all(names.filter(name => /^\d+\.json$/.test(name))
      .map(async name => JSON.parse(await fs.readFile(path.join(slots, name), 'utf8'))));
    if (!result?.ok) {
      const logs = await fs.readdir(path.join(user, 'logs'), { recursive: true }).catch(() => []);
      const log = logs.find(name => name.endsWith('Cline.log'));
      const lines = log ? (await fs.readFile(path.join(user, 'logs', log), 'utf8')).split('\n')
        .filter(line => /ERROR|WARN|HooksAdapter|SdkController.*(config|failed|error)/i.test(line)).slice(-12) : [];
      throw new Error('Cline driver failed: ' + JSON.stringify({ result, kinds: rows.map(row => row.kind), modelRequests, lines }));
    }
    assert.ok(rows.filter(row => row.kind === 'task-started').length >= 2 &&
      rows.some(row => row.kind === 'task-completed') && rows.some(row => row.kind === 'task-cancelled'),
    'Cline boundary delivery incomplete; local model requests=' + modelRequests);
    const starts = rows.filter(row => row.kind === 'task-started');
    for (const end of rows.filter(row => row.kind === 'task-completed' || row.kind === 'task-cancelled'))
      assert.ok(starts.some(start => start.taskKey === end.taskKey), 'End must match a started task');
    assert.notEqual(rows.find(row => row.kind === 'task-completed').taskKey,
      rows.find(row => row.kind === 'task-cancelled').taskKey, 'Completion and cancellation must be separate tasks');
    assert.ok(modelRequests >= 2, 'Expected two local provider requests');
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(),
      ['schemaVersion', 'adapter', 'workspaceId', 'observationId', 'taskKey', 'kind', 'observedAt'].sort());
    console.log('Cline 4.1.30 delivered start, completion and cancellation through isolated source hooks');
  } finally {
    if (server) { server.closeAllConnections(); server.close(); }
    if (child && child.exitCode === null && child.signalCode === null) {
      await waitForExit(child, 15000);
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        if (process.platform === 'win32') await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']).catch(() => {});
        else child.kill();
        await waitForExit(child, 5000);
      }
    }
    const current = await fs.lstat(temp);
    assert.ok(current.isDirectory() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino &&
      path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith('parallax-cline-host-'), 'Unsafe cleanup target');
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
