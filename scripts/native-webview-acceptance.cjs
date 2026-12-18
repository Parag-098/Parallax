const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright-core');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = path.resolve(__dirname, '..');
const output = process.env.PARALLAX_NATIVE_OUTPUT || path.join(root, 'artifacts', 'native-webview-acceptance');
async function until(check, label, timeout = 30000) {
 const deadline = Date.now() + timeout;
 while (Date.now() < deadline) {
  try { const result = await check(); if (result) return result; } catch {}
  await sleep(250);
 }
 throw new Error('Timed out: ' + label);
}
async function main() {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-native-ui-'));
 const identity = await fs.lstat(temp);
 const workspace = path.join(temp, 'workspace'), user = path.join(temp, 'user'), extensions = path.join(temp, 'extensions');
 const settingsFile = path.join(user, 'User', 'settings.json');
 const settings = {
  'workbench.startupEditor':'none', 'extensions.autoUpdate':false, 'update.mode':'none',
  'telemetry.telemetryLevel':'off', 'security.workspace.trust.enabled':false,
  'parallax.recordingEnabled':false, 'parallax.debounceMs':0,
  'workbench.colorTheme':'Default Dark Modern'
 };
 let child, browser;
 const results = [];
 try {
  await fs.mkdir(workspace); await fs.mkdir(path.dirname(settingsFile), { recursive:true }); await fs.mkdir(extensions);
  await fs.mkdir(output, { recursive:true });
  await fs.writeFile(settingsFile, JSON.stringify(settings));
  await fs.writeFile(path.join(workspace, 'example.ts'), 'export const value = 1;\n');
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const executable = process.env.PARALLAX_VSCODE_EXECUTABLE ||
   path.join(root, '.vscode-test', 'vscode-win32-x64-archive-1.150.0', 'Code.exe');
  const vsix = process.env.PARALLAX_NATIVE_VSIX;
  if (vsix) {
   const executableRoot = path.dirname(executable);
   const candidates = [path.join(executableRoot, 'resources', 'app', 'out', 'cli.js')];
   for (const entry of await fs.readdir(executableRoot, {withFileTypes:true})) {
    if (entry.isDirectory() && /^[a-f0-9]{10,40}$/i.test(entry.name))
     candidates.push(path.join(executableRoot, entry.name, 'resources', 'app', 'out', 'cli.js'));
   }
   const found = [];
   for (const candidate of candidates) if ((await fs.stat(candidate).catch(() => undefined))?.isFile()) found.push(candidate);
   assert.equal(found.length, 1, 'Expected one VS Code CLI entry point');
   const installation = spawnSync(executable, [found[0], '--user-data-dir', user, '--extensions-dir', extensions,
    '--install-extension', path.resolve(vsix)], {encoding:'utf8', timeout:60000, windowsHide:true,
     env:{...process.env, ELECTRON_RUN_AS_NODE:'1', VSCODE_DEV:''}});
   assert.equal(installation.status, 0, installation.stderr || installation.error?.message);
  }
  child = spawn(executable, [workspace, '--user-data-dir', user, '--extensions-dir', extensions,
   ...(!vsix ? ['--extensionDevelopmentPath=' + root] : []), '--remote-debugging-port=' + port,
   '--skip-welcome', '--skip-release-notes', '--disable-gpu'], { stdio:'ignore', windowsHide:true });
  browser = await until(async () => {
   try { return await chromium.connectOverCDP('http://127.0.0.1:' + port, {timeout:1000}); } catch { return undefined; }
  }, 'VS Code debugging endpoint');
  const page = await until(() => browser.contexts()[0]?.pages().find(p => p.url().includes('workbench')), 'workbench');
  await page.locator('.monaco-workbench').waitFor();
  await sleep(3000);
  await page.keyboard.press('Control+Shift+P');
  await page.locator('.quick-input-widget input').waitFor();
  await page.keyboard.type('Parallax: Open Timeline');
  await sleep(600);
  await page.keyboard.press('Enter');
  const frame = await until(async () => {
   for (const f of page.frames()) {
    if (f.url().includes('/fake.html') && await f.getByRole('button', {name:'Start recording',exact:true}).count()) return f;
   }
  }, 'rendered Parallax sidebar');
  await frame.evaluate(require('axe-core').source);
  const emptyAudit = await frame.evaluate(async () => await window.axe.run(document, {
   runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
  }));
  results.push({theme:'dark',state:'empty',violations:emptyAudit.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)})),
   incomplete:emptyAudit.incomplete.map(v=>v.id)});
  await frame.getByRole('button', {name:'Start recording',exact:true}).click();
  await until(async () => (await frame.locator('body').innerText()).includes('Recording'), 'recording state');
  await until(async () => (await frame.locator('body').innerText()).includes('Workspace baseline'), 'session baseline').catch(async e=>{console.error('Frame state',await frame.locator('body').innerText());console.error('Profile',temp);throw e;});
  await page.keyboard.press('Control+Shift+P');
  await page.locator('.quick-input-widget input').waitFor();
  await page.keyboard.type('Parallax: Create Checkpoint');
  await sleep(700);
  await page.keyboard.press('Enter');
  await until(async()=>await page.locator('.quick-input-widget input').count()&&
   await page.locator('.quick-input-widget input').inputValue()==='','checkpoint name input');
  await page.keyboard.type('Accessibility checkpoint');
  await page.keyboard.press('Enter');
  await sleep(500);
  await frame.getByRole('button',{name:'Refresh history'}).click();
  await until(async()=> (await frame.locator('body').innerText()).includes('Accessibility checkpoint'),'checkpoint in sidebar');
  const browse=frame.getByRole('button',{name:'Browse all checkpoints'});
  await browse.focus();
  await page.keyboard.press('Enter');
  await until(async()=> (await page.locator('.quick-input-list').innerText()).includes('Accessibility checkpoint'),'checkpoint browser');
  await page.keyboard.press('Enter');
  await until(async()=>await frame.getByRole('combobox',{name:'Checkpoint file'}).count(),'selected checkpoint files');
  await page.keyboard.press('Control+p');
  await page.locator('.quick-input-widget input').waitFor();
  await page.keyboard.type('example.ts');
  await sleep(700);
  await page.keyboard.press('Enter');
  await until(async () => (await page.locator('.tabs-container .tab').allInnerTexts()).some(t => t.includes('example.ts')), 'open example editor');
  await sleep(1000);
  await page.keyboard.press('Control+End');
  await page.keyboard.type('export const second = 2;');
  await page.keyboard.press('Control+s');
  await until(async () => (await fs.readFile(path.join(workspace, 'example.ts'), 'utf8')).includes('second'), 'saved editor contents');
  await frame.getByRole('button', {name:'Refresh history'}).click();
  await until(async () => (await frame.locator('body').innerText()).includes('example.ts'), 'recorded file event')
   .catch(async error => { console.error('Sidebar state:', await frame.locator('body').innerText()); throw error; });
  const rows = frame.locator('.event-row');
  assert.ok(await rows.count() >= 3, 'Expected recorded timeline rows');
  await rows.last().focus();
  await frame.page().keyboard.press('Home');
  await until(async () => await rows.first().getAttribute('aria-selected') === 'true', 'keyboard Home');
  await frame.page().keyboard.press('ArrowDown');
  await until(async () => await rows.nth(1).getAttribute('aria-selected') === 'true', 'keyboard ArrowDown');
  await frame.page().keyboard.press('End');
  await until(async () => await rows.last().getAttribute('aria-selected') === 'true', 'keyboard End');
  await page.locator('.tabs-container .tab').filter({hasText:'example.ts'}).first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('export const third = 3;');
  await page.keyboard.press('Control+s');
  const file = path.join(workspace, 'example.ts');
  await until(async () => (await fs.readFile(file, 'utf8')).includes('third'), 'second editor save');
  const beforeRestore = await fs.readFile(file, 'utf8');
  await frame.getByRole('button', {name:'Refresh history'}).click();
  const fileRows = frame.locator('.event-row').filter({hasText:'example.ts'});
  await until(async () => await fileRows.count() >= 2, 'two file versions');
  await fileRows.first().click();
  const historicalContents = frame.getByRole('region', {name:'Historical file contents'});
  assert.equal(await historicalContents.getAttribute('tabindex'), '0');
  await frame.getByRole('button', {name:'Preview file restore…'}).click();
  await until(async () => (await page.locator('.tabs-container .tab').allInnerTexts()).some(t => t.includes('Restore preview: example.ts')), 'restore preview editor');
  await page.keyboard.press('Escape');
  await sleep(1000);
  assert.equal(await fs.readFile(file, 'utf8'), beforeRestore, 'Cancel must leave workspace unchanged');
  await frame.getByRole('button', {name:'Refresh history'}).click();
  await until(async () => await fileRows.count() >= 2, 'restore cancellation history');
  await fileRows.last().click();
  for (const [name, theme, cssClass] of [
   ['dark','Default Dark Modern','vscode-dark'], ['light','Default Light Modern','vscode-light'],
   ['high-contrast','Default High Contrast','vscode-high-contrast']
  ]) {
   settings['workbench.colorTheme'] = theme;
   await fs.writeFile(settingsFile, JSON.stringify(settings));
   await until(async () => (await frame.locator('body').getAttribute('class') || '').includes(cssClass), 'theme ' + name);
   await frame.evaluate(require('axe-core').source);
   const audit = await frame.evaluate(async () => await window.axe.run(document, {
    runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
   }));
   results.push({theme:name, state:'recorded', violations:audit.violations.map(v => ({id:v.id,impact:v.impact, nodes:v.nodes.map(n=>n.target)})),
    incomplete:audit.incomplete.map(v => v.id)});
   await frame.locator('body').screenshot({path:path.join(output, 'native-' + name + '.png')});
   console.log(name + ': ' + audit.violations.length + ' axe violations');
  }
  const sidebar = page.locator('.part.sidebar').first();
  const narrow = await sidebar.boundingBox();
  assert.ok(narrow, 'Expected a visible sidebar');
  const edge = narrow.x + narrow.width, middle = narrow.y + Math.min(120, narrow.height / 2);
  await page.mouse.move(edge, middle);
  await page.mouse.down();
  await page.mouse.move(edge + 300, middle, {steps: 15});
  await page.mouse.up();
  const wide = await until(async () => {
   const box = await sidebar.boundingBox();
   return box && box.width >= narrow.width + 150 ? box : undefined;
  }, 'widened native sidebar', 5000);
  await frame.evaluate(require('axe-core').source);
  const wideAudit = await frame.evaluate(async () => await window.axe.run(document, {
   runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}
  }));
  results.push({theme:'high-contrast',state:'wide-recorded',sidebarWidth:wide.width,
   violations:wideAudit.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)})),
   incomplete:wideAudit.incomplete.map(v=>v.id)});
  await frame.locator('body').screenshot({path:path.join(output,'native-wide.png')});
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({host:'VS Code real webview', installation:vsix ? 'installed VSIX' : 'development extension', vsixSha256:vsix ? createHash('sha256').update(await fs.readFile(path.resolve(vsix))).digest('hex') : undefined, executable, browserVersion:await browser.version(), results}, null, 2));
  assert.ok(results.every(r => !r.violations.length), 'Native webview accessibility violations');
  console.log('Native VS Code sidebar, recording, themes and accessibility checks passed.');
 } finally {
  if (browser) await browser.close().catch(() => {});
  if (child) child.kill();
  await sleep(1500);
  const current = await fs.lstat(temp).catch(() => undefined);
  if (current && current.dev === identity.dev && current.ino === identity.ino && !current.isSymbolicLink())
   await fs.rm(temp, {recursive:true,force:true,maxRetries:10,retryDelay:250}).catch(error => console.warn('Temporary profile cleanup:',error.message));
 }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
