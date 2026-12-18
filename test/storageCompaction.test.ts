import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore } from '../src/core/store';
import { compactStorage } from '../src/core/storageCompaction';
import { hashContent } from '../src/core/content';
import { VerificationStore, createVerificationState } from '../src/core/verification';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { TaskActivityStore } from '../src/core/taskActivity';
import { DebugActivityStore } from '../src/core/debugActivity';
import { CodexToolActivityStore, parseCodexToolObservation } from '../src/core/codexToolActivity';
import { createMemoryTaskResolver } from '../src/core/developmentMemoryEvidence';

describe('copy-only storage compaction', () => {
 const workspaceId = 'a'.repeat(64);
 let root: string, source: string, output: string, sessionId: string, used: string, orphan: string;
 let config: {directory:string; workspaceId:string; patterns:string[]; rootPrefixes:string[]};
 beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-compact-')));
  source = path.join(root, 'source'); output = path.join(root, 'copy'); await fs.mkdir(source);
  config = {directory:source, workspaceId, patterns:[], rootPrefixes:[]};
  const store = new HistoryStore(source, workspaceId);
  await store.acquireWriterLease();
  try {
   const session = await store.startSession(); sessionId = session.id;
   used = await store.storeContent('original\n'); orphan = await store.storeContent('unreferenced\n');
   const append = async (sequence:number, kind:'session-start'|'workspace-baseline'|'session-end') =>
    store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId,sequence,timestamp:Date.now(),kind},100);
   await append(1,'session-start'); await append(2,'workspace-baseline');
   await store.snapshot(sessionId,2,{'src/a.ts':used},true);
   await store.checkpoint(sessionId,'baseline',2);
   await append(3,'session-end'); await store.endSession(session);
  } finally { await store.releaseWriterLease(); }
 });
 afterEach(async () => { await fs.rm(root,{recursive:true,force:true}); });
 it('copies validated verification and memory sidecars without changing their bytes',async()=>{
  const verification=new VerificationStore(path.join(source,'verification'),workspaceId),runId=randomUUID();
  const state=createVerificationState({},true,0);
  await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId,profileId:'unit',startedAt:10,before:state});
  await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'unit',endedAt:20,durationMs:10,result:'passed',exitCode:0,after:state,stateRelation:'exact'});
  const memory=new DevelopmentMemoryStore(source,workspaceId);
  await memory.add('A verified decision',{kind:'verification',runId},async()=>true);
  const preview=await compactStorage(config,output);
  await compactStorage(config,output,preview.confirmation);
  assert.equal((await new VerificationStore(path.join(output,'verification'),workspaceId).runs())[0]?.runId,runId);
  assert.equal((await new DevelopmentMemoryStore(output,workspaceId).list()).notes.length,1);
  assert.equal(await fs.readFile(path.join(output,'verification','verification-v1.jsonl'),'utf8'),
   await fs.readFile(path.join(source,'verification','verification-v1.jsonl'),'utf8'));
 });
 it('retains task-linked notes and their original task records during compaction',async()=>{
  const taskId=randomUUID(),directory=path.join(source,'black-box'),tasks=new TaskActivityStore(directory,workspaceId);
  await tasks.append({schemaVersion:1,kind:'started',workspaceId,runId:taskId,sessionId,taskCategory:'npm',startedAt:10});
  await tasks.append({schemaVersion:1,kind:'completed',workspaceId,runId:taskId,endedAt:20,durationMs:10,outcome:'passed',exitCode:0});
  await new DevelopmentMemoryStore(source,workspaceId).add('Task evidence',{kind:'task',sessionId,runId:taskId},async()=>true,'task');
  const preview=await compactStorage(config,output);await compactStorage(config,output,preview.confirmation);
  assert.equal(await fs.readFile(path.join(output,'black-box','task-events-v1.jsonl'),'utf8'),
   await fs.readFile(path.join(directory,'task-events-v1.jsonl'),'utf8'));
  assert.equal((await new DevelopmentMemoryStore(output,workspaceId).list()).notes[0]?.text,'Task evidence');
  assert.equal(await createMemoryTaskResolver(new HistoryStore(output,workspaceId,true))({kind:'task',sessionId,runId:taskId}),true);
 });
 it('copies validated debug boundaries without changing their bytes',async()=>{
  const directory=path.join(source,'black-box'),debug=new DebugActivityStore(directory,workspaceId),runId=randomUUID();
  const boundary={schemaVersion:1 as const,kind:'boundary' as const,workspaceId,sessionId,runId};
  await debug.append({...boundary,observationId:randomUUID(),phase:'started',observedAt:10});
  await debug.append({...boundary,observationId:randomUUID(),phase:'terminated',observedAt:20});
  const preview=await compactStorage(config,output);await compactStorage(config,output,preview.confirmation);
  assert.equal(await fs.readFile(path.join(output,'black-box','debug-observations-v1.jsonl'),'utf8'),
   await fs.readFile(path.join(directory,'debug-observations-v1.jsonl'),'utf8'));
  assert.equal((await new DebugActivityStore(path.join(output,'black-box'),workspaceId).observations()).length,2);
 });
  it('copies tool observations while discarding tool authorization',async()=>{
   const directory=path.join(source,'black-box'),tools=new CodexToolActivityStore(directory,workspaceId);
   await tools.append(parseCodexToolObservation({hook_event_name:'PostToolUse',session_id:'s',turn_id:'t',tool_use_id:'u',tool_name:'Bash'},workspaceId,10));
   await fs.writeFile(path.join(directory,'codex-tool-control-v1.json'),JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:10}));
   const preview=await compactStorage(config,output);await compactStorage(config,output,preview.confirmation);
   assert.equal((await new CodexToolActivityStore(path.join(output,'black-box'),workspaceId).observations()).length,1);
   assert.deepEqual(await fs.readFile(path.join(output,'black-box','codex-tool-observations-v1.jsonl')),
    await fs.readFile(path.join(directory,'codex-tool-observations-v1.jsonl')));
   await assert.rejects(fs.access(path.join(output,'black-box','codex-tool-control-v1.json')),{code:'ENOENT'});
  });
 it('refuses unvalidated sidecar files and concurrent sidecar writers',async()=>{
  const directory=path.join(source,'verification');await fs.mkdir(directory);
  await fs.writeFile(path.join(directory,'verification-v1.jsonl.lock'),'{}');
  await assert.rejects(compactStorage(config,output),/sidecar/);
  await fs.unlink(path.join(directory,'verification-v1.jsonl.lock'));
  await fs.writeFile(path.join(directory,'verification-recovery-links-v1.jsonl'),'{}\n');
  await assert.rejects(compactStorage(config,output),/sidecar/);
 });
 it('copies verified history without modifying the source or retaining an orphan',async () => {
  const preview=await compactStorage(config,output);
  assert.equal(preview.reclaimableFiles,1);
  await assert.rejects(compactStorage(config,output,'0'.repeat(64)),/preview changed/);
  await assert.rejects(fs.stat(output),{code:'ENOENT'});
  await compactStorage(config,output,preview.confirmation);
  const copied=new HistoryStore(output,workspaceId,true);
  assert.equal(await copied.getContent(used),'original\n');
  assert.equal((await copied.getSnapshotAt(sessionId,2,1024*1024,100))?.snapshot.files['src/a.ts'],used);
  assert.equal((await copied.events(sessionId)).length,3);
  await assert.rejects(fs.stat(path.join(output,'content',orphan)),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(source,'content',orphan),'utf8'),'unreferenced\n');
  await assert.rejects(compactStorage(config,output,preview.confirmation),/already exists/);
 });
 it('refuses to write through a destination directory replaced during open',async()=>{
  const preview=await compactStorage(config,output);
  const nativeFs=require('fs/promises') as typeof fs;
  const originalOpen=nativeFs.open;
  let swapped=false;
  nativeFs.open=async (...args:Parameters<typeof fs.open>)=>{
   if(!swapped&&path.basename(String(args[0]))==='.parallax-history-import-incomplete'){
    swapped=true;await fs.rename(output,path.join(root,'original-destination'));await fs.mkdir(output);
   }
   return originalOpen(...args);
  };
  try {
   await assert.rejects(compactStorage(config,output,preview.confirmation));
   assert.equal(swapped,true);
   if(process.platform==='linux'){
    await assert.rejects(fs.stat(path.join(output,'.parallax-history-import-incomplete')),{code:'ENOENT'});
    assert.equal((await fs.stat(path.join(root,'original-destination','.parallax-history-import-incomplete'))).size,0);
   }else assert.equal((await fs.stat(path.join(output,'.parallax-history-import-incomplete'))).size,0);
  }finally{nativeFs.open=originalOpen;}
 });
 it('detects replacement of the destination parent during directory creation',async()=>{
  const parent=path.join(root,'destination-parent'),moved=path.join(root,'moved-parent');
  await fs.mkdir(parent);output=path.join(parent,'copy');
  const preview=await compactStorage(config,output);
  const nativeFs=require('fs/promises') as typeof fs,originalMkdir=nativeFs.mkdir;
  let swapped=false;
  nativeFs.mkdir=(async (...args:Parameters<typeof fs.mkdir>)=>{
   if(!swapped&&path.basename(String(args[0]))==='copy'){
    swapped=true;await fs.rename(parent,moved);await originalMkdir(parent);
   }
   return originalMkdir(...args);
  }) as typeof nativeFs.mkdir;
  try{
   await assert.rejects(compactStorage(config,output,preview.confirmation));assert.equal(swapped,true);
   if(process.platform==='linux')await assert.rejects(fs.stat(output),{code:'ENOENT'});
  }finally{nativeFs.mkdir=originalMkdir;}
 });
 it('rejects oversized schemas before sidecar archive preparation',async()=>{
  await fs.writeFile(path.join(source,'schema.json'),' '.repeat(4097));
  await fs.mkdir(path.join(source,'verification'));
  await assert.rejects(compactStorage(config,output),/oversized storage entry/);
 });
 it('rejects symlinked schema before sidecar archive preparation',async function(){
  const schema=path.join(source,'schema.json'),target=path.join(root,'external-schema.json');
  await fs.writeFile(target,'{"version":1}');
  await fs.unlink(schema).catch(error=>{if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;});
  try{await fs.symlink(target,schema,'file');}catch(error){
   if(process.platform==='win32'&&(error as NodeJS.ErrnoException).code==='EPERM'){this.skip();return;}throw error;
  }
  await fs.mkdir(path.join(source,'verification'));
  await assert.rejects(compactStorage(config,output),/Unsafe or oversized storage entry/);
 });
 it('accepts current catalog stamps generated by the history store',async () => {
  const store=new HistoryStore(source,workspaceId);
  await store.sessionsPage();await store.checkpointsPage();
  const catalog=JSON.parse(await fs.readFile(path.join(source,'catalog-v1','state.json'),'utf8')) as {
   sessions:{sourceStamp:string};checkpoints:{sourceStamp:string}};
  assert.match(catalog.sessions.sourceStamp,/^names-v1:\d+:[a-f0-9]{64}$/);
  assert.match(catalog.checkpoints.sourceStamp,/^names-v1:\d+:[a-f0-9]{64}$/);
  const preview=await compactStorage(config,output);
  await compactStorage(config,output,preview.confirmation);
  assert.equal(await new HistoryStore(output,workspaceId,true).getContent(used),'original\n');
 });
 it('refuses unknown sidecars, active writers, corrupt blobs and unsafe destinations',async () => {
  await assert.rejects(compactStorage(config,path.join(source,'nested')),/outside/);
  await fs.writeFile(path.join(source,'unknown.json'),'{}');
  await assert.rejects(compactStorage(config,output),/Unsupported/);
  await fs.unlink(path.join(source,'unknown.json'));
  const writer=new HistoryStore(source,workspaceId); await writer.acquireWriterLease();
  try { await assert.rejects(compactStorage(config,output),/active writer/); }
  finally { await writer.releaseWriterLease(); }
  await fs.writeFile(path.join(source,'content',orphan),'corrupt');
  await assert.rejects(compactStorage(config,output),/integrity/);
 });
 it('rejects stale previews, missing references and cancellation',async () => {
  const preview=await compactStorage(config,output);
  await fs.unlink(path.join(source,'content',orphan));
  await assert.rejects(compactStorage(config,output,preview.confirmation),/preview changed/);
  await fs.unlink(path.join(source,'content',used));
  await assert.rejects(compactStorage(config,output),/Referenced content/);
  await assert.rejects(compactStorage(config,output,undefined,()=>true),/cancelled/);
 });
 it('requires contiguous closed history or an exact retained boundary snapshot',async () => {
  const file=path.join(source,`events-${sessionId}.jsonl`),original=await fs.readFile(file,'utf8');
  const lines=original.trimEnd().split('\n');
  await fs.writeFile(file,[lines[0],lines[2]].join('\n')+'\n');
  await assert.rejects(compactStorage(config,output),/Invalid event history/);
  await fs.writeFile(file,lines[0]+'\n');
  await assert.rejects(compactStorage(config,output),/Incomplete closed session/);
  await fs.writeFile(file,lines[2]+'\n');
  assert.equal((await compactStorage(config,output)).reclaimableFiles,1);
  await fs.unlink(path.join(source,`snapshot-${sessionId}-2.json`));
  await assert.rejects(compactStorage(config,output),/no retained boundary/);
 });
 it('rejects checkpoints outside available history',async () => {
  const file=(await fs.readdir(source)).find(name=>name.startsWith('checkpoint-'))!;
  const full=path.join(source,file),checkpoint=JSON.parse(await fs.readFile(full,'utf8')) as {sequence:number};
  checkpoint.sequence=100;
  await fs.writeFile(full,JSON.stringify(checkpoint));
  await assert.rejects(compactStorage(config,output),/Checkpoint is outside retained history/);
 });
 it('refuses currently excluded history and unsupported schemas',async () => {
  await assert.rejects(compactStorage({...config,patterns:['**/a.ts']},output),/excluded/);
  await fs.writeFile(path.join(source,'schema.json'),JSON.stringify({version:99}));
  await assert.rejects(compactStorage(config,output),/schema/);
 });
 it('runs the preview and confirmation through the management CLI',async () => {
  const policy=path.join(root,'policy.json');
  await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const execute=promisify(execFile),cli=path.resolve(__dirname,'../src/manage.js');
  const args=['--store',source,'--workspace',workspaceId,'--policy',policy,'--output',output];
  const preview=JSON.parse((await execute(process.execPath,[cli,'storage-compact-preview',...args])).stdout) as {confirmation:string};
  await execute(process.execPath,[cli,'storage-compact',...args,'--confirm',preview.confirmation]);
  assert.equal(await new HistoryStore(output,workspaceId,true).getContent(used),'original\n');
 });
 it('rejects foreign checkpoints and invalid event schemas',async () => {
  const checkpoint=(await fs.readdir(source)).find(name=>name.startsWith('checkpoint-'))!;
  const file=path.join(source,checkpoint), original=await fs.readFile(file,'utf8');
  const record=JSON.parse(original) as {workspaceId:string;sessionId:string};
  await fs.writeFile(file,JSON.stringify({...record,workspaceId:'b'.repeat(64)}));
  await assert.rejects(compactStorage(config,output),/Invalid checkpoint/);
  await fs.writeFile(file,JSON.stringify({...record,sessionId:'foreign'}));
  await assert.rejects(compactStorage(config,output),/unknown session/);
  await fs.writeFile(file,original);
  const eventFile=path.join(source,'events-'+sessionId+'.jsonl'),events=await fs.readFile(eventFile,'utf8');
  const lines=events.trimEnd().split('\n');
  lines[0]=JSON.stringify({...JSON.parse(lines[0]!) as object,kind:'future-event'});
  await fs.writeFile(eventFile,lines.join('\n')+'\n');
  await assert.rejects(compactStorage(config,output),/Invalid event/);
 });
 it('rejects malformed or foreign catalog rows even with a valid fingerprint',async () => {
  const file=path.join(source,'catalog-v1','state.json'),original=await fs.readFile(file,'utf8');
  await fs.writeFile(file,'{"schemaVersion":1}');
  await assert.rejects(compactStorage(config,output),/Invalid catalog/);
  const catalog=JSON.parse(original) as {schemaVersion:number;fingerprint:string;sessions:{rows:{id:string;timestamp:number}[]};checkpoints:unknown};
  catalog.sessions.rows.push({id:'foreign',timestamp:1});
  catalog.fingerprint=hashContent(JSON.stringify({schemaVersion:catalog.schemaVersion,sessions:catalog.sessions,checkpoints:catalog.checkpoints}));
  await fs.writeFile(file,JSON.stringify(catalog));
  await assert.rejects(compactStorage(config,output),/Foreign or stale catalog/);
 });
});
