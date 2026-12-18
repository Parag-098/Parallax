import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { loadInspectionConfig, LocalInspection } from '../src/core/localInspection';
import { inspectBundle, prepareBundle, readBundleFile, writeNewBundle } from '../src/core/reproductionBundle';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { randomUUID } from 'crypto';
import { renderReproductionReport } from '../src/core/reproductionReport';
import { TaskActivityStore } from '../src/core/taskActivity';

const exec=promisify(execFile);
describe('portable reproduction bundles',()=>{
 async function fixture(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-bundle-')),directory=path.join(root,'history'),policy=path.join(root,'policy.json'),workspaceId=hashContent('bundle workspace');
  await fs.mkdir(directory);await fs.writeFile(policy,JSON.stringify({excludePatterns:['private/**'],rootPrefixes:[]}));
  const store=new HistoryStore(directory,workspaceId),session=await store.startSession(),text='\uFEFFexport const value = 1;\r\n',hash=await store.storeContent(text);
  await store.append({schemaVersion:1,id:'event-1',workspaceId,sessionId:session.id,sequence:1,timestamp:1,kind:'create',path:'src/a.ts',contentHash:hash},1000);
  const config=await loadInspectionConfig(directory,workspaceId,policy),inspection=new LocalInspection(config);
  const selection=[{sessionId:session.id,sequence:1,path:'src/a.ts'}];
  return{root,directory,policy,workspaceId,config,inspection,selection,text,hash,close:async()=>{inspection.dispose();await fs.rm(root,{recursive:true,force:true});}};
 }
 it('preserves exact bytes and provenance, and requires the reviewed digest to create a new file',async()=>{
  const f=await fixture();
  try{
   const {bytes,summary}=await prepareBundle(f.inspection,f.config,f.selection);
   assert.strictEqual(summary.entries[0]!.contentHash,f.hash);assert.strictEqual(summary.totalBytes,Buffer.byteLength(f.text));
   assert.deepStrictEqual(inspectBundle(bytes,f.config),summary);
   const output=path.join(f.root,'bundle.json');
   await assert.rejects(writeNewBundle(output,bytes,'0'.repeat(64),f.directory),/confirmation/);
   await assert.rejects(writeNewBundle(path.join(f.directory,'schema.json'),bytes,summary.digest,f.directory),/inside history/);
   await writeNewBundle(output,bytes,summary.digest,f.directory);
   assert.deepStrictEqual(await readBundleFile(output),bytes);
   if(process.platform!=='win32')assert.strictEqual((await fs.stat(output)).mode&0o777,0o600);
   await assert.rejects(writeNewBundle(output,bytes,summary.digest,f.directory));
   assert.deepStrictEqual(await fs.readFile(output),bytes);
  }finally{await f.close();}
 });
 it('exports explicitly selected verification and reviewed instructions in v2 while preserving v1',async()=>{
  const f=await fixture();
  try{
   const store=new VerificationStore(path.join(f.directory,'verification'),f.workspaceId),runId=randomUUID();
   const state=createVerificationState({'src/a.ts':f.hash},true,0);
   await store.append({schemaVersion:1,kind:'started',runId,workspaceId:f.workspaceId,profileId:'unit',startedAt:100,before:state});
   await store.append({schemaVersion:1,kind:'completed',runId,workspaceId:f.workspaceId,profileId:'unit',endedAt:110,durationMs:10,
    result:'passed',exitCode:0,after:state,stateRelation:'exact'});
   assert.equal((await prepareBundle(f.inspection,f.config,f.selection)).summary.schemaVersion,1);
   const evidence={verificationRunIds:[runId],instructions:['Open the selected workspace','Run the unit test profile']};
   const {bytes,summary}=await prepareBundle(f.inspection,f.config,f.selection,evidence);
   assert.equal(summary.schemaVersion,2);assert.deepEqual(summary.verification,[{runId,profileId:'unit',startedAt:100,
    result:'passed',status:'passed-same-endpoints',endedAt:110}]);
   assert.deepEqual(inspectBundle(bytes,f.config),summary);assert.deepEqual(summary.instructions,evidence.instructions);
   const report=renderReproductionReport(summary);assert.ok(report.includes('unit'));assert.ok(report.includes('Open the selected workspace'));
   assert.ok(!bytes.toString().includes('profileFingerprint'));assert.ok(!bytes.toString().includes('exitCode'));
   const selectionFile=path.join(f.root,'selection-v2.json');await fs.writeFile(selectionFile,JSON.stringify({versions:f.selection,evidence}));
   const cli=path.join(__dirname,'../src/bundle.js'),flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policy,'--selection',selectionFile];
   const preview=JSON.parse((await exec(process.execPath,[cli,'preview',...flags])).stdout) as {digest:string;verification:unknown[]};
   assert.equal(preview.digest,summary.digest);assert.deepEqual(preview.verification,summary.verification);
   const output=path.join(f.root,'v2.json');await exec(process.execPath,[cli,'export',...flags,'--output',output,'--confirm',preview.digest]);
   const inspected=JSON.parse((await exec(process.execPath,[cli,'inspect','--bundle',output,'--policy',f.policy])).stdout);
   assert.deepEqual(inspected,summary);
   await assert.rejects(prepareBundle(f.inspection,f.config,f.selection,{verificationRunIds:[randomUUID()]}),/unavailable/);
   await assert.rejects(prepareBundle(f.inspection,f.config,f.selection,{verificationRunIds:[runId,runId]}),/selection/);
   for(const instruction of [`ghp_${'A'.repeat(36)}`,'Read /home/user/private','Run `command`','TOKEN=value; run',
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789','Cookie: session=opaque',
    'Bearer abcdefghijklmnopqrstuvwxyz0123456789','Review\u202eunsafe','Review\u2028unsafe'])
    await assert.rejects(prepareBundle(f.inspection,f.config,f.selection,{instructions:[instruction]}),/Unsafe/);
   const tampered=JSON.parse(bytes.toString()) as {verification:{status:string;result:string}[]};
   tampered.verification[0]!.result='failed';assert.throws(()=>inspectBundle(Buffer.from(JSON.stringify(tampered)),f.config));
  }finally{await f.close();}
 });
 it('exports only explicitly linked completed task metadata in v3',async()=>{
  const f=await fixture();
  try{
   const sessionId=f.selection[0]!.sessionId,runId=randomUUID(),other=randomUUID(),unlinked=randomUUID();
   const tasks=new TaskActivityStore(path.join(f.directory,'black-box'),f.workspaceId);
   for(const [id,linked] of [[runId,sessionId],[other,randomUUID()],[unlinked,undefined]] as const){
    await tasks.append({schemaVersion:1,kind:'started',runId:id,workspaceId:f.workspaceId,
     ...(linked?{sessionId:linked}:{}),taskCategory:'npm',startedAt:100});
    await tasks.append({schemaVersion:1,kind:'completed',runId:id,workspaceId:f.workspaceId,endedAt:110,durationMs:10,outcome:'passed',exitCode:0});
   }
   const {bytes,summary}=await prepareBundle(f.inspection,f.config,f.selection,{taskRunIds:[runId]});
   assert.equal(summary.schemaVersion,3);
   assert.deepEqual(summary.tasks,[{runId,sessionId,category:'npm',startedAt:100,endedAt:110,outcome:'passed'}]);
   assert.deepEqual(inspectBundle(bytes,f.config),summary);
   assert.ok(!bytes.toString().includes('exitCode'));
   assert.ok(renderReproductionReport(summary).includes('Linked task observations'));
   await assert.rejects(prepareBundle(f.inspection,f.config,f.selection,{taskRunIds:[other]}),/task evidence/);
   await assert.rejects(prepareBundle(f.inspection,f.config,f.selection,{taskRunIds:[unlinked]}),/unavailable/);
   await assert.rejects(prepareBundle(f.inspection,f.config,f.selection,{taskRunIds:[runId,runId]}),/selection/);
   const tampered=JSON.parse(bytes.toString()) as {tasks:Record<string,unknown>[]};
   tampered.tasks[0]!.command='sensitive';
   assert.throws(()=>inspectBundle(Buffer.from(JSON.stringify(tampered)),f.config),/fields/);
  }finally{await f.close();}
 });
 it('refuses content carried across an excluded rename even when a later snapshot contains it',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),sessionId=f.selection[0]!.sessionId;
   await store.append({schemaVersion:1,id:'event-2',workspaceId:f.workspaceId,sessionId,sequence:2,timestamp:2,kind:'create',path:'private/a.ts',contentHash:f.hash},1000);
   await store.append({schemaVersion:1,id:'event-3',workspaceId:f.workspaceId,sessionId,sequence:3,timestamp:3,kind:'rename',oldPath:'private/a.ts',path:'src/copied.ts'},1000);
   await store.snapshot(sessionId,3,{'src/copied.ts':f.hash});
   await assert.rejects(prepareBundle(f.inspection,f.config,[{sessionId,sequence:3,path:'src/copied.ts'}]),/unavailable/);
  }finally{await f.close();}
 });
 it('uses only the initial baseline for provenance and refuses a missing event prefix',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),sessionId=(await store.startSession()).id;
   const common={schemaVersion:1 as const,workspaceId:f.workspaceId,sessionId,timestamp:1};
   await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await store.snapshot(sessionId,2,{'src/a.ts':f.hash,'private/a.ts':f.hash},true);
   await store.append({...common,id:'safe-rename',sequence:3,kind:'rename',oldPath:'src/a.ts',path:'src/b.ts'},1000);
   await store.append({...common,id:'hidden-rename',sequence:4,kind:'rename',oldPath:'private/a.ts',path:'src/c.ts'},1000);
   await store.snapshot(sessionId,4,{'src/b.ts':f.hash,'src/c.ts':f.hash},true);
   const safe=await prepareBundle(f.inspection,f.config,[{sessionId,sequence:4,path:'src/b.ts'}]);
   assert.strictEqual(safe.summary.entries[0]!.contentHash,f.hash);
   await assert.rejects(prepareBundle(f.inspection,f.config,[{sessionId,sequence:4,path:'src/c.ts'}]),/unavailable/);
   const missing=(await store.startSession()).id;
   await store.append({...common,sessionId:missing,id:'late',sequence:3,kind:'create',path:'src/a.ts',contentHash:f.hash},1000);
   await store.snapshot(missing,3,{'src/a.ts':f.hash},true);
   await assert.rejects(prepareBundle(f.inspection,f.config,[{sessionId:missing,sequence:3,path:'src/a.ts'}]),/incomplete/);
  }finally{await f.close();}
 });
 it('rejects tampering, noncanonical bytes, duplicate paths, traversal and excluded content',async()=>{
  const f=await fixture();
  try{
   const {bytes}=await prepareBundle(f.inspection,f.config,f.selection);
   const mutate=(change:(v:{entries:{path:string;contentHash:string;base64:string}[]})=>void):Buffer=>{
    const value=JSON.parse(bytes.toString()) as {entries:{path:string;contentHash:string;base64:string}[]};change(value);return Buffer.from(JSON.stringify(value));
   };
   assert.throws(()=>inspectBundle(Buffer.concat([bytes,Buffer.from('\n')]),f.config),/canonical/);
   for(const bad of [
    mutate(v=>{v.entries[0]!.contentHash='0'.repeat(64);}),
    mutate(v=>{v.entries[0]!.path='../escape';}),
    mutate(v=>{v.entries[0]!.path='private/a.ts';}),
    mutate(v=>{v.entries[0]!.path='@0123456789ab/private/a.ts';}),
    mutate(v=>{v.entries.push({...v.entries[0]!});}),
    mutate(v=>{const text=`ghp_${'A'.repeat(36)}`;v.entries[0]!.base64=Buffer.from(text).toString('base64');v.entries[0]!.contentHash=hashContent(text);}),
   ])assert.throws(()=>inspectBundle(bad,f.config));
   await assert.rejects(prepareBundle(f.inspection,f.config,[...f.selection,...f.selection]),/Duplicate/);
   await assert.rejects(prepareBundle(f.inspection,f.config,[{...f.selection[0],path:'private/a.ts'}]),/excluded/);
  }finally{await f.close();}
 });
 it('runs preview, export, inspect and staged import through the compiled CLI',async()=>{
  const f=await fixture();
  try{
   const selectionFile=path.join(f.root,'selection.json'),output=path.join(f.root,'export.json'),copy=path.join(f.root,'import.json');
   await fs.writeFile(selectionFile,JSON.stringify(f.selection));
   const cli=path.join(__dirname,'../src/bundle.js'),flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policy,'--selection',selectionFile];
   const preview=JSON.parse((await exec(process.execPath,[cli,'preview',...flags])).stdout) as {digest:string};
   const exported=JSON.parse((await exec(process.execPath,[cli,'export',...flags,'--output',output,'--confirm',preview.digest])).stdout) as {digest:string};
   assert.strictEqual(exported.digest,preview.digest);
   const inspected=JSON.parse((await exec(process.execPath,[cli,'inspect','--bundle',output,'--policy',f.policy])).stdout) as {digest:string};
   assert.strictEqual(inspected.digest,preview.digest);
   await exec(process.execPath,[cli,'import','--bundle',output,'--policy',f.policy,'--store',f.directory,'--output',copy,'--confirm',preview.digest]);
   assert.deepStrictEqual(await fs.readFile(copy),await fs.readFile(output));
  }finally{await f.close();}
 });
});
