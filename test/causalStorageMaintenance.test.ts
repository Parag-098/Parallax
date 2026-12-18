import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { HistoryStore } from '../src/core/store';
import { VerificationStore, createVerificationState } from '../src/core/verification';
import { CausalResultStore } from '../src/core/causalResults';
import { compareRegressionReferences, regressionReferenceFingerprint } from '../src/core/regressionInvestigation';
import { compactStorage } from '../src/core/storageCompaction';
import { manageStorageGarbageCollection } from '../src/core/storageGarbageCollection';
import { hashContent } from '../src/core/content';
import { deriveCausalHunks } from '../src/core/causalChangePlan';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { createMemoryCausalResolver } from '../src/core/developmentMemoryEvidence';

describe('causal result storage maintenance',function(){
 this.timeout(120000);
 const workspaceId='a'.repeat(64),profileFingerprint='b'.repeat(64);
 let root:string,source:string,output:string,quarantine:string,reportFile:string,orphan:string;
 let config:{directory:string;workspaceId:string;patterns:string[];rootPrefixes:string[]};
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-causal-storage-')));
  source=path.join(root,'store');output=path.join(root,'copy');quarantine=path.join(root,'quarantine');await createMaintenanceFixtureDirectory(source);
  config={directory:source,workspaceId,patterns:[],rootPrefixes:[]};
  const history=new HistoryStore(source,workspaceId);await history.acquireWriterLease();
  let sessionId:string,before:string,after:string;
  try{
   const session=await history.startSession();sessionId=session.id;
   before=await history.storeContent('before');after=await history.storeContent('after');orphan=await history.storeContent('orphan');
   for(const [sequence,kind] of [[1,'session-start'],[2,'workspace-baseline'],[3,'modify'],[4,'session-end']] as const){
    await history.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId,sequence,timestamp:Date.now(),kind,
     ...(kind==='modify'?{path:'src/a.ts',previousHash:before,contentHash:after}:{})},100);
    if(sequence===2)await history.snapshot(sessionId,2,{'src/a.ts':before},true);
   }
   await history.endSession(session);
  }finally{await history.releaseWriterLease();}
  const verification=new VerificationStore(path.join(source,'verification'),workspaceId);
  const passingRunId=randomUUID(),failingRunId=randomUUID();
  const beforeState=createVerificationState({'src/a.ts':before!},true,0),afterState=createVerificationState({'src/a.ts':after!},true,0);
  for(const [runId,state,startedAt,result] of [[passingRunId,beforeState,10,'passed'],[failingRunId,afterState,30,'failed']] as const){
   await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:sessionId!,profileId:'unit',profileFingerprint,startedAt,before:state});
   await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'unit',endedAt:startedAt+10,durationMs:10,result,
    exitCode:result==='passed'?0:1,after:state,stateRelation:'exact'});
   for(const phase of ['before','after'] as const)await verification.appendHistoryLink({schemaVersion:1,kind:'endpoint-link',runId,workspaceId,
    sessionId:sessionId!,phase,sequence:runId===passingRunId?2:3,rootCount:1,fingerprint:state.fingerprint,linkedAt:startedAt+10});
  }
  const {changes,excludedChanges}=compareRegressionReferences(workspaceId,sessionId!,2,3,new Map([['src/a.ts',before!]]),new Map([['src/a.ts',after!]]),[]);
  const fingerprint=regressionReferenceFingerprint(passingRunId,failingRunId,beforeState.fingerprint,afterState.fingerprint,changes,excludedChanges);
  const store=new CausalResultStore(source,workspaceId);
  await store.add({schemaVersion:1,fingerprint,sessionId:sessionId!,profileId:'unit',passingRunId,failingRunId,passingSequence:2,
   failingSequence:3,profileMatch:'same',changes,excludedChanges},{status:'inconclusive',units:[changes[0]!.id],observations:[],cleanup:'complete',reason:'budget'});
  const report=(await store.list()).reports[0]!;reportFile=path.join(source,'causal-results-v1',report.id+'.json');
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('copies validated reports and preserves them through quarantine and purge',async()=>{
  const bytes=await fs.readFile(reportFile),preview=await compactStorage(config,output);
  await compactStorage(config,output,preview.confirmation);
  assert.deepEqual(await fs.readFile(path.join(output,'causal-results-v1',path.basename(reportFile))),bytes);
  const q=await manageStorageGarbageCollection(config,quarantine,'quarantine');
  if(process.platform==='linux'||process.platform==='win32'){
   await manageStorageGarbageCollection(config,quarantine,'quarantine',q.confirmation);
   const p=await manageStorageGarbageCollection(config,quarantine,'purge');
   await manageStorageGarbageCollection(config,quarantine,'purge',p.confirmation);
  }else{
   await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine',q.confirmation),/require Linux directory handles/);
   assert.ok(await fs.stat(path.join(source,'content',orphan)));
  }
  assert.deepEqual(await fs.readFile(reportFile),bytes);
  if(process.platform==='linux'||process.platform==='win32')await assert.rejects(fs.stat(path.join(source,'content',orphan)),{code:'ENOENT'});
 });
 it('refuses an active causal writer or malformed report without changing the store',async()=>{
  const lock=path.join(source,'causal-results-v1','.write-lock'),bytes=await fs.readFile(reportFile);
  await fs.mkdir(lock);
  await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine'),/writer is active/);
  await assert.rejects(compactStorage(config,output),/Unsupported causal result/);
  await fs.rmdir(lock);await fs.writeFile(reportFile,'{}');
  await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine'));
  await assert.rejects(fs.stat(quarantine),{code:'ENOENT'});
  assert.equal(await fs.readFile(reportFile,'utf8'),'{}');await fs.writeFile(reportFile,bytes);
 });
 it('rejects a changed investigation fingerprint',async()=>{
  const row=JSON.parse(await fs.readFile(reportFile,'utf8')) as {fingerprint:string};row.fingerprint='c'.repeat(64);
  await fs.writeFile(reportFile,JSON.stringify(row));
  await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine'),/investigation does not match/);
  await assert.rejects(fs.stat(quarantine),{code:'ENOENT'});
 });
 it('rejects a self-consistent plan with a forged hunk identity',async()=>{
  const row=JSON.parse(await fs.readFile(reportFile,'utf8')) as {
   schemaVersion:number;fingerprint:string;unitPlan?:unknown;result:{units:string[]}};
  const unit={id:'c'.repeat(64),changeId:row.result.units[0]!,path:'src/a.ts',kind:'hunk',hunkIndex:0,label:'src/a.ts lines 1–1'};
  const units=[unit],fingerprint=hashContent(JSON.stringify([1,'hunk',row.fingerprint,units]));
  row.schemaVersion=2;row.unitPlan={schemaVersion:1,mode:'hunk',investigationFingerprint:row.fingerprint,fingerprint,units};row.result.units=[unit.id];
  await fs.writeFile(reportFile,JSON.stringify(row));
  await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine'),/plan cannot be verified/);
  await assert.rejects(fs.stat(quarantine),{code:'ENOENT'});
 });
 it('preserves a verified text-hunk plan through copy and collection',async()=>{
  const row=JSON.parse(await fs.readFile(reportFile,'utf8')) as {
   id:string;schemaVersion:number;fingerprint:string;unitPlan?:unknown;result:{units:string[]}};
  const change={id:row.result.units[0]!,path:'src/a.ts',kind:'modified' as const,
   beforeHash:hashContent('before'),afterHash:hashContent('after')};
  const units=await deriveCausalHunks(change,'before','after');
  assert.equal(units[0]?.kind,'hunk');
  row.schemaVersion=2;row.unitPlan={schemaVersion:1,mode:'hunk',investigationFingerprint:row.fingerprint,
   fingerprint:hashContent(JSON.stringify([1,'hunk',row.fingerprint,units])),units};row.result.units=units.map(unit=>unit.id);
  const bytes=Buffer.from(JSON.stringify(row));await fs.writeFile(reportFile,bytes);
  await new DevelopmentMemoryStore(source,workspaceId).add('Causal evidence',{kind:'causal',reportId:row.id},async()=>true,'experiment');
  const preview=await compactStorage(config,output);await compactStorage(config,output,preview.confirmation);
  assert.deepEqual(await fs.readFile(path.join(output,'causal-results-v1',path.basename(reportFile))),bytes);
  assert.equal((await new DevelopmentMemoryStore(output,workspaceId).list()).notes[0]?.text,'Causal evidence');
  assert.equal(await createMemoryCausalResolver(new HistoryStore(output,workspaceId,true),[],[])({kind:'causal',reportId:row.id}),true);
  const q=await manageStorageGarbageCollection(config,quarantine,'quarantine');
  if(process.platform==='linux'||process.platform==='win32')await manageStorageGarbageCollection(config,quarantine,'quarantine',q.confirmation);
  else await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine',q.confirmation),/require Linux directory handles/);
  assert.deepEqual(await fs.readFile(reportFile),bytes);
 });
});
