// Headless, synthetic VS Code webview acceptance checks. No live editor is used.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('Missing value for ' + name);
  return args[index + 1];
}
const executablePath = option('--browser') || process.env.PARALLAX_CHROMIUM_EXECUTABLE;
const output = path.resolve(option('--output') || path.join(root, 'artifacts', 'webview-acceptance'));
const screenshots = args.includes('--screenshots');
const themes = {
  light: { body: 'vscode-light', bg:'#ffffff', surface:'#f3f3f3', raised:'#ffffff', text:'#202020', muted:'#555555',
    border:'#c8c8c8', focus:'#005fb8', button:'#005fb8', buttonText:'#ffffff', selection:'#d6ebff', danger:'#a1260d', success:'#176b35', warning:'#895900' },
  dark: { body:'vscode-dark', bg:'#1e1e1e', surface:'#252526', raised:'#333333', text:'#eeeeee', muted:'#b8b8b8',
    border:'#555555', focus:'#4daafc', button:'#0e639c', buttonText:'#ffffff', selection:'#094771', danger:'#f48771', success:'#89d185', warning:'#cca700' },
  highContrast: { body:'vscode-high-contrast', bg:'#000000', surface:'#000000', raised:'#000000', text:'#ffffff', muted:'#ffffff',
    border:'#ffffff', focus:'#f38518', button:'#000000', buttonText:'#ffffff', selection:'#000000', danger:'#f48771', success:'#89d185', warning:'#ffff00' },
};
const viewports = [{ name:'narrow', width:320, height:760 }, { name:'wide', width:920, height:760 }];
function variables(t) {
  return `:root {
    --vscode-font-family: Arial, sans-serif; --vscode-editor-font-family: Consolas, monospace;
    --vscode-foreground:${t.text}; --vscode-descriptionForeground:${t.muted};
    --vscode-editor-background:${t.bg}; --vscode-sideBar-background:${t.surface};
    --vscode-editorWidget-background:${t.raised}; --vscode-input-background:${t.raised};
    --vscode-input-foreground:${t.text}; --vscode-dropdown-background:${t.raised}; --vscode-dropdown-foreground:${t.text};
    --vscode-panel-border:${t.border}; --vscode-contrastBorder:${t.border}; --vscode-contrastActiveBorder:${t.focus};
    --vscode-focusBorder:${t.focus}; --vscode-textLink-foreground:${t.focus};
    --vscode-button-background:${t.button}; --vscode-button-foreground:${t.buttonText};
    --vscode-button-secondaryBackground:${t.raised}; --vscode-button-secondaryForeground:${t.text};
    --vscode-list-activeSelectionBackground:${t.selection}; --vscode-errorForeground:${t.danger};
    --vscode-testing-iconPassed:${t.success}; --vscode-editorWarning-foreground:${t.warning};
  }`;
}
const bridge = () => {
  const messages = [];
  const dispatch = data => window.dispatchEvent(new MessageEvent('message', { data }));
  window.__parallaxHarness = { messages, dispatch };
  window.acquireVsCodeApi = () => ({ postMessage(message) {
    messages.push(message);
    if (message.type === 'inspect') setTimeout(() => dispatch({
      type:'content', requestId:message.requestId, sessionId:message.sessionId,
      sequence:message.sequence, path:message.path, content:'export function add(a: number, b: number) {\n  return a + b;\n}\n'
    }), 0);
  } });
};
const fixtureNow = Date.now();
const history = {
  type:'history', viewedSessionId:'demo-session', activeSessionId:'demo-session', projectName:'Sample project',
  recording:true, hasMore:true, sessions:[{id:'demo-session',startedAt:fixtureNow-3600000}], checkpoints:[],
  events:[
    {id:'a',sequence:3,timestamp:fixtureNow-300000,kind:'create',path:'src/calculator.ts'},
    {id:'b',sequence:4,timestamp:fixtureNow-60000,kind:'modify',path:'src/calculator.ts'},
  ],
};
async function dispatch(frame, data) {
  await frame.evaluate(value => window.__parallaxHarness.dispatch(value), data);
}
async function audit(frame, state, report) {
  // Sample the settled UI. Ignore infinite animations such as the loading spinner.
  await frame.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finite = document.getAnimations().filter(animation =>
      Number.isFinite(animation.effect?.getComputedTiming().endTime));
    await Promise.all(finite.map(animation => animation.finished.catch(() => undefined)));
  });
  const violations = await frame.evaluate(async () => {
    const result = await window.axe.run(document, { runOnly:{ type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa'] } });
    return { violations:result.violations.map(v => ({ id:v.id, impact:v.impact,
      nodes:v.nodes.map(n => ({ target:n.target.join(' '), summary:n.failureSummary })) })),
      needsManualReview:result.incomplete.map(v => ({ id:v.id,
        nodes:v.nodes.map(n => ({ target:n.target.join(' '), summary:n.failureSummary })) })) };
  });
  report.audits.push({ state, ...violations });
}
async function runCase(browser, themeName, viewport) {
  const theme = themes[themeName], report = { theme:themeName, viewport:viewport.name, width:viewport.width, audits:[] };
  const page = await browser.newPage({ viewport:{ width:viewport.width + 32, height:viewport.height + 60 },
    colorScheme:themeName === 'light' ? 'light' : 'dark', serviceWorkers:'block' });
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => route.abort());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    // The outer label is part of the fixture, and the iframe has the requested webview viewport.
    await page.setContent(`<!doctype html><html lang="en"><head><title>Simulated Parallax webview</title>
      <style>html,body{margin:0;background:#202124;color:#fff;font:13px Arial,sans-serif}
      header{height:44px;display:flex;align-items:center;justify-content:center}
      iframe{display:block;margin:0 auto;border:0;width:${viewport.width}px;height:${viewport.height}px;background:${theme.bg}}</style>
      </head><body><header>Simulated VS Code webview · ${themeName} · ${viewport.width} × ${viewport.height}</header>
      <iframe title="Simulated Parallax webview" srcdoc="<!doctype html><html lang='en'><head><title>Parallax simulated webview</title><meta name='viewport' content='width=device-width,initial-scale=1'></head><body><div id='root'></div></body></html>"></iframe></body></html>`);
    const frame = await (await page.locator('iframe').elementHandle()).contentFrame();
    assert.ok(frame, 'webview iframe unavailable');
    await frame.evaluate(name => { document.body.className = name; }, theme.body);
    await frame.addStyleTag({ content:variables(theme) });
    await frame.addStyleTag({ path:path.join(root, 'media', 'style.css') });
    await frame.evaluate(bridge);
    await frame.addScriptTag({ path:path.join(root, 'media', 'main.js') });
    await frame.addScriptTag({ path:require.resolve('axe-core/axe.min.js') });
    await frame.waitForFunction(() => window.__parallaxHarness.messages.some(m => m.type === 'refresh'));
    await dispatch(frame, { type:'history', viewedSessionId:'demo-session', recording:false, hasMore:false,
      projectName:'Sample project', sessions:[], checkpoints:[], events:[] });
    await frame.getByText('Start your development history').waitFor();
    await audit(frame, 'empty', report);

    await dispatch(frame, history);
    await frame.getByText('export function add(a: number, b: number)', { exact:false }).waitFor();
    assert.equal(await frame.evaluate(() => window.innerWidth), viewport.width);
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'document overflows horizontally');
    await audit(frame, 'history', report);
    if (screenshots) await page.screenshot({ path:path.join(output, `simulated-webview-${themeName}-${viewport.name}-history.png`) });

    const many=Array.from({length:450},(_,i)=>({id:'page-'+i,sequence:i+3,timestamp:fixtureNow-450000+i*1000,
      kind:'modify',path:`src/page-${i}.ts`}));
    await dispatch(frame,{...history,events:many,hasMore:false});
    await frame.locator('#event-page-449[aria-selected="true"]').waitFor();
    assert.equal(await frame.locator('.event-row').count(),200,'timeline DOM stays bounded');
    await frame.getByRole('button',{name:'Earlier events'}).click();
    await frame.waitForFunction(()=>document.activeElement?.id==='event-page-249');
    await page.keyboard.press('Home');
    await frame.waitForFunction(()=>document.activeElement?.id==='event-page-0');
    await audit(frame,'paged-history',report);
    await page.keyboard.press('End');
    await frame.waitForFunction(()=>document.activeElement?.id==='event-page-449');
    const pagedSlider=frame.getByRole('slider',{name:'Replay position'});
    await pagedSlider.fill('199');
    await frame.getByRole('button',{name:'Play replay'}).click();
    await frame.locator('#event-page-199').focus();
    await frame.getByRole('button',{name:'Play replay'}).waitFor();
    await page.waitForTimeout(800);
    assert.equal(await frame.evaluate(()=>document.activeElement?.id),'event-page-199','timeline focus pauses playback');
    await pagedSlider.fill('200');
    await frame.waitForFunction(()=>{
      const row=document.querySelector('#event-page-200'),list=row?.closest('.timeline');
      if(!row||!list||row.getAttribute('aria-selected')!=='true')return false;
      const a=row.getBoundingClientRect(),b=list.getBoundingClientRect();
      return a.top>=b.top-1&&a.bottom<=b.bottom+1;
    });
    assert.ok(await pagedSlider.evaluate(element=>document.activeElement===element),'navigation retains slider focus');
    await dispatch(frame,history);
    await frame.locator('#event-b').waitFor();

    await frame.locator('#event-b').focus();
    await page.keyboard.press('Home');
    await frame.waitForFunction(() => document.activeElement?.id === 'event-a' && document.activeElement?.getAttribute('aria-selected') === 'true');
    await page.keyboard.press('End');
    await frame.waitForFunction(() => document.activeElement?.id === 'event-b' && document.activeElement?.getAttribute('aria-selected') === 'true');
    await page.keyboard.press('ArrowUp');
    await frame.waitForFunction(() => document.activeElement?.id === 'event-a');
    await page.keyboard.press('ArrowDown');
    await frame.waitForFunction(() => document.activeElement?.id === 'event-b');
    const slider = frame.getByRole('slider', { name:'Replay position' });
    await slider.focus(); await page.keyboard.press('Home');
    await frame.waitForFunction(() => document.querySelector('#event-a')?.getAttribute('aria-selected') === 'true');
    await page.keyboard.press('End');
    await frame.waitForFunction(() => document.querySelector('#event-b')?.getAttribute('aria-selected') === 'true');
    assert.ok(await slider.evaluate(element => document.activeElement === element), 'slider lost keyboard focus');
    const disclosure = frame.getByText('Reproduction Bundles', { exact:true });
    await disclosure.focus(); await page.keyboard.press('Enter');
    assert.ok(await disclosure.evaluate(element => element.parentElement.open), 'disclosure did not open');
    await page.keyboard.press('Enter');
    assert.ok(!(await disclosure.evaluate(element => element.parentElement.open)), 'disclosure did not close');
    const settings = frame.getByRole('button', { name:'Open Parallax settings' });
    await settings.focus(); await page.keyboard.press('Enter');
    await frame.waitForFunction(() => window.__parallaxHarness.messages.some(m => m.type === 'open-settings'));
    const load = frame.getByRole('button', { name:'Load older events' });
    await load.focus(); await page.keyboard.press('Enter');
    await frame.getByText('Loading older history.', { exact:true }).waitFor({ state:'attached' });
    assert.ok(await frame.locator('.load-older').isDisabled());
    await audit(frame, 'loading', report);
    await dispatch(frame, { type:'error', requestType:'load-older', sessionId:'demo-session', message:'Synthetic storage failure' });
    await frame.getByText('Synthetic storage failure', { exact:false }).waitFor();
    await frame.waitForFunction(() => document.activeElement?.classList.contains('load-older') === true);
    await audit(frame, 'error', report);
    await frame.getByRole('button', { name:'Load older events' }).click();
    await dispatch(frame, { type:'older-events', sessionId:'demo-session', hasMore:false,
      events:[{id:'older',sequence:2,timestamp:fixtureNow-600000,kind:'create',path:'src/previous.ts'}] });
    await frame.waitForFunction(() => document.activeElement?.id === 'event-b');
    await frame.getByText('Loaded 1 older event.', { exact:true }).waitFor({ state:'attached' });
    assert.deepEqual(errors, [], 'unexpected webview errors');
  } catch (error) {
    report.error = error.stack || String(error);
  } finally { await page.close(); }
  return report;
}
async function main() {
  if (!executablePath || !path.isAbsolute(executablePath)) throw new Error('Supply an absolute --browser path or PARALLAX_CHROMIUM_EXECUTABLE');
  await fs.access(executablePath);
  await Promise.all(['main.js','style.css'].map(name => fs.access(path.join(root, 'media', name))));
  await fs.mkdir(output, { recursive:true });
  const browser = await chromium.launch({ executablePath, headless:true,
    args:['--disable-background-networking', '--disable-component-update', '--no-first-run'] });
  const cases = [];
  try {
    for (const name of Object.keys(themes)) for (const viewport of viewports) cases.push(await runCase(browser, name, viewport));
    const report = { host:'Simulated VS Code webview', browser:browser.version(), cases };
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    for (const item of cases) {
      const count = item.audits.reduce((n, audit) => n + audit.violations.length, 0);
      console.log(`${item.theme} ${item.viewport}: ${item.error ? 'FAILED' : 'interaction passed'}, ${count} axe violations`);
      if (item.error) console.error(item.error);
      for (const result of item.audits) for (const violation of result.violations)
        console.error(`  ${result.state}: ${violation.id} (${violation.nodes.length} nodes)`);
    }
    if (cases.some(item => item.error || item.audits.some(audit => audit.violations.length))) process.exitCode = 1;
    console.log('Report: ' + path.join(output, 'report.json'));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
