// Runs inside a disposable VS Code extension test host only.
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
exports.run = async function () {
  const dir = process.env.PARALLAX_CLINE_PROBE;
  const result = path.join(dir, 'result.json');
  try {
    const extension = vscode.extensions.getExtension('saoudrizwan.claude-dev');
    if (!extension) throw new Error('Cline extension unavailable');
    const api = await extension.activate();
    if (typeof api.startNewTask !== 'function') throw new Error('Cline startNewTask API unavailable');
    const slots = path.join(dir, 'storage', 'cline-task-boundaries-v1');
    async function waitFor(kind, count = 1) {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const files = await fs.readdir(slots).catch(() => []);
        const rows = await Promise.all(files.filter(file => /^\d+\.json$/.test(file))
          .map(file => fs.readFile(path.join(slots, file), 'utf8').then(JSON.parse)));
        if (rows.filter(row => row.kind === kind).length >= count) return;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw new Error('Timed out waiting for ' + kind);
    }
    await api.startNewTask('Return a short greeting.');
    await waitFor('task-completed');
    await fs.writeFile(path.join(dir, 'hold'), 'hold');
    await api.startNewTask('Wait for cancellation.');
    await waitFor('task-started', 2);
    const deadline = Date.now() + 15000;
    while (!await fs.access(path.join(dir, 'held-request')).then(() => true, () => false)) {
      if (Date.now() > deadline) throw new Error('Local provider request did not start');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await api.__parallaxTestCancel();
    await waitFor('task-cancelled');
    await fs.writeFile(result, JSON.stringify({ ok: true }));
  } catch (error) {
    await fs.writeFile(result, JSON.stringify({ ok: false, error: String(error) }));
  }
};
