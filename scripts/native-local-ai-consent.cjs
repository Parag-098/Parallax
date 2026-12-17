// Test consent in an isolated VS Code profile against a loopback Ollama service.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const code = process.env.PARALLAX_VSCODE_EXECUTABLE || path.join(root, '.vscode-test', 'vscode-win32-x64-archive-1.150.0', 'Code.exe');
const vsix = process.env.PARALLAX_NATIVE_VSIX;
const model = process.env.PARALLAX_OLLAMA_MODEL || 'parallax-validation';
const upstreamPort = Number(process.env.PARALLAX_OLLAMA_PORT || 11439);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const value = await check(); if (value) return value; } catch {}
    await sleep(250);
  }
  throw Error('Timed out: ' + label);
}
async function main() {
  if (!vsix) throw Error('Set PARALLAX_NATIVE_VSIX to the packaged extension path');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-ai-consent-'));
  const identity = await fs.lstat(temp);
  const workspace = path.join(temp, 'workspace'), profile = path.join(temp, 'profile'), extensions = path.join(temp, 'extensions');
  const requests = [];
  const proxy = http.createServer((req, res) => {
    requests.push(req.url);
    const upstream = http.request({ host:'127.0.0.1', port:upstreamPort, path:req.url, method:req.method,
      headers:{'content-type':req.headers['content-type'], 'content-length':req.headers['content-length']} }, response => {
      res.writeHead(response.statusCode || 502, {'content-type':response.headers['content-type'] || 'application/json'});
      response.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  let child, browser, page;
  try {
    await fs.mkdir(workspace); await fs.mkdir(path.join(profile,'User'), {recursive:true}); await fs.mkdir(extensions);
    await fs.writeFile(path.join(workspace,'example.ts'), 'export const example = 1;\n');
    await new Promise(resolve => proxy.listen(0,'127.0.0.1',resolve));
    const proxyPort = proxy.address().port;
    await fs.writeFile(path.join(profile,'User','settings.json'), JSON.stringify({
      'security.workspace.trust.enabled':false, 'workbench.startupEditor':'none', 'extensions.autoUpdate':false,
      'update.mode':'none', 'telemetry.telemetryLevel':'off', 'window.dialogStyle':'custom', 'parallax.recordingEnabled':true,
      'parallax.localAiModel':model, 'parallax.localAiPort':proxyPort
    }));
    const codeRoot = path.dirname(code), candidates = [path.join(codeRoot,'resources/app/out/cli.js')];
    for (const entry of await fs.readdir(codeRoot,{withFileTypes:true})) if (entry.isDirectory() && /^[a-f0-9]{10,40}$/i.test(entry.name))
      candidates.push(path.join(codeRoot,entry.name,'resources/app/out/cli.js'));
    let cli;
    for (const candidate of candidates) if ((await fs.stat(candidate).catch(()=>undefined))?.isFile()) { cli=candidate; break; }
    if (!cli) throw Error('VS Code CLI not found');
    const installed = spawnSync(code,[cli,'--user-data-dir',profile,'--extensions-dir',extensions,'--install-extension',path.resolve(vsix)],
      {env:{...process.env,ELECTRON_RUN_AS_NODE:'1',VSCODE_DEV:''},encoding:'utf8',windowsHide:true,timeout:60000});
    if (installed.status !== 0) throw Error(installed.stderr || 'VSIX installation failed');
    const portServer = net.createServer(); await new Promise(resolve=>portServer.listen(0,'127.0.0.1',resolve));
    const debugPort = portServer.address().port; await new Promise(resolve=>portServer.close(resolve));
    child = spawn(code,[workspace,'--user-data-dir',profile,'--extensions-dir',extensions,
      '--remote-debugging-port='+debugPort,'--skip-welcome','--skip-release-notes','--disable-gpu'],{stdio:'ignore',windowsHide:true});
    browser = await until(()=>chromium.connectOverCDP('http://127.0.0.1:'+debugPort,{timeout:1000}),'debug endpoint');
    page = await until(()=>browser.contexts()[0]?.pages().find(p=>p.url().includes('workbench')),'workbench');
    await page.locator('.monaco-workbench').waitFor(); await page.bringToFront(); await sleep(3000);
    const runCommand = async title => {
      await until(async()=>{
        if (await page.locator('.quick-input-widget input').isVisible()) return true;
        const welcome = page.getByText('Show All Commands',{exact:true});
        if (await welcome.isVisible()) await welcome.click();
        else await page.keyboard.press('Control+Shift+P');
        await sleep(500);
        return await page.locator('.quick-input-widget input').isVisible();
      }, 'command palette');
      await page.keyboard.type(title); await sleep(700); await page.keyboard.press('Enter');
    };
    const command = async () => {
      await runCommand('Parallax: Explain Development Session with Local AI');
      await until(async()=> (await page.locator('.monaco-dialog-box').innerText()).includes('Send the displayed observations'),'consent dialog');
    };
    await runCommand('Parallax: Open Timeline');
    await until(async()=>{for(const frame of page.frames())if(frame.url().startsWith('vscode-webview:') &&
      (await frame.locator('body').innerText()).includes('Workspace baseline'))return true;},'recorded baseline');
    await command();
    assert.deepEqual(requests, [], 'No model request before consent');
    await page.keyboard.press('Escape'); await sleep(1000);
    assert.deepEqual(requests, [], 'Declining must not contact the model');
    console.log('Declined preview sent no model requests.');
    await command();
    await page.locator('.monaco-dialog-box').getByRole('button',{name:'Explain',exact:true}).click();
    await until(()=>requests.includes('/api/generate'),'confirmed generation',90000);
    await until(async()=> (await page.locator('.tabs-container .tab').allInnerTexts()).some(t=>t.includes('Model-generated explanation')) ||
      (await page.locator('.monaco-editor .view-lines').allInnerTexts()).some(t=>t.includes('Model-generated explanation')),
      'validated explanation',90000);
    assert.deepEqual(requests.slice(0,2), ['/api/show','/api/generate']);
    console.log('Confirmed preview reached the local model and opened a validated explanation.');
  } catch (error) {
    if (page) {
      const debug = path.join(root,'artifacts','ollama-validation');
      await fs.mkdir(debug,{recursive:true});
      await fs.writeFile(path.join(debug,'consent-ui-state.txt'),(await page.locator('body').innerText().catch(()=>'' )).slice(-5000));
      await page.screenshot({path:path.join(debug,'consent-ui-state.png')}).catch(()=>{});
    }
    throw error;
  } finally {
    if (page) await page.keyboard.press('Control+Shift+W').catch(()=>{});
    if (browser) await browser.close().catch(()=>{});
    if (child && child.exitCode===null) child.kill();
    await new Promise(resolve=>proxy.close(resolve)); await sleep(1000);
    const current = await fs.lstat(temp).catch(()=>undefined);
    if (current && current.dev===identity.dev && current.ino===identity.ino && !current.isSymbolicLink())
      await fs.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:250}).catch(error=>console.warn('Profile cleanup:',error.message));
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
