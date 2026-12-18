// Test-only wrapper copied into an isolated extension directory by the harness.
const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const original = require('./out/extension.js');
const { readLastKnownWorkingStatePreviewMarker } = require('./out/core/lastKnownWorkingStatePreview.js');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const exists = file => fs.access(file).then(() => true, () => false);
async function historyInventory(directory) {
  const result = {};
  async function visit(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && /^(?:events-.*\.jsonl|verification-v1\.jsonl|verification-history-links-v1\.jsonl)$/.test(entry.name))
        result[path.relative(directory, file)] = require('node:crypto').createHash('sha256').update(await fs.readFile(file)).digest('hex');
    }
  }
  await visit(directory);
  return result;
}

async function waitFor(check, label) {
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(200);
  }
  throw new Error('Timed out: ' + label);
}

async function run(context) {
  const control = process.env.PARALLAX_LKW_CONTROL;
  if (!control) return;
  const config = JSON.parse(await fs.readFile(path.join(control, 'config.json'), 'utf8'));
  const globalStorage = context.globalStorageUri.fsPath;
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const signal = (name, value) => fs.writeFile(path.join(control, name + '.json'), JSON.stringify(value));
  const warnings = [], errors = [], information = [];
  const originals = new Map();
  const patch = (name, fn) => {
    originals.set(name, Object.getOwnPropertyDescriptor(vscode.window, name));
    Object.defineProperty(vscode.window, name, { configurable: true, value: fn });
  };
  patch('showQuickPick', async items => items.find(item => item.profile?.id === 'lkw-native-probe' ||
    item.state?.profileId === 'lkw-native-probe'));
  patch('showWarningMessage', async (...args) => {
    warnings.push(String(args[0]));
    return args.find(value => ['Run verification', 'Open Historical Copy', 'Delete Isolated Copy'].includes(value));
  });
  patch('showErrorMessage', async message => { errors.push(String(message)); });
  patch('showInformationMessage', async (message, ...actions) => {
    information.push(String(message));
    return actions.includes('Open passing state') ? 'Open passing state' : undefined;
  });
  try {
    if (root && (process.platform === 'win32' ? root.toLowerCase() === config.origin.toLowerCase() : root === config.origin)) {
      assert.equal(vscode.workspace.isTrusted, true);
      await vscode.commands.executeCommand('parallax.startRecording');
      await vscode.commands.executeCommand('parallax.runVerification');
      await vscode.commands.executeCommand('parallax.stopRecording');
      assert.deepEqual(errors, []);
      await signal('history-before', await historyInventory(globalStorage));
      await vscode.commands.executeCommand('parallax.locateLastKnownWorkingState');
      assert.deepEqual(errors, []);
      await signal('origin-opened', { warnings, information });
      await waitFor(() => exists(path.join(control, 'target-closed')), 'target window close');
      await vscode.commands.executeCommand('parallax.cleanupLastKnownWorkingStatePreview');
      assert.deepEqual(errors, []);
      await signal('complete', { warnings, information, history: await historyInventory(globalStorage) });
      await vscode.commands.executeCommand('workbench.action.closeWindow');
    } else {
      await signal('target-diagnostic', { root, temporary: require('node:os').tmpdir(),
        entries: root ? await fs.readdir(root).catch(() => []) : [] });
      const marker = await readLastKnownWorkingStatePreviewMarker(root);
      assert.ok(marker, 'target has a valid managed preview marker');
      assert.equal(await fs.readFile(path.join(root, 'example.ts'), 'utf8'), config.content);
      await vscode.commands.executeCommand('parallax.startRecording');
      assert.ok(warnings.some(message => message.includes('recording is disabled in this isolated historical copy')));
      await fs.writeFile(path.join(root, 'target-edit.ts'), 'export const targetEdit = true;\n');
      await sleep(2000);
      await signal('target-ready', { root, marker, warnings, history: await historyInventory(globalStorage) });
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
    const control = process.env.PARALLAX_LKW_CONTROL;
    if (control) await fs.writeFile(path.join(control, 'failure.json'), JSON.stringify({ error: String(error) }));
  });
  return api;
};
exports.deactivate = () => original.deactivate?.();
