// Run with PARALLAX_NATIVE_VSIX and PARALLAX_VSCODE_EXECUTABLE set.
// Uses an isolated VS Code profile and a disposable workspace.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { chromium } = require('playwright-core');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const value = await check(); if (value) return value; } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function filesUnder(directory) {
  const result = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) result.push(file);
    }
  }
  await walk(directory);
  return result;
}
async function main() {
  const executable = process.env.PARALLAX_VSCODE_EXECUTABLE;
  const vsix = process.env.PARALLAX_NATIVE_VSIX;
  assert.ok(executable && vsix, 'Set the VS Code executable and final VSIX paths');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-native-memory-'));
  const identity = await fs.lstat(temp);
  const workspace = path.join(temp, 'workspace'), user = path.join(temp, 'user'), extensions = path.join(temp, 'extensions');
  let child, browser, page;
  try {
    await fs.mkdir(workspace); await fs.mkdir(extensions); await fs.mkdir(path.join(user, 'User'), { recursive: true });
    await fs.writeFile(path.join(user, 'User', 'settings.json'), JSON.stringify({
      'workbench.startupEditor': 'none', 'extensions.autoUpdate': false, 'update.mode': 'none',
      'telemetry.telemetryLevel': 'off', 'security.workspace.trust.enabled': false,
      'parallax.recordingEnabled': false, 'parallax.debounceMs': 0,
    }));
    const exeRoot = path.dirname(executable);
    const candidates = [path.join(exeRoot, 'resources', 'app', 'out', 'cli.js')];
    for (const entry of await fs.readdir(exeRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && /^[a-f0-9]{10,40}$/i.test(entry.name))
        candidates.push(path.join(exeRoot, entry.name, 'resources', 'app', 'out', 'cli.js'));
    }
    const cli = [];
    for (const candidate of candidates) if ((await fs.stat(candidate).catch(() => undefined))?.isFile()) cli.push(candidate);
    assert.equal(cli.length, 1, 'Expected one VS Code CLI entry point');
    const install = spawnSync(executable, [cli[0], '--user-data-dir', user, '--extensions-dir', extensions, '--install-extension', path.resolve(vsix)], {
      encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VSCODE_DEV: '' },
    });
    assert.equal(install.status, 0, install.stderr || install.error?.message);
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    child = spawn(executable, [workspace, '--user-data-dir', user, '--extensions-dir', extensions,
      '--remote-debugging-port=' + port, '--skip-welcome', '--skip-release-notes', '--disable-gpu'], { stdio: 'ignore', windowsHide: true });
    browser = await until(async () => {
      try { return await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 }); } catch { return undefined; }
    }, 'VS Code debugging endpoint');
    page = await until(() => browser.contexts()[0]?.pages().find(p => p.url().includes('workbench')), 'workbench');
    await page.locator('.monaco-workbench').waitFor();
    await sleep(3000);
    const input = page.locator('.quick-input-widget input:visible');
    async function choose(label, query = label) {
      await input.waitFor();
      await input.fill(query);
      const row = page.locator('.quick-input-list .monaco-list-row').filter({ hasText: label }).first();
      await row.waitFor();
      await row.click();
    }
    async function command(title) {
      await page.keyboard.press('Control+Shift+P');
      await choose(title, '>' + title);
    }
    async function enter(text, prompt) {
      if (prompt) await page.locator('.quick-input-widget:visible').filter({ hasText: prompt }).waitFor();
      await input.waitFor(); await input.fill(text); await input.press('Enter');
    }
    await command('Parallax: Get Started');
    await choose('Recording Settings');
    await choose('Review file exclusions');
    await until(() => page.evaluate(() => document.body.innerText.includes('Exclude Patterns')), 'exclusion settings');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Shift+P');
    await choose('Parallax: Get Started', '>Parallax: Get Started');
    await choose('Recording Settings');
    await choose('Start recording');
    const storage = path.join(user, 'User', 'globalStorage');
    await until(async () => {
      for (const candidate of await filesUnder(storage)) {
        if (/^events-.*\.jsonl$/.test(path.basename(candidate)) && (await fs.readFile(candidate, 'utf8')).includes('workspace-baseline')) return true;
      }
      return false;
    }, 'recording baseline');
    const file = path.join(workspace, 'example.ts');
    await fs.writeFile(file, 'export function example() { return 1; }\n');
    await until(async () => {
      for (const candidate of await filesUnder(storage)) {
        if (!/^events-.*\.jsonl$/.test(path.basename(candidate))) continue;
        const contents = await fs.readFile(candidate, 'utf8');
        if (contents.includes('example.ts')) return true;
      }
      return false;
    }, 'recorded example');
    await command('Parallax: Create Checkpoint'); await enter('Native acceptance checkpoint');
    await until(async () => (await filesUnder(storage)).some(file => /^checkpoint-.*\.json$/.test(path.basename(file))), 'checkpoint persistence');
    async function addNote(mode, evidenceLabel, text) {
      await command('Parallax: Add Development Note');
      await choose('note');
      await choose(mode);
      await choose(evidenceLabel);
      await enter(text, 'Write a local note linked to the selected evidence');
      await until(async () => {
        for (const candidate of await filesUnder(storage)) {
          if (path.basename(path.dirname(candidate)) !== 'memory-v1' || !candidate.endsWith('.json')) continue;
          const note = JSON.parse(await fs.readFile(candidate, 'utf8'));
          if (note.text === text) return note;
        }
        return undefined;
      }, 'saved note');
    }
    await addNote('Historical file version', 'example.ts', 'Native file evidence');
    await addNote('Checkpoint', 'Native acceptance checkpoint', 'Native checkpoint evidence');
    const notes = [];
    for (const candidate of await filesUnder(storage)) {
      if (path.basename(path.dirname(candidate)) === 'memory-v1' && candidate.endsWith('.json'))
        notes.push(JSON.parse(await fs.readFile(candidate, 'utf8')));
    }
    const fileNote = notes.find(note => note.text === 'Native file evidence');
    const checkpointNote = notes.find(note => note.text === 'Native checkpoint evidence');
    assert.equal(fileNote?.evidence.file?.path, 'example.ts');
    assert.equal(fileNote.evidence.file.contentHash, createHash('sha256').update('export function example() { return 1; }\n').digest('hex'));
    const checkpointRecords=[];
    for(const candidate of await filesUnder(storage)) if(/^checkpoint-.*\.json$/.test(path.basename(candidate)))
      checkpointRecords.push(JSON.parse(await fs.readFile(candidate,'utf8')));
    const checkpoint=checkpointRecords.find(record=>record.name==='Native acceptance checkpoint');
    assert.ok(checkpoint);
    assert.equal(checkpointNote?.evidence.checkpointId,checkpoint.id);
    await command('Parallax: Get Started'); await choose('Recording Settings'); await choose('Stop recording');
    await until(async () => {
      for (const candidate of await filesUnder(storage)) {
        if (/^events-.*\.jsonl$/.test(path.basename(candidate)) && (await fs.readFile(candidate, 'utf8')).includes('session-end')) return true;
      }
      return false;
    }, 'recording stopped');
    assert.equal(await fs.readFile(file, 'utf8'), 'export function example() { return 1; }\n');
    console.log(JSON.stringify({ result: 'passed', installation: 'VSIX', sha256: createHash('sha256').update(await fs.readFile(path.resolve(vsix))).digest('hex'),
      checks: ['onboarding exclusions', 'start and stop recording', 'file evidence', 'checkpoint evidence', 'workspace content unchanged'] }, null, 2));
  } catch (error) {
    if (page) {
      console.error('Quick input state:', await page.locator('.quick-input-widget:visible').innerText().catch(() => '(none)'));
      console.error('Quick input value:', await page.locator('.quick-input-widget input:visible').inputValue().catch(() => '(none)'));
      console.error('Open tabs:', await page.locator('.tabs-container .tab').allInnerTexts().catch(() => []));
      if (process.env.PARALLAX_NATIVE_FAILURE_SCREENSHOT)
        await page.screenshot({ path: process.env.PARALLAX_NATIVE_FAILURE_SCREENSHOT }).catch(() => {});
    }
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child) child.kill();
    await sleep(1500);
    const current = await fs.lstat(temp).catch(() => undefined);
    if (current && current.dev === identity.dev && current.ino === identity.ino && !current.isSymbolicLink())
      await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(error => console.warn('Temporary profile cleanup:', error.message));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
