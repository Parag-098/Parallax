/* Compiles into a private directory. All writes are confined to a fresh fixture. */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');

const distro = process.env.PARALLAX_WSL_DISTRO || 'Ubuntu';
const code = process.env.PARALLAX_WSL_CODE;
const serverSource = process.env.PARALLAX_WSL_SERVER_SOURCE;
const template = process.env.PARALLAX_WSL_PARALLAX_TEMPLATE;
const remoteExtension = process.env.PARALLAX_WSL_REMOTE_EXTENSION;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function wsl(...args) {
  const result = spawnSync('wsl.exe', ['-d', distro, '--exec', ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  if (result.status !== 0) throw Error('WSL command failed: ' + (result.stderr || result.error?.message || result.status));
  return result.stdout.trim();
}
async function until(work, label, seconds = 120) {
  for (let i = 0; i < seconds; i++) {
    try { const result = await work(); if (result) return result; } catch { /* Startup may still be in progress. */ }
    await sleep(1000);
  }
  throw Error('Timed out: ' + label);
}

(async () => {
  if (!code || !remoteExtension || !/^\/var\/tmp\/[A-Za-z0-9_/-]+\/server\/bin\/[a-f0-9]{40}$/.test(serverSource || '') ||
      !/^\/var\/tmp\/[A-Za-z0-9_/-]+\/server\/extensions\/parag-098\.parallax-chronicle-[0-9.]+$/.test(template || '')) {
    throw Error('Set PARALLAX_WSL_CODE, PARALLAX_WSL_SERVER_SOURCE, PARALLAX_WSL_PARALLAX_TEMPLATE and PARALLAX_WSL_REMOTE_EXTENSION.');
  }
  const id = randomUUID().replaceAll('-', '');
  const uid = Number(wsl('/usr/bin/id', '-u'));
  if (!Number.isSafeInteger(uid) || uid <= 0) throw Error('A non-root WSL test user is required.');
  const base = '/var/tmp/parallax-wsl-causal-' + id;
  const unc = '\\\\wsl.localhost\\' + distro + base.replaceAll('/', '\\');
  const unit = 'parallax-wsl-causal-' + id;
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-wsl-causal-'));
  let created = false, service = false, child, browser;
  try {
    wsl('/bin/mkdir', '-m', '700', base); created = true;
    wsl('/bin/mkdir', '-p', base + '/server/bin', base + '/server/extensions', base + '/workspace/.vscode');
    wsl('/bin/ln', '-s', serverSource, base + '/server/bin/' + serverSource.split('/').pop());
    const target = base + '/server/extensions/parag-098.parallax-chronicle-0.1.0';
    wsl('/bin/cp', '-a', template, target);
    const repo = wsl('/usr/bin/wslpath', '-a', '-u', path.resolve(__dirname, '..'));
    const compiled = path.join(profile, 'compiled');
    const build = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', path.resolve(__dirname, '..'), '--outDir', compiled],
      { encoding: 'utf8', windowsHide: true, timeout: 120000 });
    if (build.status !== 0) throw Error('Isolated extension build failed: ' + (build.stdout || build.stderr || build.error?.message));
    const compiledWsl = wsl('/usr/bin/wslpath', '-a', '-u', compiled);
    const overlay = [
      'import pathlib,shutil,sys',
      'src,dst,compiled=map(pathlib.Path,sys.argv[1:])',
      'shutil.copy2(src/"package.json",dst/"package.json")',
      'for f in compiled.glob("*.js"): shutil.copy2(f,dst/"out"/f.name)',
      'shutil.copytree(compiled/"core",dst/"out/core",dirs_exist_ok=True)',
      'for name in ("saxes","xmlchars"): shutil.copytree(src/"node_modules"/name,dst/"node_modules"/name,dirs_exist_ok=True)',
      'shutil.copy2(src/"resources/linux-experiment.py",dst/"resources/linux-experiment.py")'
    ].join('\n');
    await fs.writeFile(path.join(unc, 'overlay.py'), overlay);
    wsl('/usr/bin/python3', '-I', base + '/overlay.py', repo, target, compiledWsl);
    const probeDir = path.join(unc, 'server/extensions/parallax-test.wsl-causal-probe-0.0.1');
    await fs.cp(path.resolve(__dirname, '../test/fixtures/remote-wsl-causal-probe'), probeDir, { recursive: true });
    for (const name of ['broker.py', 'client.py']) {
      await fs.copyFile(path.join(probeDir, name), path.join(unc, name));
    }
    await fs.writeFile(path.join(unc, 'delegate.sh'), [
      '#!/bin/sh', 'set -eu', 'cg="/sys/fs/cgroup$(sed -n "s/^0:://p" /proc/self/cgroup)"',
      'mkdir "$cg/supervisor"', 'echo $$ > "$cg/supervisor/cgroup.procs"',
      'echo "+memory +pids" > "$cg/cgroup.subtree_control"',
      'printf "%s" "$cg" > "$1/probe-cgroup"',
      'exec /usr/bin/python3 -I "$1/broker.py" "$1" "$2"'
    ].join('\n') + '\n');
    const start = spawnSync('wsl.exe', ['-d', distro, '-u', 'root', '--exec', 'systemd-run', '--unit=' + unit,
      '--collect', '--property=Delegate=yes', '--property=RuntimeMaxSec=300', '--uid=' + uid,
      '--setenv=WSL_DISTRO_NAME=' + distro, '--setenv=PARALLAX_TEST_HOOKS=true', '/bin/sh', base + '/delegate.sh', base, serverSource.split('/').pop()],
      { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (start.status !== 0) throw Error('Could not create temporary delegated service: ' + start.stderr);
    service = true;
    const cgroup = await until(async () => (await fs.readFile(path.join(unc, 'probe-cgroup'), 'utf8')).trim(), 'delegated cgroup', 20);
    await until(() => fs.access(path.join(unc, 'broker.sock')).then(() => true, () => false), 'delegated launcher', 20);
    if (!cgroup.startsWith('/sys/fs/cgroup/') || !cgroup.endsWith('/' + unit + '.service')) throw Error('Unexpected delegated cgroup');
    await fs.writeFile(path.join(unc, 'probe-config.json'), JSON.stringify({ cgroup, extensionPath: target }));
    await fs.writeFile(path.join(unc, 'workspace/test_example.py'),
      'import unittest\nfrom pathlib import Path\nclass Example(unittest.TestCase):\n def test_value(self):\n  self.assertEqual(Path("value.txt").read_text(), "good")\n');
    await fs.writeFile(path.join(unc, 'workspace/value.txt'), 'good');
    await fs.writeFile(path.join(unc, 'workspace/test_interaction.py'),
      'import unittest\nfrom pathlib import Path\nclass Interaction(unittest.TestCase):\n def test_combination(self):\n  a = Path("a.txt").read_text()\n  b = Path("b.txt").read_text()\n  self.assertFalse(a == "bad" and b == "bad")\n');
    await fs.writeFile(path.join(unc, 'workspace/a.txt'), 'good');
    await fs.writeFile(path.join(unc, 'workspace/b.txt'), 'good');
    await fs.writeFile(path.join(unc, 'workspace/decoy.txt'), 'original');
    await fs.writeFile(path.join(unc, 'workspace/.vscode/settings.json'), JSON.stringify({ 'parallax.recordingEnabled': false }));
    await fs.mkdir(path.join(profile, 'User'), { recursive: true });
    await fs.writeFile(path.join(profile, 'User/settings.json'), JSON.stringify({ 'parallax.recordingEnabled': false,
      'security.workspace.trust.enabled': false, 'extensions.autoUpdate': false, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off' }));
    const localExtensions = path.join(profile, 'extensions');
    await fs.mkdir(localExtensions);
    await fs.cp(remoteExtension, path.join(localExtensions, path.basename(remoteExtension)), { recursive: true });
    // The WSL extension otherwise starts the server under the user's default home.
    const launchScript = path.join(localExtensions, path.basename(remoteExtension), 'scripts/wslServer.sh');
    const original = await fs.readFile(launchScript, 'utf8');
    const binLine = 'VSCODE_REMOTE_BIN="$HOME/$DATAFOLDER/bin"';
    const launchLine = '"$VSCODE_REMOTE_BIN/$COMMIT/bin/$SERVER_APPNAME" "$@"';
    if (!original.includes(binLine) || !original.includes(launchLine)) throw Error('Unsupported WSL extension launcher');
    const isolated = original.replace(binLine, 'VSCODE_REMOTE_BIN="' + base + '/server/bin"')
      .replace(launchLine, 'exec /usr/bin/python3 -I "' + base + '/client.py" "' + base + '" "$@"');
    await fs.writeFile(launchScript, isolated);
    const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
    const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
    child = spawn(code, ['--user-data-dir', profile, '--extensions-dir', localExtensions, '--remote', 'wsl+' + distro,
      '--folder-uri', 'vscode-remote://wsl+' + distro + base + '/workspace', '--remote-debugging-port=' + port,
      '--skip-welcome', '--skip-release-notes', '--disable-gpu'], { stdio: 'ignore', windowsHide: true,
      env: { ...process.env, VSCODE_AGENT_FOLDER: base + '/server', WSLENV: 'VSCODE_AGENT_FOLDER' } });
    browser = await until(() => chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 1000 }), 'VS Code CDP');
    const result = await until(async () => JSON.parse(await fs.readFile(path.join(unc, 'probe-result.json'), 'utf8')),
      'remote extension probe', 300);
    if (!result.ok) throw Error('Remote probe failed: ' + JSON.stringify(result));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child && child.exitCode === null) child.kill();
    if (service) {
      const stopped = spawnSync('wsl.exe', ['-d', distro, '-u', 'root', '--exec', 'systemctl', 'stop', unit + '.service'], { windowsHide: true });
      if (stopped.status !== 0) { console.warn('Could not stop owned test service:', unit); created = false; }
    }
    if (created) {
      try {
        wsl('/usr/bin/python3', '-I', '-c',
          'import os,shutil,sys; p=sys.argv[1]; assert p.startswith("/var/tmp/parallax-wsl-causal-") and len(p.rsplit("-",1)[1])==32 and os.path.realpath(p)==p; shutil.rmtree(p)', base);
      } catch (error) { console.warn('Could not remove owned WSL fixture:', base, error.message); }
    }
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => {});
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
