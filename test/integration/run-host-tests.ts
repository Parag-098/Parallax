import { spawn } from 'child_process';
import { downloadAndUnzipVSCode, runTests, TestOptions, TestRunFailedError } from '@vscode/test-electron';
import { getProfileArguments, killTree } from '@vscode/test-electron/out/util';

/** Preserve test-electron's launch options while avoiding cmd.exe argument parsing on Windows. */
export async function runHostTests(options: TestOptions): Promise<number> {
  if (process.platform !== 'win32') return runTests(options);
  const executable = options.vscodeExecutablePath ?? await downloadAndUnzipVSCode(options);
  const development = Array.isArray(options.extensionDevelopmentPath)
    ? options.extensionDevelopmentPath : [options.extensionDevelopmentPath];
  const args = [
    ...(options.launchArgs ?? []), '--no-sandbox', '--disable-gpu-sandbox', '--disable-updates',
    '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust',
    `--extensionTestsPath=${options.extensionTestsPath}`,
    ...development.map(directory => `--extensionDevelopmentPath=${directory}`),
  ];
  if (!options.reuseMachineInstall) args.push(...getProfileArguments(args));
  const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: 'inherit',
    env: { ...process.env, ...options.extensionTestsEnv } });
  let interrupted = false;
  const interrupt = () => {
    if (!interrupted) { interrupted = true; child.kill('SIGINT'); }
    else if (child.pid) void killTree(child.pid, true).catch(error => console.error('Could not terminate the test host tree', error));
  };
  process.on('SIGINT', interrupt);
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        console.log(`Exit code:   ${code ?? signal}`);
        if (code === 0 && !interrupted) resolve(0);
        else reject(new TestRunFailedError(code ?? undefined, signal ?? undefined));
      });
    });
  } finally { process.removeListener('SIGINT', interrupt); }
}
