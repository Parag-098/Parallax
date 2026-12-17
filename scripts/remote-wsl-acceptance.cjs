const {spawn,spawnSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const fs=require('node:fs/promises');
const path=require('node:path');
const net=require('node:net');
const {randomUUID}=require('node:crypto');
const root=process.env.PARALLAX_WSL_ACCEPTANCE_ROOT ? path.resolve(process.env.PARALLAX_WSL_ACCEPTANCE_ROOT) : path.resolve(__dirname,'../artifacts/remote-wsl-validation');
const code=process.env.PARALLAX_WSL_VSCODE_EXECUTABLE||path.join(root,'vscode-1.108','Code.exe');
const distro=process.env.PARALLAX_WSL_DISTRO||'Ubuntu';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,seconds=120){for(let i=0;i<seconds;i++){try{const v=await fn();if(v)return v;}catch{}await sleep(1000);}throw Error('Timed out: '+label);}
(async()=>{
  if(!process.env.PARALLAX_WSL_SERVER_LINK||!process.env.PARALLAX_WSL_SERVER_ROOT||
    process.env.VSCODE_AGENT_FOLDER!==process.env.PARALLAX_WSL_SERVER_ROOT)
    throw Error('Set PARALLAX_WSL_SERVER_LINK and set VSCODE_AGENT_FOLDER to the isolated PARALLAX_WSL_SERVER_ROOT before launching');
  if((process.env.PARALLAX_WSL_APPLY_RESTORE==='1'||process.env.PARALLAX_WSL_SWITCH_ROOT==='1')&&process.env.PARALLAX_WSL_LIFECYCLE!=='1')
    throw Error('Restore and root-switch checks require PARALLAX_WSL_LIFECYCLE=1');
  await fs.mkdir(root,{recursive:true});
  const profile=await fs.mkdtemp(path.join(root,'acceptance-run-'));
  const extensions=path.join(profile,'extensions');
  const workspace='/var/tmp/parallax-wsl-acceptance-'+randomUUID();
  const secondWorkspace='/var/tmp/parallax-wsl-acceptance-'+randomUUID();
  const createdWorkspaces=[];
  try{
  await fs.cp(path.join(root,'extensions'),extensions,{recursive:true,errorOnExist:true,force:false});
  const workspaceUNC='\\\\wsl.localhost\\'+distro+workspace.replaceAll('/','\\');
  const created=spawnSync('wsl.exe',['-d',distro,'--','mkdir',workspace],{encoding:'utf8',windowsHide:true});
  if(created.status!==0)throw Error('Could not create isolated WSL workspace: '+created.stderr);
  createdWorkspaces.push(workspace);
  await fs.writeFile(path.join(workspaceUNC,'example.ts'),'export const value = 1;\n');
  const git=(...args)=>{const result=spawnSync('wsl.exe',['-d',distro,'--','env','-i','PATH=/usr/bin:/bin',
    'HOME='+workspace,'GIT_CONFIG_NOSYSTEM=1','GIT_CONFIG_GLOBAL=/dev/null','git','-C',workspace,
    '--git-dir='+workspace+'/.git','--work-tree='+workspace,
    '-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false','-c','user.name=Parallax Test','-c','user.email=parallax-test@example.invalid',...args],{encoding:'utf8',windowsHide:true});
    if(result.status!==0)throw Error('Isolated Git fixture failed: '+result.stderr);};
  git('init','-q');git('add','example.ts');git('commit','-qm','Initial fixture');
  await fs.mkdir(path.join(profile,'User'),{recursive:true});
  await fs.writeFile(path.join(profile,'User/settings.json'),JSON.stringify({
    'security.workspace.trust.enabled':false,'parallax.recordingEnabled':false,'parallax.debounceMs':0,
    'workbench.startupEditor':'none','extensions.autoUpdate':false,'update.mode':'none','telemetry.telemetryLevel':'off',
    ...(process.env.PARALLAX_WSL_APPLY_RESTORE==='1'?{'window.dialogStyle':'custom'}:{})
  }));
  const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
  const child=spawn(code,['--user-data-dir',profile,'--extensions-dir',extensions,'--remote','wsl+'+distro,
    '--folder-uri','vscode-remote://wsl+'+distro+workspace,
    '--remote-debugging-port='+port,'--skip-welcome','--skip-release-notes','--disable-gpu'],{stdio:'ignore',windowsHide:true});
  let browser,page;
  try{
    browser=await until(async()=>await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:1000}),'CDP');
    page=await until(()=>browser.contexts()[0]?.pages().find(p=>p.url().includes('workbench')),'workbench');
    await until(async()=> (await page.locator('.statusbar-item').allTextContents()).some(s=>s.includes('WSL: '+distro)),'WSL connection',150);
    if(process.env.PARALLAX_WSL_SERVER_LINK){
      const isolated=process.env.PARALLAX_WSL_SERVER_ROOT,link=process.env.PARALLAX_WSL_SERVER_LINK;
      if(!isolated)throw Error('An isolated server root is required');
      const processes=spawnSync('wsl.exe',['-d',distro,'--','ps','-eo','args'],{encoding:'utf8',windowsHide:true});
      const matches=(processes.stdout||'').split('\n').some(args=>(args.includes(link+'/bin/')||args.includes(isolated+'/bin/'))&&
        args.includes('--extensions-dir='+isolated+'/extensions'));
      if(processes.status!==0||!matches)throw Error('Remote server is outside the isolated test folder (ps status '+processes.status+', bytes '+(processes.stdout||'').length+', '+(processes.stderr||'')+'): '+
        (processes.stdout||'').split('\n').filter(args=>args.includes(link+'/')||args.includes(isolated+'/')).join('\n'));
    }
    console.log('Connected to WSL '+distro);
    await page.keyboard.press('Control+Shift+P');await page.locator('.quick-input-widget input').waitFor();
    await page.keyboard.type('Parallax: Open Timeline');await sleep(800);await page.keyboard.press('Enter');
    const frame=await until(async()=>{for(const f of page.frames())if(f.url().startsWith('vscode-webview:') && await f.getByRole('button',{name:'Start recording',exact:true}).count())return f;},'remote Parallax sidebar');
    await frame.getByRole('button',{name:'Start recording',exact:true}).evaluate(button=>button.click());
    const activeFrame=await until(async()=>{for(const f of page.frames())if(f.url().startsWith('vscode-webview:') && (await f.locator('body').innerText()).includes('Workspace baseline') && (await f.locator('body').innerText()).includes('Recording'))return f;},'workspace baseline');
    await page.keyboard.press('Control+P');await page.locator('.quick-input-widget input').waitFor();await page.keyboard.type('example.ts');await sleep(900);await page.keyboard.press('Enter');
    await until(async()=> (await page.locator('.tabs-container .tab').allInnerTexts()).some(t=>t.includes('example.ts')),'remote editor');await sleep(1000);
    await page.locator('.view-lines').first().click();await page.keyboard.press('Control+End');await page.keyboard.insertText('\nexport const remoteValue = 2;');await page.keyboard.press('Control+S');await sleep(5000);
    await until(async()=> (await fs.readFile(path.join(workspaceUNC,'example.ts'),'utf8')).includes('remoteValue'),'saved remote file');
    const firstVersion=await fs.readFile(path.join(workspaceUNC,'example.ts'),'utf8');
    if(!firstVersion.includes('remoteValue')||firstVersion.includes('laterValue'))throw Error('Unexpected earlier fixture content');
    await activeFrame.getByRole('button',{name:'Refresh history'}).evaluate(button=>button.click());
    await until(async()=> (await activeFrame.locator('.event-row').allInnerTexts()).some(s=>s.includes('example.ts')&&/Saved|Changed/.test(s)),'recorded remote file event');
    console.log('Remote file event visible in sidebar');
    git('add','example.ts');git('commit','-qm','Update fixture');
    await until(async()=>{await activeFrame.getByRole('button',{name:'Refresh history'}).evaluate(button=>button.click());
      await sleep(1000);return (await activeFrame.locator('.event-row').allInnerTexts()).some(s=>/Git commit|Git HEAD changed/.test(s));},'remote Git event',60);
    console.log('Remote Git event visible in sidebar');
    if(process.env.PARALLAX_WSL_LIFECYCLE==='1'){
    // Insert exact text into the synthetic editor without triggering completion.
    const file=path.join(workspaceUNC,'example.ts');
    await page.locator('.tabs-container .tab').filter({hasText:'example.ts'}).first().click();
    await page.locator('.view-lines').first().click();await page.keyboard.press('Control+End');
    await page.keyboard.insertText('\nexport const laterValue = 3;');await page.keyboard.press('Control+S');
    await until(async()=> (await fs.readFile(file,'utf8')).includes('laterValue'),'second remote save');
    const rows=activeFrame.locator('.event-row').filter({hasText:'example.ts'});
    await until(async()=>{await activeFrame.getByRole('button',{name:'Refresh history'}).evaluate(button=>button.click());
      await sleep(500);return await rows.count()>=2;},'remote file versions');
    await rows.first().click();
    const before=await fs.readFile(file,'utf8');
    await activeFrame.getByRole('button',{name:'Preview file restore…'}).evaluate(button=>button.click());
    await until(async()=> (await page.locator('.tabs-container .tab').allInnerTexts()).some(t=>t.includes('Restore preview: example.ts')),'remote restore preview');
    await until(async()=> (await page.locator('.view-lines').allInnerTexts()).some(text=>text.includes('laterValue')),'restore preview contains the later edit');
    const confirmation=page.getByRole('button',{name:'Restore',exact:true});
    await confirmation.waitFor({timeout:30000});
    await page.keyboard.press('Escape');await confirmation.waitFor({state:'hidden',timeout:30000});
    if(await fs.readFile(file,'utf8')!==before)throw Error('Cancelled remote restore changed the workspace');
    console.log('Remote restore preview and cancellation preserved the file');
    if(process.env.PARALLAX_WSL_APPLY_RESTORE==='1'){
      // This file belongs to the fresh synthetic fixture created above.
      if(!before.includes('remoteValue')||!before.includes('laterValue'))throw Error('Unexpected fixture content');
      await activeFrame.getByRole('button',{name:'Preview file restore…'}).evaluate(button=>button.click());
      await confirmation.waitFor({timeout:30000});
      if(await fs.readFile(file,'utf8')!==before)throw Error('Fixture changed before confirmation');
      await confirmation.click();
      await until(async()=>await fs.readFile(file,'utf8')===firstVersion,'confirmed remote restore');
      console.log('Confirmed remote restore preserved the earlier fixture version');
    }
    await page.keyboard.press('Control+Shift+P');await page.locator('.quick-input-widget input').waitFor();
    await page.keyboard.type('Developer: Reload Window');await sleep(800);await page.keyboard.press('Enter');await sleep(5000);
    page=await until(()=>browser.contexts()[0]?.pages().find(p=>p.url().includes('workbench')),'reloaded workbench',120);
    await page.locator('.monaco-workbench').waitFor();
    await page.keyboard.press('Control+Shift+P');await page.locator('.quick-input-widget input').waitFor();
    await page.keyboard.type('Parallax: Open Timeline');await sleep(800);await page.keyboard.press('Enter');
    await until(async()=>{for(const f of page.frames())if(f.url().startsWith('vscode-webview:') &&
      (await f.locator('.event-row').allInnerTexts()).some(s=>s.includes('example.ts')))return true;},'remote history after reload',120);
    console.log('Remote history remained visible after window reload');
    if(process.env.PARALLAX_WSL_SWITCH_ROOT==='1'){
      const created=spawnSync('wsl.exe',['-d',distro,'--','mkdir',secondWorkspace],{encoding:'utf8',windowsHide:true});
      if(created.status!==0)throw Error('Could not create second isolated workspace: '+created.stderr);
      createdWorkspaces.push(secondWorkspace);
      const secondFile=path.join('\\\\wsl.localhost\\'+distro+secondWorkspace.replaceAll('/','\\'),'example.ts');
      await fs.writeFile(secondFile,'export const secondRoot = true;\n');
      const switchTo=async target=>{
        const cli=path.join(path.dirname(code),'resources/app/out/cli.js');
        const launcher=spawn(code,[cli,'--user-data-dir',profile,'--extensions-dir',extensions,'--reuse-window','--remote','wsl+'+distro,
          '--folder-uri','vscode-remote://wsl+'+distro+target],{stdio:'ignore',windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
        launcher.on('error',error=>console.warn('Window switch launcher:',error.message));
        const name=target.split('/').pop();
        page=await until(async()=>{for(const context of browser.contexts())for(const candidate of context.pages()){
          if(!candidate.url().includes('workbench'))continue;
          const dialog=candidate.locator('.monaco-dialog-box');
          if(await dialog.isVisible()){
            const message=await dialog.innerText();
            if(!message.includes('Restore preview: example.ts'))throw Error('Unexpected save dialog: '+message);
            await dialog.getByRole('button',{name:"Don't Save"}).click();
          }
          if((await candidate.title()).includes(name))return candidate;
        }},'remote root '+name,120);
        await page.locator('.monaco-workbench').waitFor();
        await until(async()=>{
          const input=page.locator('.quick-input-widget input');
          if(!await input.isVisible())await page.keyboard.press('Control+Shift+P');
          await input.waitFor({timeout:3000});await input.fill('>Parallax: Open Timeline');
          const command=page.locator('.quick-input-list .monaco-list-row').filter({hasText:'Parallax: Open Timeline'}).first();
          try{await command.waitFor({timeout:3000});await command.click();return true;}
          catch{await page.keyboard.press('Escape');return false;}
        },'remote timeline command after root switch',60);
      };
      await switchTo(secondWorkspace);
      const secondFrame=await until(async()=>{for(const f of page.frames())if(f.url().startsWith('vscode-webview:')&&
        await f.getByRole('button',{name:'Start recording',exact:true}).count())return f;},'second-root timeline');
      await secondFrame.getByRole('button',{name:'Start recording',exact:true}).evaluate(button=>button.click());
      await until(async()=> (await secondFrame.locator('body').innerText()).includes('Workspace baseline'),'second-root baseline');
      await fs.appendFile(secondFile,'export const secondChange = true;\n');
      const secondOnly=path.join('\\\\wsl.localhost\\'+distro+secondWorkspace.replaceAll('/','\\'),'second-root-only.ts');
      await fs.writeFile(secondOnly,'export const secondOnly = true;\n');
      await until(async()=>{await secondFrame.getByRole('button',{name:'Refresh history'}).evaluate(button=>button.click());
        await sleep(500);const rows=await secondFrame.locator('.event-row').allInnerTexts();
        return rows.some(s=>s.includes('example.ts')&&/Saved|Changed/.test(s))&&rows.some(s=>s.includes('second-root-only.ts'));},'second-root events');
      await switchTo(workspace);
      await until(async()=>{for(const f of page.frames())if(f.url().startsWith('vscode-webview:')){
        const rows=await f.locator('.event-row').allInnerTexts();
        if(rows.some(s=>s.includes('example.ts'))&&!rows.some(s=>s.includes('second-root-only.ts')))return true;
      }},'isolated original-root history after switch');
      console.log('Remote root switching preserved separate recording and original history');
    }
    }
    await page.keyboard.press('Control+Shift+W');await sleep(1500);
  }finally{if(page)await page.keyboard.press('Control+Shift+W').catch(()=>{});await sleep(2000);if(browser)await browser.close().catch(()=>{});if(child.exitCode===null)child.kill();}
  }finally{
    for(const workspace of createdWorkspaces){
      const cleanup=spawnSync('wsl.exe',['-d',distro,'--','python3','-c',
        'import os,re,shutil,sys; p=sys.argv[1]; assert re.fullmatch(r"/var/tmp/parallax-wsl-acceptance-[0-9a-f-]{36}",p) and os.path.realpath(p)==p and not os.path.islink(p); shutil.rmtree(p)',workspace],{encoding:'utf8',windowsHide:true});
      if(cleanup.status!==0)console.warn('Could not remove owned WSL fixture:',workspace,cleanup.stderr);
    }
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:500}).catch(error=>console.warn('Could not remove owned test profile:',profile,error.message));
  }
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
