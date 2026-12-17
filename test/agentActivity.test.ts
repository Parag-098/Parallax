import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { spawn, spawnSync } from 'child_process';
import { PassThrough } from 'stream';
import { runCodexAgentHook } from '../src/agentHook';
import { hashContent } from '../src/core/content';
import { AgentActivityObservation, AgentActivityStore, MAX_AGENT_ACTIVITY_ENTRIES, MAX_AGENT_HOOK_INPUT_BYTES, agentActivityForWorkspace, parseCodexHookEvent, summarizeAgentActivity, validateAgentActivityObservation } from '../src/core/agentActivity';
import { codexHookSetupSnippet } from '../src/core/codexHookSetup';

const fixtureRoot=path.join(process.cwd(),'test','fixtures','agent-hooks');
const hookProgram=path.join(process.cwd(),'out','src','agentHook.js');
function hookEvent(name:'UserPromptSubmit'|'Stop'|'Interrupt',sessionId='codex-session-raw',turnId='codex-turn-raw',extra:Record<string,unknown>={}):Record<string,unknown>{return{hook_event_name:name,session_id:sessionId,turn_id:turnId,cwd:'C:\\workspace',prompt:'RAW_PROMPT_SENTINEL',last_assistant_message:'RAW_RESPONSE_SENTINEL',transcript_path:'C:\\private\\transcript.jsonl',tool_input:{command:'RAW_COMMAND_SENTINEL'},model:'RAW_MODEL_SENTINEL',...extra};}
function runHook(configPath:string,input:string|Buffer):{status:number|null;stdout:string;stderr:string}{const result=spawnSync(process.execPath,[hookProgram,'--config',configPath],{input,encoding:'utf8',timeout:5000,maxBuffer:1024*1024});return{status:result.status,stdout:result.stdout,stderr:result.stderr};}
async function fixtureStore():Promise<{root:string;workspace:string;workspaceId:string;store:AgentActivityStore;configPath:string;controlPath:string}>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-agent-hook-')),workspace=path.join(root,'workspace'),workspaceId=hashContent('agent-workspace'),storeRoot=path.join(root,'black-box');await fs.mkdir(workspace);await fs.mkdir(storeRoot);
 const configPath=path.join(storeRoot,'codex-hook-config-v1.json'),controlPath=path.join(storeRoot,'agent-hook-control-v1.json');await fs.writeFile(configPath,JSON.stringify({schemaVersion:1,adapter:'codex',workspaceId,rootPathHash:hashContent(await fs.realpath(workspace))}));await fs.writeFile(controlPath,JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
 return{root,workspace,workspaceId,store:new AgentActivityStore(storeRoot,workspaceId),configPath,controlPath};
}

