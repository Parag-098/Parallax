import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { hashContent } from '../../src/core/content';

/** Exercise the installed extension itself, with a separate development harness. */
export async function run(): Promise<void> {
  const id = process.env.PARALLAX_VSIX_EXTENSION_ID;
  const installed = process.env.PARALLAX_VSIX_INSTALLED_PATH;
  const storage = process.env.PARALLAX_VSIX_STORAGE;
  const workspace = vscode.workspace.workspaceFolders?.[0];
  assert.ok(id && installed && storage && workspace, 'An isolated installed-extension fixture is required');
  const extension = vscode.extensions.getExtension(id);
  assert.ok(extension, 'The installed extension must be discoverable');
  const canonical = async (location: string) => {
    const real = await fs.realpath(location);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  assert.equal(await canonical(extension.extensionPath), await canonical(installed),
    'The extension must load from the installed VSIX directory');
  await extension.activate();
  assert.ok(extension.isActive, 'The installed extension must activate');
  const waitForEvent = async (predicate: (event: { kind?: string; path?: string; contentHash?: string }) => boolean) => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const directories = await fs.readdir(storage).catch(() => [] as string[]);
      for (const directory of directories.filter(name => /^[a-f0-9]{64}$/.test(name))) {
        const root = path.join(storage, directory);
        for (const name of (await fs.readdir(root)).filter(item => /^events-.*\.jsonl$/.test(item))) {
          const contents = await fs.readFile(path.join(root, name), 'utf8');
          for (const row of contents.split('\n').filter(Boolean)) {
            try { if (predicate(JSON.parse(row) as { kind?: string; path?: string; contentHash?: string })) return; }
            catch { /* A concurrent append may be incomplete. */ }
          }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('The installed extension did not persist the expected event');
  };
  await vscode.commands.executeCommand('parallax.startRecording');
  await waitForEvent(event => event.kind === 'workspace-baseline');
  const content = 'export const installedSmoke = true;\n';
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(workspace.uri, 'installed-smoke.ts'), Buffer.from(content));
  await waitForEvent(event => event.path === 'installed-smoke.ts' && event.contentHash === hashContent(content));
  await vscode.commands.executeCommand('parallax.stopRecording');
  await waitForEvent(event => event.kind === 'session-end');
  console.log('Installed VSIX activation, recording and shutdown verified.');
}
