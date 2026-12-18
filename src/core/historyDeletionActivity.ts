import { inspectHistoryArchive } from './historyArchive';
import type { InspectionConfig } from './localInspection';
import type { Session } from './model';
import { readCompactionFile } from './storageCompaction';
import { summarizeTaskActivity, TaskActivityEntry, validateTaskActivityEntry } from './taskActivity';
import { summarizeTerminalActivity, TerminalActivityEntry, validateTerminalActivityEntry } from './terminalActivity';
import { DebugObservation, validateDebugObservation } from './debugActivity';
import type { MemoryEvidence } from './developmentMemory';

export function activityMemoryKey(e:Extract<MemoryEvidence,{kind:'task'|'terminal'|'debug'}>):string{
 return JSON.stringify([e.kind,e.sessionId,e.runId,...(e.kind==='debug'?[e.observationId]:[])]);
}

export const DELETION_ACTIVITY_FILES=['black-box/task-events-v1.jsonl','black-box/terminal-events-v1.jsonl',
 'black-box/debug-observations-v1.jsonl'] as const;
export const isDeletionActivityFile=(name:string)=>DELETION_ACTIVITY_FILES.some(file=>file===name);

function parse<T>(bytes:Buffer,validate:(value:unknown)=>asserts value is T):T[]{
 if(bytes.length>4*1024*1024)throw new Error('Activity sidecar exceeds its limit');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(text&&!text.endsWith('\n'))throw new Error('Incomplete activity sidecar');
 const lines=text?text.slice(0,-1).split('\n'):[];
 if(lines.length>1000)throw new Error('Activity sidecar exceeds its record limit');
 return lines.map(line=>{
  if(!line||Buffer.byteLength(line)>4096)throw new Error('Invalid activity sidecar row');
  const value:unknown=JSON.parse(line);validate(value);
  if(JSON.stringify(value)!==line)throw new Error('Noncanonical activity sidecar');
  return value;
 });
}
const render=(rows:unknown[])=>Buffer.from(rows.map(row=>JSON.stringify(row)+'\n').join(''));

/** Only explicit session links authorize removal. Unlinked task runs remain intact. */
export async function planDeletionActivity(files:ReadonlyMap<string,Buffer>,archiveBytes:Buffer,config:InspectionConfig){
 const taskRunIds:string[]=[],terminalRunIds:string[]=[],debugObservationIds:string[]=[];
 const after=new Map<string,Buffer>(),memoryLinks=new Set<string>();
 for(const name of files.keys())if(!isDeletionActivityFile(name))throw new Error('Unsupported activity sidecar');
 if(!files.size)return {taskRunIds,terminalRunIds,debugObservationIds,after,memoryLinks};
 const archive=inspectHistoryArchive(archiveBytes,config,config.workspaceId).archive;
 const selected=new Set(archive.sessions.map(item=>item.session.id));
 const sessions=new Map(archive.sessions.map(item=>[item.session.id,item.session]));
 const checkSession=async(id:string,at:number,completion=false)=>{
  if(!/^[\w-]{1,128}$/.test(id))throw new Error('Invalid activity session link');
  let session=sessions.get(id);
  if(!session){
   let bytes:Buffer;
   try{bytes=await readCompactionFile(config.directory,'session-'+id+'.json',4096);}
   catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('Activity has no matching session');throw error;}
   const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid activity session');
   session=value as Session;
   if(session.id!==id||session.workspaceId!==config.workspaceId||!Number.isSafeInteger(session.startedAt)||session.startedAt<0||
    session.startedAt>8_640_000_000_000_000||session.endedAt!==undefined&&(!Number.isSafeInteger(session.endedAt)||session.endedAt<session.startedAt))
    throw new Error('Invalid activity session');
   sessions.set(id,session);
  }
  if(at<session.startedAt||!completion&&session.endedAt!==undefined&&at>session.endedAt)throw new Error('Activity lies outside its session');
 };
 for(const [name,bytes] of files){
  let kept:unknown[]=[],removed=0;
  if(name===DELETION_ACTIVITY_FILES[0]){
   const rows=parse<TaskActivityEntry>(bytes,validateTaskActivityEntry);
   const runs=summarizeTaskActivity(rows);
   for(const run of runs){
    if(run.workspaceId!==config.workspaceId)throw new Error('Foreign task activity');
    if(run.sessionId){await checkSession(run.sessionId,run.startedAt);if(run.endedAt!==undefined)await checkSession(run.sessionId,run.endedAt,true);}
   }
   const chosen=new Set(runs.filter(run=>run.sessionId&&selected.has(run.sessionId)).map(run=>run.runId));
   for(const run of runs)if(run.sessionId&&chosen.has(run.runId)&&run.endedAt!==undefined)
    memoryLinks.add(activityMemoryKey({kind:'task',sessionId:run.sessionId,runId:run.runId}));
   taskRunIds.push(...chosen);kept=rows.filter(row=>!chosen.has(row.runId));removed=rows.length-kept.length;
  }else if(name===DELETION_ACTIVITY_FILES[1]){
   const rows=parse<TerminalActivityEntry>(bytes,validateTerminalActivityEntry);
   const started=new Set<string>();
   for(const row of rows){
    if(row.kind==='started')started.add(row.runId);
    else if(!started.has(row.runId))throw new Error('Terminal completion precedes its start');
   }
   const runs=summarizeTerminalActivity(rows);
   for(const run of runs){
    if(run.workspaceId!==config.workspaceId)throw new Error('Foreign terminal activity');
    await checkSession(run.sessionId,run.startedAt);if(run.endedAt!==undefined)await checkSession(run.sessionId,run.endedAt,true);
   }
   const chosen=new Set(runs.filter(run=>selected.has(run.sessionId)).map(run=>run.runId));
   for(const run of runs)if(chosen.has(run.runId)&&run.endedAt!==undefined)
    memoryLinks.add(activityMemoryKey({kind:'terminal',sessionId:run.sessionId,runId:run.runId}));
   terminalRunIds.push(...chosen);kept=rows.filter(row=>!chosen.has(row.runId));removed=rows.length-kept.length;
  }else{
   const rows=parse<DebugObservation>(bytes,validateDebugObservation);
   const ids=new Set<string>(),runs=new Map<string,{session:string;started?:number;terminated?:number}>();
   for(const row of rows){
    if(row.workspaceId!==config.workspaceId||ids.has(row.observationId))throw new Error('Invalid debug activity identity');
    ids.add(row.observationId);await checkSession(row.sessionId,row.observedAt,row.phase==='terminated');
    const run=runs.get(row.runId)??{session:row.sessionId};
    if(run.session!==row.sessionId||run[row.phase]!==undefined)
     throw new Error('Ambiguous debug activity run');
    run[row.phase]=row.observedAt;runs.set(row.runId,run);
   }
   for(const run of runs.values())if(run.started===undefined||run.terminated!==undefined&&run.terminated<run.started)
    throw new Error('Incomplete debug activity linkage');
   const chosen=rows.filter(row=>selected.has(row.sessionId));
   for(const row of chosen)memoryLinks.add(activityMemoryKey({kind:'debug',sessionId:row.sessionId,runId:row.runId,observationId:row.observationId}));
   debugObservationIds.push(...chosen.map(row=>row.observationId));kept=rows.filter(row=>!selected.has(row.sessionId));removed=chosen.length;
  }
  if(removed)after.set(name,render(kept));
 }
 return {taskRunIds:taskRunIds.sort(),terminalRunIds:terminalRunIds.sort(),debugObservationIds:debugObservationIds.sort(),after,memoryLinks};
}
