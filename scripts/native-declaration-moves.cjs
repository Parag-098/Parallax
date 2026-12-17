// Exercise the installed extension's declaration comparison and historical navigation.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');
const root=path.resolve(__dirname,'..');
const code=process.env.PARALLAX_VSCODE_EXECUTABLE || path.join(root,'.vscode-test','vscode-win32-x64-archive-1.150.0','Code.exe');
const vsix=process.env.PARALLAX_NATIVE_VSIX;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label,timeout=60000){
 const end=Date.now()+timeout;
 while(Date.now()<end){try{const result=await check();if(result)return result;}catch{}await sleep(250);}
 throw Error('Timed out: '+label);
}
async function main(){
 if(!vsix)throw Error('Set PARALLAX_NATIVE_VSIX to the packaged extension path');
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-moves-')),identity=await fs.lstat(temp);
 const workspace=path.join(temp,'workspace'),profile=path.join(temp,'profile'),extensions=path.join(temp,'extensions');
 let child,browser,page;
 try{
  await fs.mkdir(workspace);await fs.mkdir(path.join(profile,'User'),{recursive:true});await fs.mkdir(extensions);
  await fs.writeFile(path.join(workspace,'a.ts'),'export function oldName() { return 1; }\n');
  await fs.writeFile(path.join(workspace,'b.ts'),'// destination\n');
  await fs.writeFile(path.join(profile,'User','settings.json'),JSON.stringify({
   'security.workspace.trust.enabled':false,'workbench.startupEditor':'none','extensions.autoUpdate':false,
   'update.mode':'none','telemetry.telemetryLevel':'off','parallax.recordingEnabled':true
  }));
  const codeRoot=path.dirname(code),candidates=[path.join(codeRoot,'resources/app/out/cli.js')];
  for(const entry of await fs.readdir(codeRoot,{withFileTypes:true}))if(entry.isDirectory()&&/^[a-f0-9]{10,40}$/i.test(entry.name))
   candidates.push(path.join(codeRoot,entry.name,'resources/app/out/cli.js'));
  let cli;
  for(const candidate of candidates)if((await fs.stat(candidate).catch(()=>undefined))?.isFile()){cli=candidate;break;}
  if(!cli)throw Error('VS Code CLI not found');
  const installed=spawnSync(code,[cli,'--user-data-dir',profile,'--extensions-dir',extensions,'--install-extension',path.resolve(vsix)],
   {env:{...process.env,ELECTRON_RUN_AS_NODE:'1',VSCODE_DEV:''},encoding:'utf8',windowsHide:true,timeout:60000});
  if(installed.status!==0)throw Error(installed.stderr||'VSIX installation failed');
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const debugPort=server.address().port;await new Promise(resolve=>server.close(resolve));
  child=spawn(code,[workspace,'--user-data-dir',profile,'--extensions-dir',extensions,
   '--remote-debugging-port='+debugPort,'--skip-welcome','--skip-release-notes','--disable-gpu'],{stdio:'ignore',windowsHide:true});
  browser=await until(()=>chromium.connectOverCDP('http://127.0.0.1:'+debugPort,{timeout:1000}),'debug endpoint');
  page=await until(()=>browser.contexts()[0]?.pages().find(p=>p.url().includes('workbench')),'workbench');
  await page.locator('.monaco-workbench').waitFor();await page.bringToFront();await sleep(3000);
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
    await runCommand('Parallax: Open Timeline');
    await until(async()=>{for(const frame of page.frames())if(frame.url().startsWith('vscode-webview:')&&
     (await frame.locator('body').innerText()).includes('Workspace baseline'))return true;},'recorded baseline');
    await fs.writeFile(path.join(workspace,'a.ts'),'// moved\n');
    await fs.writeFile(path.join(workspace,'b.ts'),'export function newName() { return 1; }\n');
    await sleep(5000);
    await runCommand('Parallax: Compare Declaration Move Candidates');
    const quick=page.locator('.quick-input-widget');
    await until(async()=>await quick.isVisible()&&(await quick.innerText()).includes('a.ts')&&(await quick.innerText()).includes('b.ts'),'file selection');
    for(const [index,name] of ['a.ts','b.ts'].entries()){
     const row=quick.locator('.monaco-list-row').filter({hasText:name});
     await row.locator('.monaco-checkbox').click();
     await until(async()=> (await quick.innerText()).includes((index+1)+' Selected'),'file '+name+' selected',5000);
    }
    await quick.getByText('OK',{exact:true}).click();
    await until(async()=>await quick.isVisible()&&(await quick.innerText()).includes('rename-and-move'),'move candidate');
    await quick.locator('.monaco-list-row').filter({hasText:'rename-and-move'}).first().click();
    await until(async()=>await quick.isVisible()&&(await quick.innerText()).includes('Removed')&&(await quick.innerText()).includes('Added'),'evidence picker');
    await quick.locator('.monaco-list-row').filter({hasText:'Removed'}).first().click();
    await until(async()=> (await page.locator('.tabs-container .tab').allInnerTexts()).some(t=>t.includes('a.ts'))&&
     (await page.locator('.monaco-editor .view-lines').allInnerTexts()).some(t=>t.includes('oldName')),'historical source');
    console.log('Installed extension displayed a rename-and-move candidate and opened its recorded source.');
 }catch(error){
  if(page){
   const debug=path.join(root,'artifacts','final-acceptance');
   await fs.mkdir(debug,{recursive:true});
   await fs.writeFile(path.join(debug,'native-moves-state.txt'),(await page.locator('body').innerText().catch(()=>'' )).slice(-5000));
   await page.screenshot({path:path.join(debug,'native-moves-state.png')}).catch(()=>{});
  }
  throw error;
 }finally{
  if(page)await page.keyboard.press('Control+Shift+W').catch(()=>{});
  if(browser)await browser.close().catch(()=>{});
  if(child&&child.exitCode===null)child.kill();
  await sleep(1000);
  const current=await fs.lstat(temp).catch(()=>undefined);
  if(current&&current.dev===identity.dev&&current.ino===identity.ino&&!current.isSymbolicLink())
   await fs.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:250}).catch(error=>console.warn('Profile cleanup:',error.message));
 }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
