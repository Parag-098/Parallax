import { MemoryEvidence } from './developmentMemory';
import { HistoryEvent } from './model';
import { HistoryStore } from './store';
import { visibleHistoricalEventIds } from './historicalVisibility';
import { containsLikelySecret } from './secretDetection';
import { checkpointMatchesEvent } from './checkpointEvidence';
import * as fs from 'fs/promises';
import * as path from 'path';
import { TaskActivityStore, TaskActivitySummary } from './taskActivity';
import { CausalResultStore, StoredCausalResult } from './causalResults';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { TerminalActivityStore, TerminalActivitySummary } from './terminalActivity';
import { DebugActivityStore, DebugObservation } from './debugActivity';

/** A report needs a visible path plan before it can be linked to a note. */
export function visibleMemoryCausalReport(report:StoredCausalResult,patterns:string[],prefixes:readonly string[],singleRoot=false):boolean{
 const visible=createHistoricalPathVisibility(patterns,prefixes);
 return !!report.unitPlan&&report.unitPlan.units.every(unit=>visible(unit.path)&&
  (prefixes.length>0||singleRoot||!/^@[a-f0-9]{12}\//i.test(unit.path))&&
  !containsLikelySecret(unit.path)&&!containsLikelySecret(unit.label));
}

/** Resolve causal references against validated reports in the current workspace. */
export function createMemoryCausalResolver(store:HistoryStore,patterns:string[],prefixes:readonly string[],cache=false,singleRoot=false){
 const reports=new CausalResultStore(store.storageDirectory,store.workspaceId);
 const pending=new Map<string,Promise<boolean>>();
 return async(e:Extract<MemoryEvidence,{kind:'causal'}>):Promise<boolean>=>{
  const read=()=>reports.get(e.reportId).then(report=>!!report&&visibleMemoryCausalReport(report,patterns,prefixes,singleRoot)).catch(()=>false);
  if(!cache||!pending.has(e.reportId)&&pending.size>=32)return read();
  let result=pending.get(e.reportId);
  if(!result){result=read();pending.set(e.reportId,result);}
  return result;
 };
}

/** Read bounded task metadata only from this workspace's regular sidecar. */
export async function workspaceMemoryTaskRuns(store:HistoryStore):Promise<TaskActivitySummary[]>{
 const root=await fs.realpath(store.storageDirectory),dir=path.join(root,'black-box'),file=path.join(dir,'task-events-v1.jsonl');
 const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 try{
  const directory=await fs.lstat(dir,{bigint:true}),before=await fs.lstat(file,{bigint:true});
  if(!directory.isDirectory()||directory.isSymbolicLink()||!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||
   before.size>4n*1024n*1024n||!same(await fs.realpath(dir),dir)||!same(await fs.realpath(file),file))return [];
  const runs=await new TaskActivityStore(dir,store.workspaceId).runs();
  const after=await fs.lstat(file,{bigint:true}),afterDir=await fs.lstat(dir,{bigint:true});
  if(after.dev!==before.dev||after.ino!==before.ino||after.size!==before.size||after.mtimeNs!==before.mtimeNs||
   after.ctimeNs!==before.ctimeNs||afterDir.dev!==directory.dev||afterDir.ino!==directory.ino)return [];
  return runs.filter(run=>run.workspaceId===store.workspaceId&&run.sessionId&&run.endedAt!==undefined&&run.outcome!=='incomplete');
 }catch{return [];}
}

/** A bounded snapshot for listing, or a fresh check for publication/navigation. */
export function createMemoryTaskResolver(store:HistoryStore,cache=false){
 let snapshot:Promise<TaskActivitySummary[]>|undefined;
 const sessions=new Map<string,Promise<boolean>>();
 return async(e:Extract<MemoryEvidence,{kind:'task'}>):Promise<boolean>=>{
  const runs=await (cache?(snapshot??=workspaceMemoryTaskRuns(store)):workspaceMemoryTaskRuns(store));
  if(!runs.some(run=>run.runId===e.runId&&run.sessionId===e.sessionId))return false;
  if(cache&&!sessions.has(e.sessionId)&&sessions.size>=20)return false;
  const session=cache?(sessions.get(e.sessionId)??store.getSession(e.sessionId).then(Boolean)):store.getSession(e.sessionId).then(Boolean);
  if(cache)sessions.set(e.sessionId,session);
  return session;
 };
}

/** Check sidecar location and identity around a bounded, validated activity read. */
async function readMemoryActivity<T>(store:HistoryStore,name:string,read:(directory:string)=>Promise<T[]>):Promise<T[]>{
 try{
  const root=await fs.realpath(store.storageDirectory),dir=path.join(root,'black-box'),file=path.join(dir,name);
  const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  const directory=await fs.lstat(dir,{bigint:true}),before=await fs.lstat(file,{bigint:true});
  if(!directory.isDirectory()||directory.isSymbolicLink()||!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||
   before.size>4n*1024n*1024n||!same(await fs.realpath(dir),dir)||!same(await fs.realpath(file),file))return [];
  const rows=await read(dir),after=await fs.lstat(file,{bigint:true}),afterDir=await fs.lstat(dir,{bigint:true});
  if(after.dev!==before.dev||after.ino!==before.ino||after.nlink!==1n||after.size!==before.size||
   after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs||afterDir.dev!==directory.dev||afterDir.ino!==directory.ino)return [];
  return rows;
 }catch{return [];}
}

export async function workspaceMemoryTerminalRuns(store:HistoryStore):Promise<TerminalActivitySummary[]>{
 const rows=await readMemoryActivity(store,'terminal-events-v1.jsonl',dir=>new TerminalActivityStore(dir,store.workspaceId).runs());
 return rows.filter(row=>row.workspaceId===store.workspaceId&&row.endedAt!==undefined&&row.outcome!=='incomplete');
}

export async function workspaceMemoryDebugObservations(store:HistoryStore):Promise<DebugObservation[]>{
 const rows=await readMemoryActivity(store,'debug-observations-v1.jsonl',dir=>new DebugActivityStore(dir,store.workspaceId).observations());
 const starts=new Map<string,DebugObservation>(),ends=new Set<string>();
 for(const row of rows){
  if(row.workspaceId!==store.workspaceId)return [];
  if(row.phase==='started'){if(starts.has(row.runId))return [];starts.set(row.runId,row);}
  else{const start=starts.get(row.runId);if(!start||ends.has(row.runId)||start.sessionId!==row.sessionId||start.observedAt>row.observedAt)return [];ends.add(row.runId);}
 }
 return rows;
}

/** Resolve activity references to a retained observation in the same history session. */
export function createMemoryActivityResolver(store:HistoryStore,cache=false){
 let terminals:Promise<TerminalActivitySummary[]>|undefined,debug:Promise<DebugObservation[]>|undefined;
 const sessions=new Map<string,ReturnType<HistoryStore['getSession']>>();
 return async(e:Extract<MemoryEvidence,{kind:'terminal'|'debug'}>):Promise<boolean>=>{
  let startedAt:number|undefined;
  if(e.kind==='terminal'){
   const rows=await (cache?(terminals??=workspaceMemoryTerminalRuns(store)):workspaceMemoryTerminalRuns(store));
   startedAt=rows.find(row=>row.runId===e.runId&&row.sessionId===e.sessionId)?.startedAt;
  }else{
   const rows=await (cache?(debug??=workspaceMemoryDebugObservations(store)):workspaceMemoryDebugObservations(store));
   if(!rows.some(row=>row.runId===e.runId&&row.sessionId===e.sessionId&&row.observationId===e.observationId))return false;
   startedAt=rows.find(row=>row.runId===e.runId&&row.sessionId===e.sessionId&&row.phase==='started')?.observedAt;
  }
  if(startedAt===undefined||cache&&!sessions.has(e.sessionId)&&sessions.size>=20)return false;
  const pending=cache?(sessions.get(e.sessionId)??store.getSession(e.sessionId)):store.getSession(e.sessionId);
  if(cache)sessions.set(e.sessionId,pending);
  const session=await pending;
  return !!session&&session.workspaceId===store.workspaceId&&startedAt>=session.startedAt&&
   (session.endedAt===undefined||startedAt<=session.endedAt);
 };
}

export function memoryEventKindEligible(event:HistoryEvent):boolean{
 return event.kind==='checkpoint'||!!event.path&&['create','modify','save','delete','rename'].includes(event.kind);
}

export function memoryEventKey(e:Extract<MemoryEvidence,{kind:'event'}>):string{
 const key:unknown[]=[e.sessionId,e.sequence,e.eventId];
 if(e.file)key.push('file',e.file.path,e.file.contentHash);
 if(e.checkpointId)key.push('checkpoint',e.checkpointId);
 return JSON.stringify(key);
}

/** Establish original visible lineage once per session before exposing event-linked notes. */
export async function visibleMemoryEventKeys(store:HistoryStore,evidence:readonly MemoryEvidence[],patterns:string[],
 prefixes:string[],cancelled:()=>boolean=()=>false,singleRoot=false):Promise<Set<string>>{
 if(evidence.length>500)throw new Error('Memory evidence exceeds its limit');
 const requests=new Map<string,Map<number,Set<string>>>(),result=new Set<string>();
 for(const e of evidence){
  if(cancelled())throw new Error('Memory evidence review cancelled');
  if(e.kind!=='event'||e.sequence<3||e.sequence>5000)continue;
  const group=requests.get(e.sessionId)??new Map<number,Set<string>>(),ids=group.get(e.sequence)??new Set<string>();
  ids.add(e.eventId);group.set(e.sequence,ids);requests.set(e.sessionId,group);
 }
 let remaining=5000,sessions=0,contentBudget=32*1024*1024;
 const contentChecks=new Map<string,boolean>();
 for(const [sessionId,requested] of requests){
  if(cancelled())throw new Error('Memory evidence review cancelled');
  const through=Math.max(...requested.keys());
  if(++sessions>20||through>remaining)continue;
  remaining-=through;
  try{
   const prefix:HistoryEvent[]=await store.eventsBetween(sessionId,0,through,5000);
   if(prefix[0]?.kind!=='session-start'||prefix[1]?.kind!=='workspace-baseline'||
    prefix.some((event,index)=>event.sequence!==index+1||event.workspaceId!==store.workspaceId||event.sessionId!==sessionId)||
    new Set(prefix.map(event=>event.id)).size!==prefix.length)continue;
   const permitted=new Set<string>();
   for(const event of prefix)if(memoryEventKindEligible(event)&&event.kind==='checkpoint'&&requested.get(event.sequence)?.has(event.id))permitted.add(event.id);
   const events=prefix.filter(event=>
    event.workspaceId===store.workspaceId&&event.sessionId===sessionId&&!!event.path&&
    memoryEventKindEligible(event)&&event.kind!=='checkpoint'&&requested.get(event.sequence)?.has(event.id));
   const visible=await visibleHistoricalEventIds(store,sessionId,events,patterns,prefixes,cancelled,prefix,
    undefined,undefined,undefined,singleRoot?()=>true:undefined);
   for(const id of visible)permitted.add(id);
   const byId=new Map(prefix.map(event=>[event.id,event]));
   const checkpoints=new Map<string,Awaited<ReturnType<HistoryStore['getCheckpoint']>>>();
   const getCheckpoint=async(id:string)=>{
    if(!checkpoints.has(id))checkpoints.set(id,await store.getCheckpoint(id));
    return checkpoints.get(id);
   };
   for(const e of evidence){
    if(cancelled())throw new Error('Memory evidence review cancelled');
    if(e.kind!=='event'||e.sessionId!==sessionId||!permitted.has(e.eventId))continue;
    const event=byId.get(e.eventId);if(!event||event.sequence!==e.sequence)continue;
    if(event.kind==='checkpoint'&&event.metadata?.checkpointId!==undefined){
     const checkpoint=await getCheckpoint(event.metadata.checkpointId);
     if(!checkpoint||!checkpointMatchesEvent(checkpoint,event))continue;
    }
    if(e.file){
     if(!['create','modify','save'].includes(event.kind)||event.path!==e.file.path||event.contentHash!==e.file.contentHash)continue;
     let valid=contentChecks.get(e.file.contentHash);
     if(valid===undefined){
      if(contentBudget<1)continue;
      try{
       const content=await store.getContentBounded(e.file.contentHash,Math.min(2*1024*1024,contentBudget));
       if('tooLarge' in content){contentBudget=Math.max(0,contentBudget-content.byteLength);valid=false;}
       else{contentBudget-=content.byteLength;valid=!containsLikelySecret(content.text);}
      }catch{valid=false;}
      contentChecks.set(e.file.contentHash,valid);
     }
     if(!valid)continue;
    }
    if(e.checkpointId){
     if(event.kind!=='checkpoint')continue;
     const checkpoint=await getCheckpoint(e.checkpointId);
     if(!checkpoint||!checkpointMatchesEvent(checkpoint,event))continue;
    }
    result.add(memoryEventKey(e));
   }
  }catch{if(cancelled())throw new Error('Memory evidence review cancelled');}
 }
 return result;
}
