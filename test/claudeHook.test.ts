import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Readable, Writable } from 'stream';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { runClaudeHook } from '../src/claudeHook';
import { ClaudeSessionBoundaryStore, parseClaudeSessionBoundary } from '../src/core/claudeSessionBoundaries';
import { hashContent } from '../src/core/content';
import { claudeHookSetupSnippet } from '../src/core/claudeHookSetup';

describe('Claude Code session boundary hooks',()=>{
 const workspaceId='a'.repeat(64);
 let root:string,workspace:string,storeRoot:string,config:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-claude-')));
  workspace=path.join(root,'workspace');storeRoot=path.join(root,'storage');config=path.join(storeRoot,'claude-hook-config-v1.json');
  await fs.mkdir(workspace);await fs.mkdir(storeRoot);
  await fs.writeFile(config,JSON.stringify({schemaVersion:1,adapter:'claude-code',workspaceId,rootPathHash:hashContent(await fs.realpath(workspace))}));
  await fs.writeFile(path.join(storeRoot,'agent-hook-control-v1.json'),JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 async function invoke(input:unknown){
  let output='';const sink=new Writable({write(chunk,_encoding,done){output+=String(chunk);done();}});
  await runClaudeHook(['--config',config],Readable.from([JSON.stringify(input)]),sink);
  assert.equal(output,'{}\n');
 }
 it('records only boundary metadata with exact-root consent and no raw payload',async()=>{
  const raw={hook_event_name:'SessionStart',session_id:'private-session',cwd:workspace,transcript_path:'secret-path',prompt:'secret prompt'};
  await invoke(raw);await invoke({...raw,hook_event_name:'SessionEnd'});
  await invoke({...raw,cwd:root});await invoke({...raw,hook_event_name:'Stop'});
  await fs.unlink(path.join(storeRoot,'agent-hook-control-v1.json'));await invoke(raw);
  const rows=await new ClaudeSessionBoundaryStore(storeRoot,workspaceId).entries();
  assert.equal(rows.length,2);assert.equal(rows[0]!.sessionKey,rows[1]!.sessionKey);
  const serialized=JSON.stringify(rows);
  for(const secret of ['private-session','secret-path','secret prompt',workspace])assert.ok(!serialized.includes(secret));
  assert.deepEqual(new Set(rows.map(row=>row.kind)),new Set(['session-started','session-ended']));
  assert.notEqual(parseClaudeSessionBoundary(raw,'b'.repeat(64)).sessionKey,rows[0]!.sessionKey);
 });
 it('generates exec-form hooks for the two session events',()=>{
  const snippet=JSON.parse(claudeHookSetupSnippet(root,config));
  assert.deepEqual(Object.keys(snippet.hooks),['SessionStart','SessionEnd']);
  const hook=snippet.hooks.SessionStart[0].hooks[0];
  assert.deepEqual(hook.args,[path.join(root,'out','claudeHook.js'),'--config',config]);
 });
 it('does not publish a staged observation when authorization is revoked',async()=>{
  const store=new ClaudeSessionBoundaryStore(storeRoot,workspaceId);
  const row=parseClaudeSessionBoundary({hook_event_name:'SessionStart',session_id:'private'},workspaceId);
  let checks=0;
  await store.append(row,async()=>++checks<3);
  assert.equal(checks,3);assert.deepEqual(await store.entries(),[]);
 });
 it('rolls bounded slots safely across concurrent writers',async()=>{
  const stores=Array.from({length:4},()=>new ClaudeSessionBoundaryStore(storeRoot,workspaceId,3));
  const rows=Array.from({length:9},(_,i)=>parseClaudeSessionBoundary({hook_event_name:'SessionStart',session_id:'session-'+i},workspaceId,1000+i));
  await Promise.all(rows.slice(0,3).map((row,i)=>stores[i]!.append(row,async()=>true)));
  await Promise.all(rows.slice(3).map((row,i)=>stores[i%4]!.append(row,async()=>true)));
  const retained=await stores[0]!.entries();
  assert.equal(retained.length,3);
  assert.equal(new Set(retained.map(row=>row.observationId)).size,3);
  assert.ok(retained.every(row=>rows.some(candidate=>candidate.observationId===row.observationId)));
  assert.deepEqual((await fs.readdir(storeRoot)).filter(name=>name.includes('maintenance')||name.endsWith('.tmp')),[]);
 });
 it('preserves full slots if authorization is revoked or a slot is corrupt',async()=>{
  const store=new ClaudeSessionBoundaryStore(storeRoot,workspaceId,1);
  const first=parseClaudeSessionBoundary({hook_event_name:'SessionStart',session_id:'first'},workspaceId,1000);
  const second=parseClaudeSessionBoundary({hook_event_name:'SessionEnd',session_id:'second'},workspaceId,2000);
  await store.append(first,async()=>true);
  let checks=0;
  await store.append(second,async()=>++checks<4);
  assert.deepEqual(await store.entries(),[first]);
  const file=path.join(storeRoot,'claude-session-boundaries-v1','0.json');
  await fs.writeFile(file,'corrupt');
  await assert.rejects(store.append(second,async()=>true));
  assert.equal(await fs.readFile(file,'utf8'),'corrupt');
 });
 const cli=process.env.PARALLAX_CLAUDE_TEST_CLI;
 (cli?it:it.skip)('receives both boundaries from the real isolated Claude CLI without an API request',async()=>{
  const helper=path.resolve(__dirname,'../src/claudeHook.js'),settings=path.join(root,'settings.json');
  const hook={type:'command',command:process.execPath,args:[helper,'--config',config],timeout:5};
  await fs.writeFile(settings,JSON.stringify({hooks:{SessionStart:[{hooks:[hook]}],SessionEnd:[{hooks:[hook]}]}}));
  const env:NodeJS.ProcessEnv={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,
   HOME:root,USERPROFILE:root,CLAUDE_CONFIG_DIR:path.join(root,'claude-config'),
   CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',ANTHROPIC_BASE_URL:'http://127.0.0.1:1',
   TEMP:process.env.TEMP,TMP:process.env.TMP};
  await promisify(execFile)(cli!,['--settings',settings,'--init-only'],{cwd:workspace,env,timeout:30000});
  const rows=await new ClaudeSessionBoundaryStore(storeRoot,workspaceId).entries();
  assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(['session-started','session-ended']));
  assert.equal(new Set(rows.map(r=>r.sessionKey)).size,1);
 });
});
