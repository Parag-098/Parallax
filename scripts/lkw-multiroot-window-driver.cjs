// Test-only wrapper copied into a disposable extension directory.
const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const original = require('./out/extension.js');
const { readLastKnownWorkingStatePreviewChildMarker } = require('./out/core/lastKnownWorkingStatePreview.js');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const exists = file => fs.access(file).then(() => true, () => false);
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

async function historyInventory(directory) {
  const result = {};
  async function visit(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && /^(?:events-.*\.jsonl|verification-v1\.jsonl|verification-history-links-v1\.jsonl)$/.test(entry.name))
        result[path.relative(directory, file)] = createHash('sha256').update(await fs.readFile(file)).digest('hex');
    }
  }
  await visit(directory);
  return result;
}

async function waitFor(check, label) {
  const end = Date.now() + 90000;
  while (Date.now() < end) { if (await check()) return; await sleep(200); }
  throw new Error('Timed out: ' + label);
}

async function run(context) {
  const control = process.env.PARALLAX_LKW_MULTI_CONTROL;
  if (!control) return;
  const config = JSON.parse(await fs.readFile(path.join(control, 'config.json'), 'utf8'));
  const folders = vscode.workspace.workspaceFolders || [];
  const signal = (name, value) => fs.writeFile(path.join(control, name + '.json'), JSON.stringify(value));
  const warnings = [], errors = [], originals = new Map();
  const patch = (name, fn) => {
    originals.set(name, Object.getOwnPropertyDescriptor(vscode.window, name));
    Object.defineProperty(vscode.window, name, { configurable: true, value: fn });
  };
  patch('showQuickPick', async items => items.find(item => item.profile?.id === 'lkw-native-probe') ||
    items.find(item => item.folder) || items.find(item => item.state?.profileId === 'lkw-native-probe'));
  patch('showWarningMessage', async (...args) => {
    warnings.push(String(args[0]));
    return args.find(value => ['Run verification', 'Open Historical Copy', 'Delete Isolated Copy'].includes(value));
  });
  patch('showErrorMessage', async message => { errors.push(String(message)); });
  patch('showInformationMessage', async (_message, ...actions) =>
    actions.includes('Open passing state') ? 'Open passing state' : undefined);
  try {
    const source = folders.length === config.origins.length &&
      folders.every(folder => config.origins.some(origin => same(folder.uri.fsPath, origin)));
    if (source) {
      assert.equal(vscode.workspace.isTrusted, true);
      await vscode.commands.executeCommand('parallax.startRecording');
      await vscode.commands.executeCommand('parallax.runVerification');
      await vscode.commands.executeCommand('parallax.stopRecording');
      assert.deepEqual(errors, []);
      await signal('history-before', await historyInventory(context.globalStorageUri.fsPath));
      await vscode.commands.executeCommand('parallax.locateLastKnownWorkingState');
      assert.deepEqual(errors, []);
      await waitFor(() => exists(path.join(control, 'target-closed')), 'target window close');
      await vscode.commands.executeCommand('parallax.cleanupLastKnownWorkingStatePreview');
      assert.deepEqual(errors, []);
      await signal('complete', { history: await historyInventory(context.globalStorageUri.fsPath) });
      await vscode.commands.executeCommand('workbench.action.closeWindow');
    } else {
      assert.equal(folders.length, config.origins.length, 'preview has the same number of roots');
      const workspaceFile = vscode.workspace.workspaceFile;
      assert.equal(workspaceFile?.scheme, 'file');
      const root = path.dirname(workspaceFile.fsPath);
      for (let i = 0; i < config.origins.length; i++) {
        const uri = vscode.Uri.file(config.origins[i]).toString();
        const name = 'root-' + createHash('sha256').update(uri, 'utf8').digest('hex').slice(0, 12);
        const folder = folders.find(item => same(item.uri.fsPath, path.join(root, name)));
        assert.ok(folder, 'expected generated root ' + name);
        assert.ok(await readLastKnownWorkingStatePreviewChildMarker(folder.uri.fsPath, undefined, workspaceFile.fsPath));
        assert.equal(await fs.readFile(path.join(folder.uri.fsPath, 'example.ts'), 'utf8'), config.contents[i]);
      }
      await vscode.commands.executeCommand('parallax.startRecording');
      assert.ok(warnings.some(message => message.includes('recording is disabled in this isolated historical copy')));
      for (const folder of folders) await fs.writeFile(path.join(folder.uri.fsPath, 'target-edit.ts'), 'export const preview = true;\n');
      await sleep(2000);
      await signal('target-ready', { root, warnings, history: await historyInventory(context.globalStorageUri.fsPath) });
      await waitFor(() => exists(path.join(control, 'close-target')), 'close request');
      await vscode.commands.executeCommand('workbench.action.closeWindow');
    }
  } finally {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(vscode.window, name, descriptor);
      else Reflect.deleteProperty(vscode.window, name);
    }
  }
}

exports.activate = async context => {
  const api = await original.activate(context);
  void run(context).catch(async error => {
    const control = process.env.PARALLAX_LKW_MULTI_CONTROL;
    if (control) await fs.writeFile(path.join(control, 'failure.json'), JSON.stringify({ error: String(error), stack: error.stack }));
  });
  return api;
};
exports.deactivate = () => original.deactivate?.();
