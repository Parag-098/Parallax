import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath } from '@vscode/test-electron';
import { extensionIdentifier } from '../../src/core/extensionSettings';
import { runHostTests } from './run-host-tests';

/** Run a child without shell interpretation of paths or arguments. */
function run(executable: string, args: string[], env: NodeJS.ProcessEnv = process.env, capture = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, shell: false, windowsHide: true,
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
    let output = '';
    if (capture) child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 1024 * 1024) { child.kill(); reject(new Error('VS Code CLI output exceeds its limit')); }
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code !== 0) reject(new Error(`Acceptance child failed (${signal ?? code ?? 'unknown'})`));
      else resolve(output);
    });
  });
}

async function regularFile(file: string): Promise<boolean> {
  try { return (await fs.stat(file)).isFile(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

async function removeOwnedDirectory(root: string, owned: { dev: number; ino: number }): Promise<void> {
  const current = await fs.lstat(root);
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== owned.dev || current.ino !== owned.ino)
    throw new Error('Acceptance temporary directory changed; refusing cleanup');
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}

/** Windows code.cmd invokes Electron as Node. Invoke that executable directly to avoid cmd quoting. */
async function cliCommand(executable: string): Promise<{ executable: string; args: string[]; env: NodeJS.ProcessEnv }> {
  if (process.platform !== 'win32') return {
    executable: resolveCliPathFromVSCodeExecutablePath(executable), args: [], env: process.env,
  };
  const root = path.dirname(executable), candidates = [path.join(root, 'resources', 'app', 'out', 'cli.js')];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[a-f0-9]{10,40}$/i.test(entry.name))
      candidates.push(path.join(root, entry.name, 'resources', 'app', 'out', 'cli.js'));
  }
  const found: string[] = [];
  for (const candidate of candidates) if (await regularFile(candidate)) found.push(candidate);
  if (found.length !== 1) throw new Error('Could not identify the VS Code CLI entry point');
  // Older Windows builds require this flag, as in their bundled code.cmd.
  const args = found[0] === candidates[0] ? [found[0]!, '--ms-enable-electron-run-as-node'] : [found[0]!];
  return { executable, args, env: { ...process.env, VSCODE_DEV: '', ELECTRON_RUN_AS_NODE: '1' } };
}

async function main(): Promise<void> {
  if (process.argv.length !== 3 || !process.argv[2]) throw new Error('Pass exactly one VSIX path');
  const input = path.resolve(process.argv[2]);
  if (path.extname(input).toLowerCase() !== '.vsix' || !await regularFile(input)) throw new Error('VSIX file is unavailable');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-vsix-acceptance-'));
  const owned = await fs.lstat(root);
  try {
    const profile = path.join(root, 'profile'), extensions = path.join(profile, 'extensions');
    const candidate = path.join(root, 'candidate.vsix');
    await fs.mkdir(extensions, { recursive: true });
    await fs.copyFile(input, candidate);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(candidate)) hash.update(chunk as Buffer);
    const checksum = hash.digest('hex');
    console.log(`Testing VSIX SHA-256 ${checksum}`);
    const code = process.env.PARALLAX_VSCODE_EXECUTABLE || await downloadAndUnzipVSCode({
      version: process.env.PARALLAX_VSCODE_VERSION || '1.150.0',
    });
    const cli = await cliCommand(code);
    const profileArgs = ['--user-data-dir', path.join(profile, 'user-data'), '--extensions-dir', extensions];
    await run(cli.executable, [...cli.args, ...profileArgs, '--install-extension', candidate], cli.env);
    const manifest = JSON.parse(await fs.readFile(path.resolve(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as
      { publisher: string; name: string; version: string };
    const id = extensionIdentifier(manifest);
    const listing = await run(cli.executable, [...cli.args, ...profileArgs, '--list-extensions', '--show-versions'], cli.env, true);
    if (!listing.split(/\r?\n/).some(line => line.trim().toLowerCase() === `${id}@${manifest.version}`.toLowerCase()))
      throw new Error('The expected extension version was not installed');
    const matches: string[] = [];
    for (const entry of await fs.readdir(extensions, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.toLowerCase().startsWith(`${id.toLowerCase()}-`)) continue;
      const directory = path.join(extensions, entry.name);
      const installed = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8')) as typeof manifest;
      if (extensionIdentifier(installed) === id && installed.version === manifest.version) matches.push(directory);
    }
    if (matches.length !== 1) throw new Error('Could not identify exactly one installed extension');
    // Activate the installed extension from the real extensions directory before
    // using the separate copied harness for the larger interactive test suite.
    const harness = path.join(root, 'activation-harness'), workspace = path.join(root, 'smoke-workspace');
    const smokeUser = path.join(root, 'smoke-user');
    await fs.mkdir(harness);
    await fs.writeFile(path.join(harness, 'package.json'), JSON.stringify({
      name: 'activation-harness', publisher: 'parallax-validation', version: '1.0.0',
      engines: { vscode: '^1.85.0' }, main: './extension.js',
    }));
    await fs.writeFile(path.join(harness, 'extension.js'), 'exports.activate = () => {};\n');
    await fs.mkdir(path.join(workspace, '.vscode'), { recursive: true });
    await fs.writeFile(path.join(workspace, '.vscode', 'settings.json'),
      JSON.stringify({ 'parallax.recordingEnabled': false, 'parallax.debounceMs': 0 }));
    await runHostTests({
      vscodeExecutablePath: code, extensionDevelopmentPath: harness,
      extensionTestsPath: path.join(__dirname, 'installedActivation.js'),
      extensionTestsEnv: {
        PARALLAX_VSIX_EXTENSION_ID: id, PARALLAX_VSIX_INSTALLED_PATH: matches[0],
        PARALLAX_VSIX_STORAGE: path.join(smokeUser, 'User', 'globalStorage', id),
      },
      launchArgs: [workspace, '--user-data-dir', smokeUser, '--extensions-dir', extensions, '--disable-gpu'],
    });
    await run(process.execPath, [path.join(__dirname, 'run-installed.js')], {
      ...process.env, PARALLAX_INSTALLED_EXTENSION: matches[0], PARALLAX_INSTALL_PROFILE: profile,
      VSCODE_EXECUTABLE: code,
    });
    console.log('Isolated installed-VSIX host acceptance passed.');
  } finally {
    // Only remove the unique directory created by this process.
    await removeOwnedDirectory(root, owned);
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