describe('Parallax Codex hook activity',()=>{
 it('retries a transient Windows lock creation denial',async function(){
  if(process.platform!=='win32'){this.skip();return;}
  const fixture=await fixtureStore();
  const filesystem=require('fs/promises') as {open:typeof fs.open},original=filesystem.open;
  let denied=false;
  try{
   filesystem.open=async(...args:Parameters<typeof fs.open>)=>{
    if(!denied&&String(args[0]).endsWith('.jsonl.lock')&&args[1]==='wx'){
     denied=true;throw Object.assign(new Error('transient sharing denial'),{code:'EPERM'});
    }
    return original(...args);
   };
   const entry=parseCodexHookEvent(hookEvent('UserPromptSubmit','retry-session','retry-turn'),fixture.workspaceId,100);
   await fixture.store.append(entry);
   assert.ok(denied);assert.strictEqual((await fixture.store.entries()).length,1);
  }finally{filesystem.open=original;await fs.rm(fixture.root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 it('retries owned Windows lock release and surfaces a persistent denial',async function(){
  if(process.platform!=='win32'){this.skip();return;}
  const fixture=await fixtureStore();
  const filesystem=require('fs/promises') as {unlink:typeof fs.unlink},original=filesystem.unlink;
  let failures=0,alwaysDeny=false;
  try{
   filesystem.unlink=async(file:Parameters<typeof fs.unlink>[0])=>{
    if(String(file).endsWith('.jsonl.lock')&&(failures===0||alwaysDeny)){
     failures++;throw Object.assign(new Error('transient sharing denial'),{code:'EPERM'});
    }
    return original(file);
   };
   const first=parseCodexHookEvent(hookEvent('UserPromptSubmit','release-session','first'),fixture.workspaceId,100);
   await fixture.store.append(first);assert.equal(failures,1);
   const second=parseCodexHookEvent(hookEvent('UserPromptSubmit','release-session','second'),fixture.workspaceId,101);
   alwaysDeny=true;
   await assert.rejects(()=>fixture.store.append(second),/Could not release agent activity lock/);
   assert.ok(failures>1);
   assert.equal((await fixture.store.entries()).length,2,'the history write may have completed before release failed');
  }finally{
   filesystem.unlink=original;
   await fs.unlink(path.join(fixture.root,'black-box','agent-observations-v1.jsonl.lock')).catch(()=>undefined);
   await fs.rm(fixture.root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
 });
 it('generates only the three neutral lifecycle hooks with a bounded timeout',()=>{
  const extensionPath=path.resolve('C:\\Program Files\\Parallax'),configPath=path.resolve('C:\\Users\\Parag\\AppData\\Roaming\\Parallax\\codex-hook-config-v1.json'),snippet=JSON.parse(codexHookSetupSnippet(extensionPath,configPath)) as {hooks:Record<string,{hooks:{type:string;command:string;commandWindows:string;timeout:number}[]}[]>};
  assert.deepStrictEqual(Object.keys(snippet.hooks).sort(),['Interrupt','Stop','UserPromptSubmit']);for(const groups of Object.values(snippet.hooks)){assert.strictEqual(groups.length,1);assert.strictEqual(groups[0]!.hooks.length,1);assert.strictEqual(groups[0]!.hooks[0]!.type,'command');assert.strictEqual(groups[0]!.hooks[0]!.timeout,5);assert.match(groups[0]!.hooks[0]!.command,/node/);assert.match(groups[0]!.hooks[0]!.commandWindows,/node/);assert.ok(!groups[0]!.hooks[0]!.command.includes('decision'));}
  assert.throws(()=>codexHookSetupSnippet('relative-extension','relative-config'),/Invalid Codex hook setup path/);
 });

 it('keeps only hashed turn boundaries and observed local times',()=>{
  const workspaceId=hashContent('workspace'),input=hookEvent('UserPromptSubmit','raw-provider-session','raw-provider-turn'),started=parseCodexHookEvent(input,workspaceId,1000);
  assert.strictEqual(started.kind,'turn-started');assert.strictEqual(started.observedAt,1000);assert.strictEqual(started.adapter,'codex');assert.strictEqual(started.adapterVersion,1);
  assert.notStrictEqual(started.providerSessionKey,'raw-provider-session');assert.notStrictEqual(started.turnKey,'raw-provider-turn');
  const serialized=JSON.stringify(started);for(const sentinel of ['raw-provider-session','raw-provider-turn','RAW_PROMPT_SENTINEL','RAW_RESPONSE_SENTINEL','RAW_COMMAND_SENTINEL','RAW_MODEL_SENTINEL','transcript_path','C:\\\\workspace'])assert.ok(!serialized.includes(sentinel),`discarded ${sentinel}`);
  assert.throws(()=>parseCodexHookEvent({...input,hook_event_name:'PostToolUse'},workspaceId,1000),/Unsupported Codex hook event/);
  assert.throws(()=>parseCodexHookEvent({...input,turn_id:'.'.repeat(257)},workspaceId,1000),/Invalid Codex session or turn/);
  assert.throws(()=>validateAgentActivityObservation({...started,unexpected:'not persisted'}),/Invalid agent activity/);
 });

 it('summarizes stop, interrupt, open, and reordered observations without negative time',()=>{
  const workspaceId=hashContent('workspace'),start=parseCodexHookEvent(hookEvent('UserPromptSubmit','s1','t1'),workspaceId,100),stop=parseCodexHookEvent(hookEvent('Stop','s1','t1'),workspaceId,150),interruptStart=parseCodexHookEvent(hookEvent('UserPromptSubmit','s2','t2'),workspaceId,200),interrupted=parseCodexHookEvent(hookEvent('Interrupt','s2','t2'),workspaceId,250),open=parseCodexHookEvent(hookEvent('UserPromptSubmit','s3','t3'),workspaceId,300);
  const turns=summarizeAgentActivity([start,stop,interruptStart,interrupted,open]);assert.deepStrictEqual(turns.map(turn=>turn.state),['open','interrupted','stopped']);assert.strictEqual(turns[1]!.durationMs,50);assert.strictEqual(turns[2]!.durationMs,50);
  const reordered=summarizeAgentActivity([parseCodexHookEvent(hookEvent('Stop','s4','t4'),workspaceId,400),parseCodexHookEvent(hookEvent('UserPromptSubmit','s4','t4'),workspaceId,500)]);assert.strictEqual(reordered[0]!.state,'incomplete');assert.strictEqual(reordered[0]!.durationMs,undefined);
 });

 it('appends bounded versioned records, de-duplicates deliveries, and retains whole turns',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-agent-store-')),workspaceId=hashContent('workspace');
  try{
   const store=new AgentActivityStore(root,workspaceId),start=parseCodexHookEvent(hookEvent('UserPromptSubmit','s1','t1'),workspaceId,100),stop=parseCodexHookEvent(hookEvent('Stop','s1','t1'),workspaceId,150);await store.append(start);await store.append(start);await store.append(stop);
   const raw=await fs.readFile(path.join(root,'agent-observations-v1.jsonl'),'utf8');assert.strictEqual(raw.split('\n').filter(Boolean).length,2);assert.ok(raw.endsWith('\n'));assert.strictEqual(raw.includes('RAW_PROMPT_SENTINEL'),false);assert.deepStrictEqual((await store.turns()).map(turn=>turn.state),['stopped']);
   const limited=new AgentActivityStore(path.join(root,'limited'),workspaceId,{maxEntries:4,maxBytes:4096});for(let index=0;index<3;index++){const id=`turn-${index}`,began=parseCodexHookEvent(hookEvent('UserPromptSubmit','retention',id),workspaceId,100+index),ended=parseCodexHookEvent(hookEvent('Stop','retention',id),workspaceId,105+index);await limited.append(began);await limited.append(ended);}
   assert.strictEqual((await limited.entries()).length,4);assert.strictEqual((await limited.turns()).length,2);assert.strictEqual((await limited.turns())[0]!.startedAt,102);assert.ok(MAX_AGENT_ACTIVITY_ENTRIES>=1000);
   const page=agentActivityForWorkspace(await new AgentActivityStore(root,workspaceId,{maxEntries:MAX_AGENT_ACTIVITY_ENTRIES}).turns());assert.strictEqual(page.truncated,false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('serializes concurrent hook appends and isolates malformed/corrupt history',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-agent-concurrent-')),workspaceId=hashContent('workspace');
  try{
   const stores=[new AgentActivityStore(root,workspaceId),new AgentActivityStore(root,workspaceId)];await Promise.all(Array.from({length:6},async(_unused,index)=>{const id=`concurrent-${index}`;await stores[index%2]!.append(parseCodexHookEvent(hookEvent('UserPromptSubmit','parallel',id),workspaceId,100+index));await stores[index%2]!.append(parseCodexHookEvent(hookEvent('Stop','parallel',id),workspaceId,110+index));}));assert.strictEqual((await stores[0]!.turns()).length,6);
   await assert.rejects(()=>stores[0]!.append({...parseCodexHookEvent(hookEvent('UserPromptSubmit'),workspaceId,999),prompt:'must never persist'} as unknown as AgentActivityObservation),/Invalid agent activity/);
   await fs.writeFile(path.join(root,'agent-observations-v1.jsonl'),'{"broken":true}\n');await assert.rejects(()=>stores[0]!.entries());
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('serializes competing stale-lock recovery without dropping observations',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-agent-stale-lock-')),workspaceId=hashContent('workspace'),dead=spawnSync(process.execPath,['-e','process.exit(0)']);
  try{
   assert.ok(dead.pid,'stale lock fixture must have a process id');
   await fs.writeFile(path.join(root,'agent-observations-v1.jsonl.lock'),JSON.stringify({token:'stale-owner',pid:dead.pid,host:os.hostname()}));
   const stores=Array.from({length:6},()=>new AgentActivityStore(root,workspaceId));
   await Promise.all(stores.map((store,index)=>store.append(parseCodexHookEvent(hookEvent('UserPromptSubmit','stale-lock-session',`turn-${index}`),workspaceId,100+index))));
   assert.strictEqual((await stores[0]!.entries()).length,6);
   assert.strictEqual((await stores[0]!.turns()).length,6);
   await assert.rejects(()=>fs.lstat(path.join(root,'agent-observations-v1.jsonl.lock.reclaim')),{code:'ENOENT'});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('preserves an old ownerless lock instead of reclaiming a suspended creator',async()=>{
  const fixture=await fixtureStore(),lock=path.join(fixture.root,'black-box','agent-observations-v1.jsonl.lock');
  try{
   await fs.writeFile(lock,'');
   const old=new Date(Date.now()-60_000);await fs.utimes(lock,old,old);
   const entry=parseCodexHookEvent(hookEvent('UserPromptSubmit','ownerless-session','turn'),fixture.workspaceId,100);
   await assert.rejects(()=>fixture.store.append(entry),/Agent activity history is busy/);
   assert.equal(await fs.readFile(lock,'utf8'),'');
   assert.equal((await fixture.store.entries()).length,0);
  }finally{await fs.rm(fixture.root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 it('fails closed when a crashed stale-lock recovery leaves a reclaim claim',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-agent-orphaned-reclaim-')),workspaceId=hashContent('workspace'),dead=spawnSync(process.execPath,['-e','process.exit(0)']);
  try{
   assert.ok(dead.pid,'orphaned reclaim fixture must have a process id');
   const store=new AgentActivityStore(root,workspaceId),existing=parseCodexHookEvent(hookEvent('UserPromptSubmit','preserved-session','preserved-turn'),workspaceId,100),historyPath=path.join(root,'agent-observations-v1.jsonl'),claimPath=`${historyPath}.lock.reclaim`;
   await store.append(existing);
   const before=await fs.readFile(historyPath,'utf8');
   await fs.mkdir(claimPath);
   await fs.writeFile(path.join(claimPath,'owner.json'),JSON.stringify({token:'abandoned-claim',pid:dead.pid,host:os.hostname()}));
   await fs.writeFile(`${historyPath}.lock`,JSON.stringify({token:'stale-lock-owner',pid:dead.pid,host:os.hostname()}));
   const stores=Array.from({length:4},()=>new AgentActivityStore(root,workspaceId));
   await Promise.all(stores.map((current,index)=>assert.rejects(()=>current.append(parseCodexHookEvent(hookEvent('UserPromptSubmit','blocked-session',`turn-${index}`),workspaceId,200+index)),/Agent activity history is busy/)));
   assert.strictEqual(await fs.readFile(historyPath,'utf8'),before);
   assert.strictEqual((await fs.readFile(`${historyPath}.lock`,'utf8')).includes('stale-lock-owner'),true);
   assert.strictEqual((await store.entries()).length,1);
   assert.strictEqual((await fs.readFile(path.join(claimPath,'owner.json'),'utf8')).includes('abandoned-claim'),true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('runs a Codex fixture and persists no prompt, response, tool, path, environment, or provider identifiers',async()=>{
  const fixture=await fixtureStore();
  try{
   const start=JSON.parse(await fs.readFile(path.join(fixtureRoot,'codex-user-prompt-submit.json'),'utf8')) as Record<string,unknown>,stop=JSON.parse(await fs.readFile(path.join(fixtureRoot,'codex-stop.json'),'utf8')) as Record<string,unknown>;
   start.cwd=fixture.workspace;stop.cwd=fixture.workspace;
   for(const input of [start,stop]){const result=runHook(fixture.configPath,JSON.stringify(input));assert.strictEqual(result.status,0,result.stderr);assert.strictEqual(result.stdout,'{}\n');}
   const sidecar=await fs.readFile(path.join(path.dirname(fixture.configPath),'agent-observations-v1.jsonl'),'utf8');for(const sentinel of ['PARALLAX_PROMPT_SENTINEL','PARALLAX_RESPONSE_SENTINEL','PARALLAX_TOOL_SENTINEL','TRANSCRIPT_PATH_SENTINEL','MODEL_IDENTIFIER_SENTINEL','codex-session-fixture-raw','codex-turn-fixture-raw',fixture.workspace,'transcript_path','tool_input','permission_mode'])assert.ok(!sidecar.includes(sentinel),`sidecar excludes ${sentinel}`);
   const rows=await fixture.store.entries();assert.strictEqual(rows.length,2);assert.deepStrictEqual((await fixture.store.turns()).map(turn=>turn.state),['stopped']);assert.ok(rows.every(row=>row.adapter==='codex'&&row.adapterVersion===1));
  }finally{await fs.rm(fixture.root,{recursive:true,force:true});}
 });

 it('finishes a complete bounded JSON hook while the input pipe remains open',async()=>{
  const fixture=await fixtureStore();
  try{
   const input=hookEvent('UserPromptSubmit','raw-open-session','raw-open-turn',{prompt:'sentinel \\" } { \\ and unicode ☃'});
   input.cwd=fixture.workspace;
   const result=await new Promise<{code:number|null;stdout:string}>((resolve,reject)=>{
    const child=spawn(process.execPath,[hookProgram,'--config',fixture.configPath],{stdio:['pipe','pipe','pipe']});
    let stdout='';child.stdout.setEncoding('utf8');child.stdout.on('data',(part:string)=>{stdout+=part;});
    const timer=setTimeout(()=>{child.kill();reject(new Error('Hook did not finish with an open input pipe'));},4000);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('close',code=>{clearTimeout(timer);resolve({code,stdout});});
    const bytes=Buffer.from(JSON.stringify(input));
    child.stdin.write(bytes.subarray(0,Math.floor(bytes.length/2)));
    child.stdin.write(bytes.subarray(Math.floor(bytes.length/2)));
   });
   assert.strictEqual(result.code,0);assert.strictEqual(result.stdout,'{}\n');
   const rows=await fixture.store.entries();assert.strictEqual(rows.length,1);assert.strictEqual(rows[0]!.kind,'turn-started');
   const stored=JSON.stringify(rows);for(const value of ['raw-open-session','raw-open-turn','sentinel',fixture.workspace])assert.ok(!stored.includes(value));
  }finally{await fs.rm(fixture.root,{recursive:true,force:true});}
 });

 it('rechecks recording consent and workspace identity after waiting for input',async()=>{
  const fixture=await fixtureStore();
  try{
   const original=await fs.readFile(fixture.configPath,'utf8');
   for(const change of ['disabled','replaced'] as const){
    await fs.writeFile(fixture.configPath,original);
    await fs.writeFile(fixture.controlPath,JSON.stringify({schemaVersion:1,workspaceId:fixture.workspaceId,enabled:true,updatedAt:Date.now()}));
    const input=new PassThrough(),output=new PassThrough();
    const pending=runCodexAgentHook(['--config',fixture.configPath],input,output);
    const deadline=Date.now()+800;
    while(input.listenerCount('data')===0&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
    assert.ok(input.listenerCount('data')>0,'hook is waiting for input');
    if(change==='disabled')await fs.writeFile(fixture.controlPath,JSON.stringify({schemaVersion:1,workspaceId:fixture.workspaceId,enabled:false,updatedAt:Date.now()}));
    else await fs.writeFile(fixture.configPath,JSON.stringify({...JSON.parse(original),workspaceId:hashContent('replacement-workspace')}));
    const event=hookEvent('UserPromptSubmit','s','t');event.cwd=fixture.workspace;input.write(JSON.stringify(event));
    await pending;assert.strictEqual((await fixture.store.entries()).length,0,change);
   }
  }finally{await fs.rm(fixture.root,{recursive:true,force:true});}
 });

 it('checks authorization inside the lock before publishing and removes the temporary file on revocation',async()=>{
  const fixture=await fixtureStore();
  try{
   const root=path.dirname(fixture.configPath),lock=path.join(root,'agent-observations-v1.jsonl.lock');
   await fs.writeFile(lock,JSON.stringify({token:'held-by-test',pid:process.pid,host:os.hostname()}));
   let enabled=true,checks=0;
   const entry=parseCodexHookEvent(hookEvent('UserPromptSubmit','s','t'),fixture.workspaceId,100);
   const pending=fixture.store.append(entry,async()=>{checks++;return enabled;});
   await new Promise(resolve=>setTimeout(resolve,40));enabled=false;await fs.unlink(lock);await pending;
   assert.strictEqual(checks,1);assert.deepStrictEqual(await fixture.store.entries(),[]);
   assert.ok(!(await fs.readdir(root)).some(name=>name.endsWith('.tmp')));
  }finally{await fs.rm(fixture.root,{recursive:true,force:true});}
 });

 it('fails closed for stale, disabled, wrong-root, unsupported, and oversized hook input',async()=>{
  const fixture=await fixtureStore();
  try{
   const input=hookEvent('UserPromptSubmit','s','t');input.cwd=fixture.workspace;
   const execute=async():Promise<void>=>{const result=runHook(fixture.configPath,JSON.stringify(input));assert.strictEqual(result.status,0);assert.strictEqual(result.stdout,'{}\n');};
   await fs.writeFile(fixture.controlPath,JSON.stringify({schemaVersion:1,workspaceId:fixture.workspaceId,enabled:true,updatedAt:Date.now()-30_000}));await execute();assert.strictEqual((await fixture.store.entries()).length,0);
   await fs.writeFile(fixture.controlPath,JSON.stringify({schemaVersion:1,workspaceId:fixture.workspaceId,enabled:false,updatedAt:Date.now()}));await execute();assert.strictEqual((await fixture.store.entries()).length,0);
   await fs.writeFile(fixture.controlPath,JSON.stringify({schemaVersion:1,workspaceId:fixture.workspaceId,enabled:true,updatedAt:Date.now()}));input.cwd=path.join(fixture.root,'wrong-root');await execute();assert.strictEqual((await fixture.store.entries()).length,0);
   input.cwd=fixture.workspace;input.hook_event_name='UnsupportedEvent';await execute();assert.strictEqual((await fixture.store.entries()).length,0);
   const oversized=Buffer.alloc(MAX_AGENT_HOOK_INPUT_BYTES+1,0x20),result=runHook(fixture.configPath,oversized);assert.strictEqual(result.status,0);assert.strictEqual(result.stdout,'{}\n');assert.strictEqual((await fixture.store.entries()).length,0);
  }finally{await fs.rm(fixture.root,{recursive:true,force:true});}
 });
});
