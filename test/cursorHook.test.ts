import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Readable, Writable } from 'stream';
import { runCursorHook } from '../src/cursorHook';
import { CursorSessionBoundaryStore, parseCursorSessionBoundary } from '../src/core/cursorSessionBoundaries';
import { hashContent } from '../src/core/content';
import { cursorHookSetupSnippet } from '../src/core/cursorHookSetup';

describe('Cursor session boundary hooks',()=>{
 const workspaceId='a'.repeat(64);
 let root:string,workspace:string,storeRoot:string,config:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-cursor-')));
  workspace=path.join(root,'workspace');storeRoot=path.join(root,'storage');config=path.join(storeRoot,'black-box','cursor-hook-config-v1.json');
  await fs.mkdir(workspace);await fs.mkdir(path.dirname(config),{recursive:true});
  await fs.writeFile(config,JSON.stringify({schemaVersion:1,adapter:'cursor',workspaceId,rootPathHash:hashContent(await fs.realpath(workspace))}));
  await fs.writeFile(path.join(path.dirname(config),'agent-hook-control-v1.json'),JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 async function invoke(input:unknown){
  let output='';const sink=new Writable({write(chunk,_encoding,done){output+=String(chunk);done();}});
  await runCursorHook(['--config',config],Readable.from([JSON.stringify(input)]),sink);
  assert.equal(output,'{}\n');
 }
 it('records only boundary metadata with exact-root consent and no raw payload',async()=>{
  const raw={hook_event_name:'sessionStart',session_id:'private-session',workspace_roots:[workspace],transcript_path:'secret-path',prompt:'secret prompt'};
  await invoke(raw);await invoke({...raw,hook_event_name:'sessionEnd'});
  await invoke({...raw,workspace_roots:[root]});await invoke({...raw,hook_event_name:'Stop'});
  await fs.unlink(path.join(path.dirname(config),'agent-hook-control-v1.json'));await invoke(raw);
  const rows=await new CursorSessionBoundaryStore(storeRoot,workspaceId).entries();
  assert.equal(rows.length,2);assert.equal(rows[0]!.sessionKey,rows[1]!.sessionKey);
  const serialized=JSON.stringify(rows);
  for(const secret of ['private-session','secret-path','secret prompt',workspace])assert.ok(!serialized.includes(secret));
  assert.deepEqual(new Set(rows.map(row=>row.kind)),new Set(['session-started','session-ended']));
  assert.notEqual(parseCursorSessionBoundary(raw,'b'.repeat(64)).sessionKey,rows[0]!.sessionKey);
 });
 it('generates command hooks for the two session events',()=>{
  const snippet=JSON.parse(cursorHookSetupSnippet(root,config));
  assert.equal(snippet.version,1);
  assert.deepEqual(Object.keys(snippet.hooks),['sessionStart','sessionEnd']);
  assert.ok(snippet.hooks.sessionStart[0].command.includes('cursorHook.js'));
  assert.equal(snippet.hooks.sessionStart[0].timeout,5);
 });
 it('does not publish a staged observation when authorization is revoked',async()=>{
  const store=new CursorSessionBoundaryStore(storeRoot,workspaceId);
  const row=parseCursorSessionBoundary({hook_event_name:'sessionStart',session_id:'private'},workspaceId);
  let checks=0;
  await store.append(row,async()=>++checks<3);
  assert.equal(checks,3);assert.deepEqual(await store.entries(),[]);
 });
 it('fences pending history operations before staging and before publication',async()=>{
  const store=new CursorSessionBoundaryStore(storeRoot,workspaceId);
  const row=parseCursorSessionBoundary({hook_event_name:'sessionStart',session_id:'private'},workspaceId);
  for(const marker of ['.parallax-history-import-incomplete','.parallax-history-merge-pending','.parallax-history-deletion-pending']){
   const file=path.join(storeRoot,marker);await fs.writeFile(file,'pending');
   await assert.rejects(store.append(row,async()=>true),/History/);await fs.unlink(file);
  }
  let checks=0;const marker=path.join(storeRoot,'.parallax-history-merge-pending');
  await assert.rejects(store.append(row,async()=>{if(++checks===3)await fs.writeFile(marker,'pending');return true;}),/merge is pending/);
  await fs.unlink(marker);assert.deepEqual(await store.entries(),[]);
  await store.append(row,async()=>true);
  const dir=path.join(storeRoot,'cursor-session-boundaries-v1'),names=await fs.readdir(dir);
  assert.equal(names.length,1);assert.equal((await fs.stat(path.join(dir,names[0]!))).nlink,1);
  assert.deepEqual((await fs.readdir(storeRoot)).filter(name=>name.endsWith('.tmp')),[]);
 });
 it('rolls bounded slots safely across concurrent writers',async()=>{
  const stores=Array.from({length:4},()=>new CursorSessionBoundaryStore(storeRoot,workspaceId,3));
  const rows=Array.from({length:9},(_,i)=>parseCursorSessionBoundary({hook_event_name:'sessionStart',session_id:'session-'+i},workspaceId,1000+i));
  await Promise.all(rows.slice(0,3).map((row,i)=>stores[i]!.append(row,async()=>true)));
  await Promise.all(rows.slice(3).map((row,i)=>stores[i%4]!.append(row,async()=>true)));
  const retained=await stores[0]!.entries();
  assert.equal(retained.length,3);
  assert.equal(new Set(retained.map(row=>row.observationId)).size,3);
  assert.ok(retained.every(row=>rows.some(candidate=>candidate.observationId===row.observationId)));
  assert.deepEqual((await fs.readdir(storeRoot)).filter(name=>name.includes('maintenance')||name.endsWith('.tmp')),[]);
 });
 it('preserves full slots if authorization is revoked or a slot is corrupt',async()=>{
  const store=new CursorSessionBoundaryStore(storeRoot,workspaceId,1);
  const first=parseCursorSessionBoundary({hook_event_name:'sessionStart',session_id:'first'},workspaceId,1000);
  const second=parseCursorSessionBoundary({hook_event_name:'sessionEnd',session_id:'second'},workspaceId,2000);
  await store.append(first,async()=>true);
  let checks=0;
  await store.append(second,async()=>++checks<3);
  assert.deepEqual(await store.entries(),[first]);
  const file=path.join(storeRoot,'cursor-session-boundaries-v1','0.json');
  await fs.writeFile(file,'corrupt');
  await assert.rejects(store.append(second,async()=>true));
  assert.equal(await fs.readFile(file,'utf8'),'corrupt');
 });
});
