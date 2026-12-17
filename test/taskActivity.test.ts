import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { MAX_TASK_ACTIVITY_TIMELINE_RUNS, normalizeTaskCategory, summarizeTaskActivity, TaskActivityCompleted, TaskActivityStarted, TaskActivityStore, TaskActivitySummary, taskActivityForSession, taskOutcomeFromExitCode } from '../src/core/taskActivity';

function started(workspaceId:string,taskCategory:TaskActivityStarted['taskCategory']='process',startedAt=100):TaskActivityStarted{return{schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,taskCategory,startedAt};}
function completed(start:TaskActivityStarted,outcome:TaskActivityCompleted['outcome']='passed',exitCode:number|undefined=outcome==='passed'?0:undefined,endedAt=start.startedAt+10):TaskActivityCompleted{return{schemaVersion:1,kind:'completed',runId:start.runId,workspaceId:start.workspaceId,endedAt,durationMs:endedAt-start.startedAt,outcome,...(exitCode!==undefined?{exitCode}:{})};}

describe('Parallax task activity recorder',()=>{
 it('maps external task types to a coarse allowlist and classifies only process outcomes',()=>{
  assert.strictEqual(normalizeTaskCategory('npm'),'npm');assert.strictEqual(normalizeTaskCategory('PROCESS'),'process');assert.strictEqual(normalizeTaskCategory('extension-secret-value'),'other');assert.strictEqual(normalizeTaskCategory(undefined),'other');
  assert.strictEqual(taskOutcomeFromExitCode(0),'passed');assert.strictEqual(taskOutcomeFromExitCode(2),'failed');assert.strictEqual(taskOutcomeFromExitCode(undefined),'cancelled');
 });

 it('summarizes completed and incomplete task runs without inventing outcomes',()=>{
  const workspaceId=hashContent('task-workspace'),first=started(workspaceId,'npm',100),second=started(workspaceId,'process',200),runs=summarizeTaskActivity([first,completed(first),second]);
  assert.strictEqual(runs.length,2);assert.strictEqual(runs[0]!.runId,second.runId);assert.strictEqual(runs[0]!.outcome,'incomplete');assert.strictEqual(runs[1]!.outcome,'passed');assert.strictEqual(runs[1]!.exitCode,0);
  const noProcess=started(workspaceId,'other',300);assert.strictEqual(summarizeTaskActivity([noProcess,completed(noProcess,'unknown',undefined)])[0]!.outcome,'unknown');
  const cancelled=started(workspaceId,'shell',400);assert.strictEqual(summarizeTaskActivity([cancelled,completed(cancelled,'cancelled',undefined)])[0]!.outcome,'cancelled');
  const outOfOrder=started(workspaceId,'npm',500);assert.throws(()=>summarizeTaskActivity([completed(outOfOrder),outOfOrder]),/precedes/);
 });

 it('bounds timeline task rows to the selected session and sorts them deterministically',()=>{
  const workspaceId=hashContent('task-workspace'),rows:TaskActivitySummary[]=Array.from({length:MAX_TASK_ACTIVITY_TIMELINE_RUNS+3},(_,index)=>({runId:randomUUID(),workspaceId,sessionId:index===0?'other-session':'selected-session',taskCategory:'npm',startedAt:index,outcome:'incomplete'})),page=taskActivityForSession(rows,'selected-session');
  assert.strictEqual(page.runs.length,MAX_TASK_ACTIVITY_TIMELINE_RUNS);assert.strictEqual(page.truncated,true);assert.ok(page.runs.every(run=>run.sessionId==='selected-session'));assert.strictEqual(page.runs[0]!.startedAt,MAX_TASK_ACTIVITY_TIMELINE_RUNS+2);assert.deepStrictEqual(taskActivityForSession(rows,'missing-session'),{runs:[],truncated:false});
 });

 it('persists only bounded allowlisted metadata and rejects malformed records',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-activity-')),workspaceId=hashContent('workspace');
  try{
   const store=new TaskActivityStore(root,workspaceId),start:TaskActivityStarted={...started(workspaceId,'process'),sessionId:randomUUID()};await store.append(start);await store.append(completed(start));
   const file=await fs.readFile(path.join(root,'task-events-v1.jsonl'),'utf8');assert.strictEqual(file.endsWith('\n'),true);assert.strictEqual(file.includes('secret-command-marker'),false);assert.deepStrictEqual(Object.keys(JSON.parse(file.split('\n')[0]!)).sort(),['kind','runId','schemaVersion','sessionId','startedAt','taskCategory','workspaceId'].sort());
   assert.strictEqual((await new TaskActivityStore(root,workspaceId).runs())[0]!.outcome,'passed','a fresh store instance can read the persisted run after restart');
   await assert.rejects(()=>store.append({...start,runId:randomUUID(),taskCategory:'other',unexpected:'command'} as unknown as TaskActivityStarted),/Unknown task activity start field/);
   await assert.rejects(()=>store.append({...start,runId:randomUUID(),startedAt:8_640_000_000_000_001}),/Invalid task activity start record/);
   await assert.rejects(()=>store.append({...completed(start),endedAt:8_640_000_000_000_001,durationMs:8_640_000_000_000_001-start.startedAt}),/Invalid task activity completion record/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('serializes concurrent window appends and retains whole runs within limits',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-activity-lock-')),workspaceId=hashContent('workspace');
  try{
   const stores=[new TaskActivityStore(root,workspaceId),new TaskActivityStore(root,workspaceId)];
   await Promise.all(Array.from({length:8},async(_unused,index)=>{const start=started(workspaceId,index%2?'npm':'process',100+index);const store=stores[index%2]!;await store.append(start);await store.append(completed(start));}));
   const runs=await stores[0]!.runs();assert.strictEqual(runs.length,8);assert.ok(runs.every(run=>run.outcome==='passed'));
   const limitedRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-retention-')),limited=new TaskActivityStore(limitedRoot,workspaceId,{maxEntries:4,maxBytes:4096});
   for(let index=0;index<3;index++){const start=started(workspaceId,'other',500+index*10);await limited.append(start);await limited.append(completed(start));}
   const retained=await limited.runs();assert.strictEqual(retained.length,2);assert.deepStrictEqual(retained.map(run=>run.startedAt).sort((a,b)=>a-b),[510,520]);assert.strictEqual((await limited.entries()).length,4);
   await fs.rm(limitedRoot,{recursive:true,force:true});
   const byteRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-byte-limit-')),byteLimited=new TaskActivityStore(byteRoot,workspaceId,{maxEntries:1000,maxBytes:1024});
   for(let index=0;index<8;index++){const start=started(workspaceId,'other',800+index*10);await byteLimited.append(start);await byteLimited.append(completed(start));}
   const byteEntries=await byteLimited.entries(),byteRuns=await byteLimited.runs();assert.ok(Buffer.byteLength(await fs.readFile(path.join(byteRoot,'task-events-v1.jsonl'),'utf8'),'utf8')<=1024);assert.ok(byteEntries.length<16);assert.ok(byteRuns.every(run=>run.outcome==='passed'));
   await fs.rm(byteRoot,{recursive:true,force:true});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('fails closed for corrupt or cross-workspace history',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-activity-corrupt-')),workspaceId=hashContent('workspace');
  try{
   const store=new TaskActivityStore(root,workspaceId);await fs.writeFile(path.join(root,'task-events-v1.jsonl'),'not-json\n');await assert.rejects(()=>store.runs(),SyntaxError);
   const other=new TaskActivityStore(root,hashContent('other'));await assert.rejects(()=>other.append(started(workspaceId)),/another workspace/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('reclaims an abandoned same-host lock without dropping the new start record',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-activity-stale-lock-')),workspaceId=hashContent('workspace'),lock=path.join(root,'task-events-v1.jsonl.lock');
  try{
   await fs.writeFile(lock,JSON.stringify({token:'stale',pid:2147483647,host:os.hostname()}));const stale=new Date(Date.now()-60000);await fs.utimes(lock,stale,stale);
   const store=new TaskActivityStore(root,workspaceId),start=started(workspaceId);await store.append(start);assert.strictEqual((await store.runs())[0]!.runId,start.runId);assert.strictEqual((await fs.readdir(root)).includes('task-events-v1.jsonl.lock'),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('leaves old ownerless task locks and recovery claims intact',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-ownerless-')),lock=path.join(root,'task-events-v1.jsonl.lock'),claim=`${lock}.reclaim`;
  try{
   const old=new Date(Date.now()-60000);await fs.writeFile(lock,'{');await fs.utimes(lock,old,old);
   const store=new TaskActivityStore(root,hashContent('workspace')) as unknown as {reclaimStaleLock:()=>Promise<void>};
   await store.reclaimStaleLock();assert.strictEqual(await fs.readFile(lock,'utf8'),'{');
   await fs.mkdir(claim);await fs.utimes(claim,old,old);await store.reclaimStaleLock();
   assert.strictEqual(await fs.readFile(lock,'utf8'),'{');assert.ok((await fs.stat(claim)).isDirectory());
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
