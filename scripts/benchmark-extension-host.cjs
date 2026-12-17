// Measure activation and idle extension-host memory in an isolated installed VSIX.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

async function run(executable, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, windowsHide: true, stdio: 'inherit' });
    const timer = setTimeout(() => { child.kill(); reject(new Error('VS Code benchmark timed out')); }, 90000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`VS Code exited ${code}`)); });
  });
}

async function main() {
  const executable = process.env.PARALLAX_VSCODE_EXECUTABLE;
  const vsix = process.argv[2];
  if (!executable || !path.isAbsolute(executable) || !vsix) throw new Error('Provide an absolute VS Code executable and a VSIX path');
  const tempBase = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(tempBase, 'parallax-host-benchmark-'));
  const identity = await fs.lstat(root);
  try {
    const user = path.join(root, 'user'), extensions = path.join(root, 'extensions');
    await fs.mkdir(path.join(user, 'User'), { recursive: true });
    await fs.mkdir(extensions);
    await fs.writeFile(path.join(user, 'User', 'settings.json'), JSON.stringify({
      'parallax.recordingEnabled': false, 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
      'extensions.autoUpdate': false, 'workbench.startupEditor': 'none'
    }));
    const candidates = [path.join(path.dirname(executable), 'resources', 'app', 'out', 'cli.js')];
    for (const entry of await fs.readdir(path.dirname(executable), { withFileTypes: true })) {
      if (entry.isDirectory() && /^[a-f0-9]{10,40}$/i.test(entry.name))
        candidates.push(path.join(path.dirname(executable), entry.name, 'resources', 'app', 'out', 'cli.js'));
    }
    const cli = [];
    for (const candidate of candidates) if ((await fs.stat(candidate).catch(() => undefined))?.isFile()) cli.push(candidate);
    assert.equal(cli.length, 1, 'Expected one VS Code CLI entry point');
    const env = { ...process.env, VSCODE_DEV: '', ELECTRON_RUN_AS_NODE: '1' };
    await run(executable, [cli[0], '--user-data-dir', user, '--extensions-dir', extensions, '--install-extension', path.resolve(vsix)], env);
    const harnessDir=path.join(root,'harness'),workspace=path.join(root,'workspace');
    await fs.mkdir(harnessDir);await fs.mkdir(workspace);
    await fs.writeFile(path.join(harnessDir,'package.json'),JSON.stringify({name:'activation-harness',publisher:'parallax-validation',
      version:'1.0.0',engines:{vscode:'^1.85.0'},main:'./extension.js'}));
    await fs.writeFile(path.join(harnessDir,'extension.js'),'exports.activate=()=>{};');
    const harness = path.join(root, 'benchmark.js'), result = path.join(root, 'result.json');
    await fs.writeFile(harness, `
const vscode = require('vscode');
const fs = require('fs/promises');
const { performance } = require('perf_hooks');
exports.run = async () => {
 const extension = vscode.extensions.getExtension('parag-098.parallax-chronicle');
 if (!extension) throw new Error('Installed extension not found');
 const alreadyActive = extension.isActive, before = process.memoryUsage();
 const start = performance.now();
 await extension.activate();
 const activationMs = alreadyActive ? null : +(performance.now() - start).toFixed(2);
 const after = process.memoryUsage();
 await new Promise(resolve => setTimeout(resolve, 3000));
 await fs.writeFile(process.env.PARALLAX_BENCHMARK_OUTPUT, JSON.stringify({
  alreadyActive, activationMs, before, after, idle: process.memoryUsage(), idleWaitMs: 3000,
  vscode: vscode.version, platform: process.platform, node: process.version,
  scope: 'Shared VS Code extension host process, not extension-exclusive memory'
 }));
};`);
    const hostEnv = { ...process.env, PARALLAX_BENCHMARK_OUTPUT: result, VSCODE_DEV: '' };
    delete hostEnv.ELECTRON_RUN_AS_NODE;
    await run(executable, [workspace,'--user-data-dir', user, '--extensions-dir', extensions,
      '--extensionDevelopmentPath='+harnessDir,'--extensionTestsPath=' + harness,
      '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'], hostEnv);
    console.log(await fs.readFile(result, 'utf8'));
  } finally {
    const current = await fs.lstat(root);
    assert.ok(current.isDirectory() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino);
    assert.equal(await fs.realpath(root), root);
    assert.equal(path.dirname(root), tempBase);
    await fs.rm(root, { recursive: true, force: true, maxRetries:10, retryDelay:250 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
