import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore, snapshotHash } from '../src/core/store';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { DiagnosticActivityStore, DiagnosticObservation } from '../src/core/diagnosticActivity';
import { TaskActivityStore } from '../src/core/taskActivity';
import { TerminalActivityStore } from '../src/core/terminalActivity';
import { DebugActivityStore } from '../src/core/debugActivity';
import { deleteHistorySessions, initializeDeletionCatalogLock, restoreDeletedHistory } from '../src/core/historySessionDeletion';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';
import { CausalResultStore } from '../src/core/causalResults';
import { buildRegressionInvestigation } from '../src/core/regressionInvestigation';
import { createFileCausalChangePlan } from '../src/core/causalChangePlan';
import { hashContent } from '../src/core/content';
import { GenericAgentReportStore, manageGenericAgentReport } from '../src/core/genericAgentReports';

describe('closed session deletion',function(){
 this.timeout(120000);
 const supported=process.platform==='win32'||process.platform==='linux';
 const test=supported?it:it.skip;
 const workspaceId='a'.repeat(64);
 let temp:string,root:string,backup:string,config:{directory:string;workspaceId:string;patterns:string[];rootPrefixes:string[]};
 let first:string,second:string,firstHash:string,secondHash:string;
 beforeEach(async()=>{
  temp=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-delete-')));
  root=path.join(temp,'store');backup=path.join(temp,'backup');await createMaintenanceFixtureDirectory(root);
  config={directory:root,workspaceId,patterns:[],rootPrefixes:[]};
  const store=new HistoryStore(root,workspaceId);await store.acquireWriterLease();
  try{
   const create=async(text:string)=>{
    const session=await store.startSession(),content=await store.storeContent(text);
    const append=async(sequence:number,kind:'session-start'|'workspace-baseline'|'session-end',metadata?:Record<string,string>)=>
     store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind,metadata},100);
    await append(1,'session-start');await append(2,'workspace-baseline',{files:'1',complete:'true'});
    await store.snapshot(session.id,2,{'src/a.ts':content},true);
    await store.checkpoint(session.id,'baseline',2);await append(3,'session-end');await store.endSession(session);
    return {id:session.id,content};
   };
   const a=await create('first'),b=await create('second');first=a.id;firstHash=a.content;second=b.id;secondHash=b.content;
  }finally{await store.releaseWriterLease();}
 });
 afterEach(async()=>{await fs.rm(temp,{recursive:true,force:true});});
 async function linkedMemorySession(text:string,kind:'save'|'modify'='save',filePath='src/a.ts'){
  const store=new HistoryStore(root,workspaceId);await store.acquireWriterLease();
  try{
   const session=await store.startSession(),contentHash=await store.storeContent(text),eventId=randomUUID();
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:Date.now()};
   await store.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},100);
   await store.append({...common,id:randomUUID(),sequence:2,kind:'workspace-baseline',metadata:{files:'1',complete:'true'}},100);
   await store.snapshot(session.id,2,{[filePath]:contentHash},true);
   await store.append({...common,id:eventId,sequence:3,kind,path:filePath,contentHash},100);
   await store.append({...common,id:randomUUID(),sequence:4,kind:'session-end'},100);await store.endSession(session);
   return {sessionId:session.id,eventId,contentHash};
  }finally{await store.releaseWriterLease();}
 }
 test('accepts a literal root-shaped directory only with trusted single-root context',async()=>{
  const a=await linkedMemorySession('literal','modify','@abcdef123456/a.ts');
  await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]),/excluded|invalid paths/);
  const preview=await deleteHistorySessions({...config,singleRoot:true},backup,[a.sessionId]);
  assert.deepEqual(preview.sessions,[a.sessionId]);
 });
 test('restores legacy single-root backups only when their archive passes the legacy policy',async()=>{
  const normal=await linkedMemorySession('normal','modify');
  const literal=await linkedMemorySession('literal','modify','@abcdef123456/a.ts');
  const trusted={...config,singleRoot:true};
  const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
  const makeLegacy=async(directory:string)=>{
   const file=path.join(directory,'journal.json');
   const journal=JSON.parse(await fs.readFile(file,'utf8')) as {data:{policyHash:string};sha256:string};
   journal.data.policyHash=digest(JSON.stringify([trusted.patterns,trusted.rootPrefixes]));
   journal.sha256=digest(JSON.stringify(journal.data));
   await fs.writeFile(file,JSON.stringify(journal));
  };
  const preview=await deleteHistorySessions(trusted,backup,[normal.sessionId]);
  await deleteHistorySessions(trusted,backup,[normal.sessionId],preview.confirmation);
  await makeLegacy(backup);
  const restore=await restoreDeletedHistory(trusted,backup);
  await restoreDeletedHistory(trusted,backup,restore.confirmation);
  const other=backup+'-literal',secondPreview=await deleteHistorySessions(trusted,other,[literal.sessionId]);
  await deleteHistorySessions(trusted,other,[literal.sessionId],secondPreview.confirmation);
  await makeLegacy(other);
  await assert.rejects(restoreDeletedHistory(trusted,other),/private|Excluded|Invalid/i);
 });
 test('deletes and restores only exactly linked generic reports and respects the writer fence',async()=>{
  const a=await linkedMemorySession('generic a','modify'),b=await linkedMemorySession('generic b','modify');
  const reports=new GenericAgentReportStore(root,workspaceId);
  const add=async(session:typeof a)=>{
   const input={agent:'Agent',taskId:'task',kind:'change-reported',
    evidence:{path:'src/a.ts',sessionId:session.sessionId,eventId:session.eventId,sequence:3}};
   const preview=await manageGenericAgentReport(config,input);
   return (await manageGenericAgentReport(config,input,preview.confirmation)).report!;
  };
  const first=await add(a),second=await add(b);
  const unlinked=await reports.append({agent:'Agent',taskKey:'b'.repeat(64),kind:'started'},async()=>true);
  const lock=path.join(root,'generic-agent-reports-v1','.write-lock');
  await fs.mkdir(lock);
  try{await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]),/Generic report writer/);}
  finally{await fs.rmdir(lock);}
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.deepEqual(preview.genericObservations,[first.observationId]);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  assert.deepEqual(new Set((await reports.entries()).map(r=>r.observationId)),new Set([second.observationId,unlinked.observationId]));
  const journal=JSON.parse(await fs.readFile(path.join(backup,'journal.json'),'utf8')) as {data:{files:{name:string}[]}};
  const slot=journal.data.files.find(file=>file.name.startsWith('generic-agent-reports-v1/'))!.name;
  const occupied=path.join(root,...slot.split('/'));
  await fs.writeFile(occupied,JSON.stringify(unlinked),{flag:'wx'});
  try{await assert.rejects(restoreDeletedHistory(config,backup),/conflicts|changed/);}
  finally{await fs.unlink(occupied);}
  const pending=path.join(root,'.parallax-history-deletion-pending');
  await fs.mkdir(lock);
  const queued=reports.append({agent:'Agent',taskKey:'b'.repeat(64),kind:'started'},async()=>true);
  try{
   await fs.writeFile(pending,'fixture');await fs.rmdir(lock);
   await assert.rejects(queued,/deletion is pending/);
  }finally{await fs.rm(pending,{force:true});await fs.rmdir(lock).catch(()=>undefined);}
  const restore=await restoreDeletedHistory(config,backup);
  assert.deepEqual(restore.genericObservations,[first.observationId]);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(new Set((await reports.entries()).map(r=>r.observationId)),
   new Set([first.observationId,second.observationId,unlinked.observationId]));
 });
 async function linkedVerification(session:{sessionId:string;contentHash:string}){
  const store=VerificationStore.forHistory(root,workspaceId),runId=randomUUID();
  const state=createVerificationState({'src/a.ts':session.contentHash},true,0),now=Date.now();
  await store.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:session.sessionId,
   profileId:'test',startedAt:now,before:state});
  await store.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'test',endedAt:now+1,
   durationMs:1,result:'passed',exitCode:0,after:state,stateRelation:'exact'});
  for(const phase of ['before','after'] as const)await store.appendHistoryLink({schemaVersion:1,kind:'endpoint-link',
   runId,workspaceId,phase,sessionId:session.sessionId,sequence:3,rootCount:1,fingerprint:state.fingerprint,linkedAt:now+1});
  await store.appendEvidence({schemaVersion:1,runId,workspaceId,mutations:{basis:'vscode-file-events',
   coverage:'observed-only',fileEvents:1,documentChanges:0}});
  return {store,runId};
 }
 async function causalSession(){
  const history=new HistoryStore(root,workspaceId);await history.acquireWriterLease();
  let sessionId:string;
  const initial=hashContent('initial\n'),changed=hashContent('changed\n');
  try{
   const session=await history.startSession();sessionId=session.id;
   await history.storeContent('initial\n');await history.storeContent('changed\n');
   const append=async(sequence:number,kind:'session-start'|'workspace-baseline'|'modify'|'session-end',extra:object={})=>
    history.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId,sequence,timestamp:Date.now(),kind,...extra},100);
   await append(1,'session-start');await append(2,'workspace-baseline',{metadata:{files:'1',complete:'true'}});
   await history.snapshot(sessionId,2,{'src/a.ts':initial},true);
   await append(3,'modify',{path:'src/a.ts',previousHash:initial,contentHash:changed});
   await append(4,'session-end');await history.endSession(session);
  }finally{await history.releaseWriterLease();}
  const verification=VerificationStore.forHistory(root,workspaceId),profileFingerprint=hashContent('profile');
  let failed='';
  for(const [result,sequence,content,startedAt] of [['passed',2,initial,30],['failed',3,changed,50]] as const){
   const runId=randomUUID(),state=createVerificationState({'src/a.ts':content},true,0);
   if(result==='failed')failed=runId;
   await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId,profileId:'unit',profileFingerprint,startedAt,before:state});
   await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'unit',endedAt:startedAt+10,durationMs:10,
    result,exitCode:result==='passed'?0:1,after:state,stateRelation:'exact'});
   for(const phase of ['before','after'] as const)await verification.appendHistoryLink({schemaVersion:1,kind:'endpoint-link',
    workspaceId,runId,phase,sessionId,sequence,rootCount:1,fingerprint:state.fingerprint,linkedAt:startedAt});
  }
  const investigation=await buildRegressionInvestigation(new HistoryStore(root,workspaceId,true),verification,failed,[]);
  const causal=new CausalResultStore(root,workspaceId),before=new Set((await causal.list()).reports.map(report=>report.id));
  await causal.add(investigation,{status:'inconclusive',units:[],observations:[],cleanup:'complete'},createFileCausalChangePlan(investigation));
  const report=(await causal.list()).reports.find(row=>!before.has(row.id));assert.ok(report);
  const note=await new DevelopmentMemoryStore(root,workspaceId).add('Review causal evidence',{kind:'causal',reportId:report.id},async()=>true,'experiment');
  return {sessionId,investigation,report,note,causal};
 }
 test('deletes and restores only validated causal reports and directly linked notes',async()=>{
  const a=await causalSession(),b=await causalSession();
  const memory=new DevelopmentMemoryStore(root,workspaceId);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.deepEqual(preview.causalReports,[a.report.id]);assert.deepEqual(preview.memoryNotes,[a.note.id]);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  assert.deepEqual((await a.causal.list()).reports.map(row=>row.id),[b.report.id]);
  assert.deepEqual((await memory.list()).notes.map(row=>row.id),[b.note.id]);
  await assert.rejects(a.causal.add(a.investigation,{status:'inconclusive',units:[],observations:[],cleanup:'complete'},
   createFileCausalChangePlan(a.investigation)),/session was deleted/);
  const restore=await restoreDeletedHistory(config,backup);assert.deepEqual(restore.causalReports,[a.report.id]);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(new Set((await a.causal.list()).reports.map(row=>row.id)),new Set([a.report.id,b.report.id]));
  assert.deepEqual(new Set((await memory.list()).notes.map(row=>row.id)),new Set([a.note.id,b.note.id]));
 });
 test('refuses unknown causal notes and forged backed-up reports',async()=>{
  const a=await causalSession(),memory=new DevelopmentMemoryStore(root,workspaceId);
  const unknown=await memory.add('Unknown report',{kind:'causal',reportId:randomUUID()},async()=>true);
  await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]),/associate causal memory/);
  await memory.remove(unknown.id);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  const journalPath=path.join(backup,'journal.json');
  const journal=JSON.parse(await fs.readFile(journalPath,'utf8')) as {data:{files:{name:string;hash:string;size:number}[]};sha256:string};
  const entry=journal.data.files.find(file=>file.name==='causal-results-v1/'+a.report.id+'.json')!;
  const forged=Buffer.from(JSON.stringify({...a.report,fingerprint:'b'.repeat(64)}));
  const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
  entry.hash=digest(forged);entry.size=forged.length;
  await fs.writeFile(path.join(backup,'objects',entry.hash),forged);
  journal.sha256=digest(JSON.stringify(journal.data));await fs.writeFile(journalPath,JSON.stringify(journal));
  await assert.rejects(restoreDeletedHistory(config,backup),/Invalid|unlinked|causal/i);
  assert.equal((await a.causal.list()).reports.length,0);assert.equal((await memory.list()).notes.length,0);
 });
 test('rejects a causal write queued behind a pending deletion',async()=>{
  const a=await causalSession(),lock=path.join(root,'causal-results-v1','.write-lock');
  const pending=path.join(root,'.parallax-history-deletion-pending');
  await fs.mkdir(lock);const queued=a.causal.add(a.investigation,{status:'inconclusive',units:[],observations:[],cleanup:'complete'},
   createFileCausalChangePlan(a.investigation));
  try{
   await fs.writeFile(pending,'fixture');await fs.rmdir(lock);
   await assert.rejects(queued,/deletion is pending/);
  }finally{await fs.rm(pending,{force:true});await fs.rmdir(lock).catch(()=>undefined);}
  assert.equal((await a.causal.list()).reports.length,1);
 });
 async function diagnosticFor(sessionId:string):Promise<DiagnosticObservation>{
  const session=await new HistoryStore(root,workspaceId,true).getSession(sessionId);assert.ok(session);
  return {schemaVersion:1,kind:'observation',observationId:randomUUID(),workspaceId,sessionId,
   observedAt:session.startedAt,sampledUris:1,diagnostics:{error:1,warning:0,information:0,hint:0},truncated:false};
 }
 test('deletes and restores only explicitly linked task, terminal and debug activity',async()=>{
  const a=await linkedMemorySession('activity a'),b=await linkedMemorySession('activity b');
  const history=new HistoryStore(root,workspaceId,true),sa=await history.getSession(a.sessionId),sb=await history.getSession(b.sessionId);
  assert.ok(sa);assert.ok(sb);
  const tasks=TaskActivityStore.forHistory(root,workspaceId),terminals=TerminalActivityStore.forHistory(root,workspaceId),debug=DebugActivityStore.forHistory(root,workspaceId);
  const ta=randomUUID(),tb=randomUUID(),unlinked=randomUUID(),terminalA=randomUUID(),terminalB=randomUUID(),debugA=randomUUID(),debugB=randomUUID();
  for(const [runId,sessionId,startedAt] of [[ta,a.sessionId,sa.startedAt],[tb,b.sessionId,sb.startedAt]] as const){
   await tasks.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId,taskCategory:'npm',startedAt});
   const endedAt=runId===ta?sa.endedAt!+1:startedAt;
   await tasks.append({schemaVersion:1,kind:'completed',runId,workspaceId,endedAt,durationMs:endedAt-startedAt,outcome:'passed',exitCode:0});
  }
  await tasks.append({schemaVersion:1,kind:'started',runId:unlinked,workspaceId,taskCategory:'other',startedAt:sa.startedAt});
  for(const [runId,sessionId,startedAt] of [[terminalA,a.sessionId,sa.startedAt],[terminalB,b.sessionId,sb.startedAt]] as const){
   await terminals.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId,startedAt});
   await terminals.append({schemaVersion:1,kind:'completed',runId,workspaceId,endedAt:runId===terminalA?sa.endedAt!+1:startedAt,exitCode:0});
  }
  const debugIds:string[]=[];
  for(const [runId,sessionId,observedAt] of [[debugA,a.sessionId,sa.startedAt],[debugB,b.sessionId,sb.startedAt]] as const){
   for(const phase of ['started','terminated'] as const){
    // Equal timestamps are sorted by ID in the sidecar, so termination can appear first.
    const observationId=runId===debugB?(phase==='started'?'ffffffff-ffff-4fff-bfff-ffffffffffff':'00000000-0000-4000-8000-000000000000'):randomUUID();
    if(runId===debugA)debugIds.push(observationId);
    await debug.append({schemaVersion:1,kind:'boundary',observationId,runId,workspaceId,sessionId,phase,
     observedAt:runId===debugA&&phase==='terminated'?sa.endedAt!+1:observedAt});}
  }
  const memory=new DevelopmentMemoryStore(root,workspaceId),accept=async()=>true;
  const taskNote=await memory.add('Task evidence',{kind:'task',sessionId:a.sessionId,runId:ta},accept);
  const terminalNote=await memory.add('Terminal evidence',{kind:'terminal',sessionId:a.sessionId,runId:terminalA},accept);
  const debugNote=await memory.add('Debug evidence',{kind:'debug',sessionId:a.sessionId,runId:debugA,observationId:debugIds[0]!},accept);
  const otherNote=await memory.add('Other terminal',{kind:'terminal',sessionId:b.sessionId,runId:terminalB},accept);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.deepEqual(new Set(preview.memoryNotes),new Set([taskNote.id,terminalNote.id,debugNote.id]));
  assert.deepEqual(preview.taskRuns,[ta]);assert.deepEqual(preview.terminalRuns,[terminalA]);
  assert.deepEqual(preview.debugObservations,debugIds.sort());assert.equal(preview.backupMayContainOtherActivityMetadata,true);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  assert.deepEqual((await memory.list()).notes.map(n=>n.id),[otherNote.id]);
  assert.deepEqual(new Set((await tasks.runs()).map(run=>run.runId)),new Set([tb,unlinked]));
  assert.deepEqual((await terminals.runs()).map(run=>run.runId),[terminalB]);
  assert.deepEqual(new Set((await debug.observations()).map(row=>row.runId)),new Set([debugB]));
  await assert.rejects(tasks.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,sessionId:a.sessionId,taskCategory:'npm',startedAt:sa.startedAt}),/session was deleted/);
  await assert.rejects(terminals.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,sessionId:a.sessionId,startedAt:sa.startedAt}),/session was deleted/);
  await assert.rejects(debug.append({schemaVersion:1,kind:'boundary',observationId:randomUUID(),runId:randomUUID(),workspaceId,sessionId:a.sessionId,phase:'started',observedAt:sa.startedAt}),/session was deleted/);
  const restore=await restoreDeletedHistory(config,backup);assert.deepEqual(restore.taskRuns,[ta]);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(new Set((await memory.list()).notes.map(n=>n.id)),new Set([taskNote.id,terminalNote.id,debugNote.id,otherNote.id]));
  assert.deepEqual(new Set((await tasks.runs()).map(run=>run.runId)),new Set([ta,tb,unlinked]));
  assert.equal((await terminals.runs()).length,2);assert.equal((await debug.observations()).length,4);
  const forged=await memory.add('Mismatched evidence',{kind:'terminal',sessionId:a.sessionId,runId:terminalB},accept);
  await assert.rejects(deleteHistorySessions(config,path.join(temp,'other-backup'),[a.sessionId]),/not linked/);
  await memory.remove(forged.id);
 });
 test('recovers interrupted activity replacement and fences queued writers',async()=>{
  const a=await linkedMemorySession('activity'),history=new HistoryStore(root,workspaceId,true),s=await history.getSession(a.sessionId);assert.ok(s);
  const tasks=TaskActivityStore.forHistory(root,workspaceId),start={schemaVersion:1 as const,kind:'started' as const,
   runId:randomUUID(),workspaceId,sessionId:a.sessionId,taskCategory:'npm' as const,startedAt:s.startedAt};
  await tasks.append(start);
  const maintenance=require('../src/core/storageGarbageCollection') as typeof import('../src/core/storageGarbageCollection');
  const original=maintenance.writeNew,dir=path.join(root,'black-box');
  Object.defineProperty(maintenance,'writeNew',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(args[0]===dir&&args[2]==='task-events-v1.jsonl')throw new Error('injected activity publication failure');
   return original(...args);
  }});
  try{
   const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
   await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation),/interrupted/);
  }finally{Object.defineProperty(maintenance,'writeNew',{configurable:true,writable:true,value:original});}
  await assert.rejects(tasks.append({...start,runId:randomUUID()}),/deletion is pending/);
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(await tasks.entries(),[start]);
 });
 test('refuses malformed, foreign or unlinked activity without creating a backup',async()=>{
  const a=await linkedMemorySession('activity'),history=new HistoryStore(root,workspaceId,true),s=await history.getSession(a.sessionId);assert.ok(s);
  const tasks=TaskActivityStore.forHistory(root,workspaceId),start={schemaVersion:1 as const,kind:'started' as const,
   runId:randomUUID(),workspaceId,sessionId:a.sessionId,taskCategory:'npm' as const,startedAt:s.startedAt};
  await tasks.append(start);
  const file=path.join(root,'black-box','task-events-v1.jsonl'),original=await fs.readFile(file,'utf8');
  for(const bad of [{...start,sessionId:randomUUID()},{...start,workspaceId:'b'.repeat(64)},{...start,command:'private command'}]){
   await fs.writeFile(file,JSON.stringify(bad)+'\n');await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]));
  }
  await fs.writeFile(file,original);await assert.rejects(fs.stat(backup),{code:'ENOENT'});
 });
 test('refuses deletion while a task writer holds the shared lock',async()=>{
  const a=await linkedMemorySession('activity'),history=new HistoryStore(root,workspaceId,true),s=await history.getSession(a.sessionId);assert.ok(s);
  const tasks=TaskActivityStore.forHistory(root,workspaceId);
  const durable=require('../src/core/durableSidecar') as typeof import('../src/core/durableSidecar');
  const original=durable.publishDurableSidecar;let entered!:()=>void,release!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;}),continueWrite=new Promise<void>(resolve=>{release=resolve;});
  Object.defineProperty(durable,'publishDurableSidecar',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(path.basename(args[0])==='task-events-v1.jsonl'){entered();await continueWrite;}return original(...args);
  }});
  const writing=tasks.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,sessionId:a.sessionId,taskCategory:'npm',startedAt:s.startedAt});
  try{await started;await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]),/Black Box writer/);}
  finally{release();await writing;Object.defineProperty(durable,'publishDurableSidecar',{configurable:true,writable:true,value:original});}
 });
 test('deletes and restores only session-linked diagnostics while preserving unrelated rows',async()=>{
  const a=await linkedMemorySession('diagnostics a'),b=await linkedMemorySession('diagnostics b');
  const store=DiagnosticActivityStore.forHistory(root,workspaceId),one=await diagnosticFor(a.sessionId),two=await diagnosticFor(b.sessionId);
  await store.append(one);await store.append(two);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.deepEqual(preview.diagnosticObservations,[one.observationId]);assert.equal(preview.backupMayContainOtherDiagnosticMetadata,true);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  assert.deepEqual(await store.observations(),[two]);
  await assert.rejects(store.append({...one,observationId:randomUUID()}),/session was deleted/);
  const restore=await restoreDeletedHistory(config,backup);assert.deepEqual(restore.diagnosticObservations,[one.observationId]);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(new Set((await store.observations()).map(row=>row.observationId)),new Set([one.observationId,two.observationId]));
 });
 test('keeps schema-less diagnostic previews read-only and stable',async()=>{
  const a=await linkedMemorySession('legacy a'),b=await linkedMemorySession('legacy b');
  const store=DiagnosticActivityStore.forHistory(root,workspaceId);
  await store.append(await diagnosticFor(a.sessionId));await store.append(await diagnosticFor(b.sessionId));
  const schema=path.join(root,'schema.json');await fs.rm(schema,{force:true});
  const firstPreview=await deleteHistorySessions(config,backup,[a.sessionId]);
  await assert.rejects(fs.stat(schema),{code:'ENOENT'});
  const secondPreview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.equal(secondPreview.confirmation,firstPreview.confirmation);
  await assert.rejects(fs.stat(schema),{code:'ENOENT'});
  await deleteHistorySessions(config,backup,[a.sessionId],firstPreview.confirmation);
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.equal((await store.observations()).length,2);
 });
 test('recovers an interrupted diagnostic replacement and fences concurrent writes',async()=>{
  const a=await linkedMemorySession('diagnostics'),store=DiagnosticActivityStore.forHistory(root,workspaceId);
  const observation=await diagnosticFor(a.sessionId);await store.append(observation);
  const maintenance=require('../src/core/storageGarbageCollection') as typeof import('../src/core/storageGarbageCollection');
  const original=maintenance.writeNew,dir=path.join(root,'black-box');
  Object.defineProperty(maintenance,'writeNew',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(args[0]===dir&&args[2]==='diagnostic-observations-v1.jsonl')throw new Error('injected diagnostic publication failure');
   return original(...args);
  }});
  try{
   const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
   await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation),/interrupted/);
  }finally{Object.defineProperty(maintenance,'writeNew',{configurable:true,writable:true,value:original});}
  await assert.rejects(store.append({...observation,observationId:randomUUID()}),/deletion is pending.*restore/);
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(await store.observations(),[observation]);
 });
 test('refuses corrupt or unlinked diagnostic records',async()=>{
  const a=await linkedMemorySession('diagnostics'),store=DiagnosticActivityStore.forHistory(root,workspaceId);
  const observation=await diagnosticFor(a.sessionId);await store.append(observation);
  const file=path.join(root,'black-box','diagnostic-observations-v1.jsonl'),original=await fs.readFile(file,'utf8');
  for(const bad of [{...observation,sessionId:randomUUID()},{...observation,message:'private diagnostic text'}]){
   await fs.writeFile(file,JSON.stringify(bad)+'\n');
   await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]));
  }
  await fs.writeFile(file,original);await assert.rejects(fs.stat(backup),{code:'ENOENT'});
 });
 test('refuses deletion while a diagnostic writer holds the shared lock',async()=>{
  const a=await linkedMemorySession('diagnostics'),store=DiagnosticActivityStore.forHistory(root,workspaceId);
  const observation=await diagnosticFor(a.sessionId);
  const durable=require('../src/core/durableSidecar') as typeof import('../src/core/durableSidecar');
  const original=durable.publishDurableSidecar;let entered!:()=>void,release!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;}),continueWrite=new Promise<void>(resolve=>{release=resolve;});
  Object.defineProperty(durable,'publishDurableSidecar',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(path.basename(args[0])==='diagnostic-observations-v1.jsonl'){entered();await continueWrite;}
   return original(...args);
  }});
  const writing=store.append(observation);
  try{await started;await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]),/Black Box writer/);}
  finally{release();await writing;Object.defineProperty(durable,'publishDurableSidecar',{configurable:true,writable:true,value:original});}
  assert.deepEqual(await store.observations(),[observation]);
 });
 test('removes and restores only exact session-linked verification runs and evidence',async()=>{
  const a=await linkedMemorySession('linked a'),b=await linkedMemorySession('linked b');
  const va=await linkedVerification(a),vb=await linkedVerification(b);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.deepEqual(preview.verificationRuns,[va.runId]);assert.equal(preview.backupMayContainOtherVerificationMetadata,true);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  assert.deepEqual((await va.store.runs()).map(run=>run.runId),[vb.runId]);
  assert.equal(await va.store.evidence(va.runId),undefined);assert.ok(await va.store.evidence(vb.runId));
  assert.equal((await va.store.historyLinks()).length,2);
  const state=createVerificationState({'src/a.ts':a.contentHash},true,0);
  await assert.rejects(va.store.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,
   sessionId:a.sessionId,profileId:'test',startedAt:Date.now(),before:state}),/session was deleted/);
  const restore=await restoreDeletedHistory(config,backup);assert.deepEqual(restore.verificationRuns,[va.runId]);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(new Set((await va.store.runs()).map(run=>run.runId)),new Set([va.runId,vb.runId]));
  assert.equal((await va.store.historyLinks()).length,4);assert.ok(await va.store.evidence(va.runId));
 });
 test('recovers a verification replacement interrupted between unlink and publication',async()=>{
  const a=await linkedMemorySession('linked a'),b=await linkedMemorySession('linked b');
  const va=await linkedVerification(a);await linkedVerification(b);
  const maintenance=require('../src/core/storageGarbageCollection') as typeof import('../src/core/storageGarbageCollection');
  const original=maintenance.writeNew,dir=path.join(root,'verification');
  Object.defineProperty(maintenance,'writeNew',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(args[0]===dir&&args[2]==='verification-v1.jsonl')throw new Error('injected publication failure');
   return original(...args);
  }});
  try{
   const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
   await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation),/interrupted/);
  }finally{Object.defineProperty(maintenance,'writeNew',{configurable:true,writable:true,value:original});}
  await assert.rejects(fs.stat(path.join(dir,'verification-v1.jsonl')),{code:'ENOENT'});
  const state=createVerificationState({'src/a.ts':a.contentHash},true,0);
  await assert.rejects(va.store.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,
   sessionId:a.sessionId,profileId:'test',startedAt:Date.now(),before:state}),/deletion is pending.*restore/);
  await assert.rejects(fs.stat(path.join(dir,'verification-v1.jsonl')),{code:'ENOENT'});
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.ok((await va.store.runs()).some(run=>run.runId===va.runId));
 });
 test('refuses unlinked verification and mismatched endpoint fingerprints',async()=>{
  const a=await linkedMemorySession('linked a'),verification=await linkedVerification(a);
  const dir=path.join(root,'verification'),entries=path.join(dir,'verification-v1.jsonl');
  const links=path.join(dir,'verification-history-links-v1.jsonl');
  const original=await fs.readFile(entries,'utf8'),originalLinks=await fs.readFile(links,'utf8');
  const fingerprint=createVerificationState({'src/a.ts':a.contentHash},true,0).fingerprint;
  await fs.writeFile(entries,original.replaceAll(fingerprint,'f'.repeat(64)));
  await fs.writeFile(links,originalLinks.replaceAll(fingerprint,'f'.repeat(64)));
  await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]),/endpoint does not match history/);
  await fs.writeFile(entries,original);await fs.writeFile(links,originalLinks);
  const now=Date.now(),state=createVerificationState({'src/a.ts':a.contentHash},true,0);
  await verification.store.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,
   profileId:'test',startedAt:now,before:state});
  await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]));
  await assert.rejects(fs.stat(backup),{code:'ENOENT'});
 });
 test('refuses to overwrite verification changed after deletion',async()=>{
  const a=await linkedMemorySession('linked a');await linkedVerification(a);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  const file=path.join(root,'verification','verification-v1.jsonl');await fs.writeFile(file,'changed\n');
  await assert.rejects(restoreDeletedHistory(config,backup),/conflicts/);
  assert.equal(await fs.readFile(file,'utf8'),'changed\n');
 });
 test('rejects a queued verification start after deleting schema-less legacy history',async()=>{
  const a=await linkedMemorySession('legacy'),verification=await linkedVerification(a);
  const schema=path.join(root,'schema.json');await fs.rm(schema,{force:true});
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  // Some readers migrate a legacy schema during inspection. Exercise the
  // writer with the schema marker absent in either case.
  await fs.rm(schema,{force:true});
  const state=createVerificationState({'src/a.ts':a.contentHash},true,0);
  await assert.rejects(verification.store.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,
   sessionId:a.sessionId,profileId:'test',startedAt:Date.now(),before:state}),/session was deleted/);
 });
 test('deletes and restores only explicitly event-linked memory notes',async()=>{
  const a=await linkedMemorySession('linked a'),b=await linkedMemorySession('linked b');
  const memory=new DevelopmentMemoryStore(root,workspaceId);
  const noteA=await memory.add('Selected note',{kind:'event',sessionId:a.sessionId,eventId:a.eventId,sequence:3},async()=>true);
  const noteB=await memory.add('Unrelated note',{kind:'event',sessionId:b.sessionId,eventId:b.eventId,sequence:3},async()=>true);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  assert.deepEqual(preview.memoryNotes,[noteA.id]);assert.ok(!JSON.stringify(preview).includes('Selected note'));
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  assert.deepEqual((await memory.list()).notes.map(n=>n.id),[noteB.id]);
  const restore=await restoreDeletedHistory(config,backup);assert.deepEqual(restore.memoryNotes,[noteA.id]);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.deepEqual(new Set((await memory.list()).notes.map(n=>n.id)),new Set([noteA.id,noteB.id]));
 });
 test('recovers interrupted note deletion without overwriting substituted notes',async()=>{
  const a=await linkedMemorySession('linked');const memory=new DevelopmentMemoryStore(root,workspaceId);
  const note=await memory.add('Selected note',{kind:'event',sessionId:a.sessionId,eventId:a.eventId,sequence:3},async()=>true);
  const maintenance=require('../src/core/storageGarbageCollection') as typeof import('../src/core/storageGarbageCollection');
  const original=maintenance.unlinkVerified;
  Object.defineProperty(maintenance,'unlinkVerified',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(args[0]===root&&args[2]!=='.parallax-history-deletion-pending')throw new Error('injected after note deletion');
   return original(...args);
  }});
  try{
   const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
   await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation),/interrupted/);
  }finally{Object.defineProperty(maintenance,'unlinkVerified',{configurable:true,writable:true,value:original});}
  const file=path.join(root,'memory-v1',note.id+'.json');await assert.rejects(fs.stat(file),{code:'ENOENT'});
  const stage=path.join(root,'memory-v1','.gc-removing-interrupted');await fs.mkdir(stage);
  await assert.rejects(restoreDeletedHistory(config,backup),/gc-removing/);await fs.rmdir(stage);
  await fs.writeFile(file,'substituted');await assert.rejects(restoreDeletedHistory(config,backup),/conflicts/);
  assert.equal(await fs.readFile(file,'utf8'),'substituted');await fs.unlink(file);
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.equal((await memory.list()).notes[0]?.id,note.id);
 });
 test('refuses indirect memory and invalid event evidence',async()=>{
  const a=await linkedMemorySession('linked'),memory=new DevelopmentMemoryStore(root,workspaceId);
  const indirect=await memory.add('Indirect',{kind:'verification',runId:randomUUID()},async()=>true);
  await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]));await memory.remove(indirect.id);
  await memory.add('Invalid event',{kind:'event',sessionId:a.sessionId,eventId:randomUUID(),sequence:3},async()=>true);
  await assert.rejects(deleteHistorySessions(config,backup,[a.sessionId]));
  await assert.rejects(fs.stat(backup),{code:'ENOENT'});
 });
 test('rejects forged private memory in a retained backup',async()=>{
  const a=await linkedMemorySession('linked'),memory=new DevelopmentMemoryStore(root,workspaceId);
  const note=await memory.add('Selected note',{kind:'event',sessionId:a.sessionId,eventId:a.eventId,sequence:3},async()=>true);
  const preview=await deleteHistorySessions(config,backup,[a.sessionId]);
  await deleteHistorySessions(config,backup,[a.sessionId],preview.confirmation);
  const journalPath=path.join(backup,'journal.json');
  const journal=JSON.parse(await fs.readFile(journalPath,'utf8')) as {data:{files:{name:string;hash:string;size:number}[]};sha256:string};
  const entry=journal.data.files.find(file=>file.name==='memory-v1/'+note.id+'.json')!;
  const forged=Buffer.from(JSON.stringify({...note,text:'ghp_'+'A'.repeat(36)}));
  const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
  entry.hash=digest(forged);entry.size=forged.length;
  await fs.writeFile(path.join(backup,'objects',entry.hash),forged);
  journal.sha256=digest(JSON.stringify(journal.data));await fs.writeFile(journalPath,JSON.stringify(journal));
  await assert.rejects(restoreDeletedHistory(config,backup),/private|Invalid/);
  assert.deepEqual((await memory.list()).notes,[]);
 });
 test('reports a retained catalog lock when initialization fails after creation',async()=>{
  const directory=path.join(temp,'lock-fixture');await fs.mkdir(directory);
  const file=path.join(directory,'catalog.lock'),native=require('fs/promises') as typeof import('fs/promises'),open=native.open;
  let created=false;
  Object.defineProperty(native,'open',{configurable:true,writable:true,value:async(...args:Parameters<typeof open>)=>{
   const handle=await open(...args);
   if(String(args[0])===file)Object.defineProperty(handle,'writeFile',{value:async()=>{
    await handle.write(Buffer.from('partial'));throw new Error('injected catalog write failure');
   }});
   return handle;
  }});
  try{
   await assert.rejects(initializeDeletionCatalogLock(directory,Buffer.from('lock'),()=>{created=true;}),
    /catalog.lock may remain.*injected catalog write failure/);
  }finally{Object.defineProperty(native,'open',{configurable:true,writable:true,value:open});}
  assert.equal(created,true);assert.equal(await fs.readFile(file,'utf8'),'partial');
  await assert.rejects(initializeDeletionCatalogLock(directory,Buffer.from('lock'),()=>{throw new Error('unexpected ownership');}),{code:'EEXIST'});
  assert.equal(await fs.readFile(file,'utf8'),'partial');
 });
 test('previews, deletes only selected closed history, and restores from the retained backup',async()=>{
  const store=new HistoryStore(root,workspaceId,true);
  const preview=await deleteHistorySessions(config,backup,[first]);
  await assert.rejects(fs.stat(backup),{code:'ENOENT'});
  await assert.rejects(deleteHistorySessions(config,backup,[first],'0'.repeat(64)),/preview changed/);
  const result=await deleteHistorySessions(config,backup,[first],preview.confirmation);
  assert.ok('deleted' in result&&result.deleted);
  assert.equal(await store.getSession(first),undefined);assert.equal((await store.getSession(second))?.id,second);
  assert.equal(await store.getContent(firstHash),'first');assert.equal(await store.getContent(secondHash),'second');
  const restore=await restoreDeletedHistory(config,backup);
  await assert.rejects(restoreDeletedHistory(config,backup,'0'.repeat(64)),/preview changed/);
  await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.equal((await store.getSession(first))?.id,first);
  assert.equal((await store.eventsBetween(first,0,100)).length,3);
 });
 test('blocks ordinary access after interruption and refuses substituted files during recovery',async()=>{
  const maintenance=require('../src/core/storageGarbageCollection') as typeof import('../src/core/storageGarbageCollection');
  const original=maintenance.unlinkVerified;
  Object.defineProperty(maintenance,'unlinkVerified',{configurable:true,writable:true,value:async(...args:Parameters<typeof original>)=>{
   if(args[0]===root&&args[2]==='session-'+first+'.json')throw new Error('injected interruption');
   return original(...args);
  }});
  try{
   const preview=await deleteHistorySessions(config,backup,[first]);
   await assert.rejects(deleteHistorySessions(config,backup,[first],preview.confirmation),/interrupted/);
  }finally{Object.defineProperty(maintenance,'unlinkVerified',{configurable:true,writable:true,value:original});}
  const reader=new HistoryStore(root,workspaceId,true);
  await assert.rejects(reader.getSession(second),/deletion is pending/);
  const events=path.join(root,'events-'+first+'.jsonl');
  await fs.writeFile(events,'substituted');
  await assert.rejects(restoreDeletedHistory(config,backup),/conflicts/);
  assert.equal(await fs.readFile(events,'utf8'),'substituted');await fs.unlink(events);
  const preview=await restoreDeletedHistory(config,backup);
  await restoreDeletedHistory(config,backup,preview.confirmation);
  assert.equal((await reader.getSession(first))?.id,first);
 });
 test('refuses active writers, invalid selections and sidecar records',async()=>{
  const writer=new HistoryStore(root,workspaceId);await writer.acquireWriterLease();
  try{await assert.rejects(deleteHistorySessions(config,backup,[first]),/Another Parallax window/);}
  finally{await writer.releaseWriterLease();}
  for(const ids of [[],[first,first],['../escape'],['unknown']])await assert.rejects(deleteHistorySessions(config,backup,ids));
  const sidecar=path.join(root,'memory-v1');await fs.mkdir(sidecar);
  await fs.writeFile(path.join(sidecar,randomUUID()+'.json'),'{}');
  await assert.rejects(deleteHistorySessions(config,backup,[first]));
  assert.equal((await new HistoryStore(root,workspaceId,true).getSession(first))?.id,first);
  await assert.rejects(fs.stat(backup),{code:'ENOENT'});
 });
 test('rejects forged snapshot fields, unsafe paths and excluded omissions in backups',async()=>{
  config.patterns=['**/private/**'];
  const preview=await deleteHistorySessions(config,backup,[first]);
  await deleteHistorySessions(config,backup,[first],preview.confirmation);
  const journalPath=path.join(backup,'journal.json');
  const original=JSON.parse(await fs.readFile(journalPath,'utf8')) as {data:{files:{name:string;hash:string;size:number}[]};sha256:string};
  const baseline=original.data.files.find(file=>file.name==='snapshot-'+first+'-2.json')!;
  const snapshot=JSON.parse(await fs.readFile(path.join(backup,'objects',baseline.hash),'utf8')) as
   {sequence:number;files:Record<string,string>;inventoryComplete?:boolean;omittedPaths?:string[];fingerprint:string};
  const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
  for(const change of [
   {...snapshot,sequence:3,extraPrivateField:'secret'},
   {...snapshot,sequence:3,omittedPaths:['private/hidden.ts']},
   {...snapshot,sequence:3,files:{'../outside':firstHash}},
  ]){
   const forged={...change,fingerprint:snapshotHash(change.files,change.inventoryComplete===true,change.omittedPaths)};
   const bytes=Buffer.from(JSON.stringify(forged)),objectHash=digest(bytes);
   await fs.writeFile(path.join(backup,'objects',objectHash),bytes);
   const journal=JSON.parse(JSON.stringify(original)) as typeof original;
   journal.data.files.push({name:'snapshot-'+first+'-3.json',hash:objectHash,size:bytes.length});
   journal.sha256=digest(JSON.stringify(journal.data));await fs.writeFile(journalPath,JSON.stringify(journal));
   await assert.rejects(restoreDeletedHistory(config,backup),/snapshot/);
   await assert.rejects(fs.stat(path.join(root,'snapshot-'+first+'-3.json')),{code:'ENOENT'});
  }
 });
 test('recovers exact interrupted publications and refuses incomplete ones',async()=>{
  const preview=await deleteHistorySessions(config,backup,[first]);await deleteHistorySessions(config,backup,[first],preview.confirmation);
  const journal=JSON.parse(await fs.readFile(path.join(backup,'journal.json'),'utf8')) as
   {data:{files:{name:string;hash:string;size:number}[]};sha256:string};
  const file=journal.data.files.find(entry=>entry.name==='session-'+first+'.json')!;
  const bytes=await fs.readFile(path.join(backup,'objects',file.hash)),pending=path.join(root,'.gc-pending-'+file.name);
  for(const directory of [root,path.join(root,'content'),path.join(root,'catalog-v1')]){
   const stage=path.join(directory,'.gc-removing-interrupted');await fs.mkdir(stage);
   await assert.rejects(restoreDeletedHistory(config,backup),/gc-removing/);await fs.rmdir(stage);
  }
  await fs.writeFile(pending,'partial');
  await assert.rejects(restoreDeletedHistory(config,backup),/incomplete publication/);
  assert.equal(await fs.readFile(pending,'utf8'),'partial');await fs.writeFile(pending,bytes);
  if(process.platform==='linux'){
   // Simulate interruption after the no-clobber link and before stage removal.
   await fs.link(pending,path.join(root,file.name));
  }
  const marker=Buffer.from(JSON.stringify({version:1,backup,checksum:journal.sha256}));
  await fs.writeFile(path.join(root,'.gc-pending-.parallax-history-deletion-pending'),marker);
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  await assert.rejects(fs.stat(pending),{code:'ENOENT'});
  await assert.rejects(fs.stat(path.join(root,'.gc-pending-.parallax-history-deletion-pending')),{code:'ENOENT'});
  assert.equal((await new HistoryStore(root,workspaceId,true).getSession(first))?.id,first);
 });
 test('runs the management CLI preview, confirmation and restore',async()=>{
  const policy=path.join(temp,'policy.json');await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const run=promisify(execFile),cli=path.join(__dirname,'../src/manage.js');
  const common=['--store',root,'--workspace',workspaceId,'--policy',policy,'--backup',backup];
  const call=async(operation:string,flags:string[])=>{
   const result=await run(process.execPath,[cli,operation,...common,...flags],{windowsHide:true,timeout:120000});
   return JSON.parse(result.stdout) as {confirmation:string;deleted?:boolean;restored?:boolean};
  };
  const selected=['--sessions',first],preview=await call('storage-delete-preview',selected);
  assert.equal((await call('storage-delete',[...selected,'--confirm',preview.confirmation])).deleted,true);
  const restore=await call('storage-delete-restore-preview',[]);
  assert.equal((await call('storage-delete-restore',['--confirm',restore.confirmation])).restored,true);
 });
 test('restores maximum-length session names through guarded publication',async()=>{
  const replacement='z'.repeat(128),names=await fs.readdir(root);
  for(const name of names){
   const sessionName='session-'+first+'.json',eventsName='events-'+first+'.jsonl',indexName='events-'+first+'.idx';
   const snapshotPrefix='snapshot-'+first+'-';
   if(name===indexName){await fs.unlink(path.join(root,name));continue;}
   if(name===sessionName||name===eventsName||name.startsWith(snapshotPrefix)){
    const source=path.join(root,name),destination=path.join(root,name.replace(first,replacement));
    const text=await fs.readFile(source,'utf8');
    await fs.writeFile(destination,text.replaceAll(first,replacement));await fs.unlink(source);
   }else if(name.startsWith('checkpoint-')){
    const file=path.join(root,name),text=await fs.readFile(file,'utf8');await fs.writeFile(file,text.replaceAll(first,replacement));
   }
  }
  await fs.rm(path.join(root,'catalog-v1','state.json'),{force:true});first=replacement;
  const preview=await deleteHistorySessions(config,backup,[first]);await deleteHistorySessions(config,backup,[first],preview.confirmation);
  const restore=await restoreDeletedHistory(config,backup);await restoreDeletedHistory(config,backup,restore.confirmation);
  assert.equal((await new HistoryStore(root,workspaceId,true).getSession(first))?.id,first);
 });
 test('surfaces lock cleanup failures while releasing other locks and preserving the primary error',async()=>{
  const native=require('fs/promises') as typeof import('fs/promises'),rmdir=native.rmdir;
  const memoryLock=path.join(root,'memory-v1','.write-lock');
  Object.defineProperty(native,'rmdir',{configurable:true,writable:true,value:async(file:Parameters<typeof rmdir>[0],
   options?:Parameters<typeof rmdir>[1])=>{
   if(String(file)===memoryLock)throw new Error('injected lock cleanup failure');
   return rmdir(file,options);
  }});
  try{
   await assert.rejects(deleteHistorySessions(config,backup,['unknown']),(error:unknown)=>{
    assert.ok(error instanceof AggregateError);
    assert.match(error.message,/lock cleanup failed/);
    assert.match(String(error.errors[0]),/session catalog/);
    assert.match(String(error.errors[1]),/injected lock cleanup failure/);return true;
   });
  }finally{Object.defineProperty(native,'rmdir',{configurable:true,writable:true,value:rmdir});}
  await fs.stat(memoryLock);
  await assert.rejects(fs.stat(path.join(root,'generic-agent-reports-v1','.write-lock')),{code:'ENOENT'});
  await assert.rejects(fs.stat(path.join(root,'recorder.lock')),{code:'ENOENT'});
 });
 test('preserves the primary failure when recorder lock cleanup also fails',async()=>{
  const native=require('fs/promises') as typeof import('fs/promises'),unlink=native.unlink;
  const recorderLock=path.join(root,'recorder.lock');
  Object.defineProperty(native,'unlink',{configurable:true,writable:true,value:async(file:Parameters<typeof unlink>[0])=>{
   if(String(file)===recorderLock)throw new Error('injected recorder cleanup failure');
   return unlink(file);
  }});
  try{
   await assert.rejects(deleteHistorySessions(config,backup,['unknown']),(error:unknown)=>{
    assert.ok(error instanceof AggregateError);
    assert.match(String(error.errors[0]),/session catalog/);
    assert.match(String(error.errors[1]),/injected recorder cleanup failure/);return true;
   });
  }finally{Object.defineProperty(native,'unlink',{configurable:true,writable:true,value:unlink});}
  await fs.stat(recorderLock);
  await assert.rejects(fs.stat(path.join(root,'catalog-v1','catalog.lock')),{code:'ENOENT'});
 });
});
