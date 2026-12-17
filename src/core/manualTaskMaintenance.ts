import * as fs from 'fs/promises';
import type { Checkpoint, HistoryEvent } from './model';
import { checkpointMatchesEvent } from './checkpointEvidence';
import { ManualAgentTask, ManualTaskEnd, ManualTaskPoint, validateManualTaskRecord } from './manualAgentTasks';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

const UUID='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const NAME=new RegExp('^('+UUID+')\\.(start|end)\\.json$');
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export interface ManualTaskMaintenanceRow {task:ManualAgentTask;end?:ManualTaskEnd;}

/** Read every immutable record. Unknown entries and incomplete publications block maintenance. */
export async function inspectManualTaskRecords(directory:string,workspaceId:string,
 read:(name:string)=>Promise<Buffer>,ownsLock:boolean):Promise<ManualTaskMaintenanceRow[]>{
 const info=await fs.lstat(directory,{bigint:true});assertStableStorageIdentity(info);
 if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(directory),directory))throw new Error('Unsafe manual task directory');
 const starts=new Map<string,ManualAgentTask>(),ends=new Map<string,ManualTaskEnd>();let count=0;
 for await(const entry of await fs.opendir(directory)){
  if(++count>1001)throw new Error('Manual task storage exceeds its limit');
  if(entry.name==='.write-lock'&&ownsLock)continue;
  const match=NAME.exec(entry.name);if(!match||!entry.isFile())throw new Error('Unsupported manual task entry or active writer');
  const bytes=await read(entry.name),text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value:unknown=JSON.parse(text);
  const end=match[2]==='end';validateManualTaskRecord(value,workspaceId,end);
  if(value.id!==match[1]||JSON.stringify(value)!==text)throw new Error('Invalid manual task identity or encoding');
  if(end)ends.set(value.id,value as ManualTaskEnd);else starts.set(value.id,value as ManualAgentTask);
 }
 const after=await fs.lstat(directory,{bigint:true});
 if(!after.isDirectory()||after.isSymbolicLink()||!sameStableStorageIdentity(info,after))throw new Error('Manual task directory changed');
 if(starts.size>500||[...ends.keys()].some(id=>!starts.has(id)))throw new Error('Unmatched manual task end');
 return [...starts.values()].map(task=>{
  const end=ends.get(task.id);
  if(end&&(end.endedAt<task.startedAt||end.end.sessionId===task.start.sessionId&&end.end.sequence<task.start.sequence))
   throw new Error('Invalid manual task interval');
  return {task,...(end?{end}:{})};
 });
}

/** Check the exact checkpoint and its recorded event for every task boundary. */
export function assertManualTaskHistory(rows:readonly ManualTaskMaintenanceRow[],
 checkpoints:ReadonlyMap<string,Checkpoint>,events:ReadonlyMap<string,HistoryEvent>):void{
 const used=new Set<string>();
 const check=(point:ManualTaskPoint,name:string,workspaceId:string)=>{
  if(used.has(point.checkpointId))throw new Error('Duplicate manual task checkpoint');
  used.add(point.checkpointId);
  const checkpoint=checkpoints.get(point.checkpointId),event=events.get(point.checkpointId);
  if(!checkpoint||!event||checkpoint.workspaceId!==workspaceId||checkpoint.sessionId!==point.sessionId||
   checkpoint.sequence!==point.sequence||checkpoint.name!==name||event.sequence!==point.sequence+1||event.metadata?.checkpointId!==checkpoint.id||
   !checkpointMatchesEvent(checkpoint,event))throw new Error('Unlinked manual task checkpoint');
 };
 for(const {task,end} of rows){
  check(task.start,'Before manual agent task',task.workspaceId);
  if(end)check(end.end,'After manual agent task',task.workspaceId);
 }
}
