import * as fs from 'fs/promises';
import * as path from 'path';
import { hashContent } from './content';
import { HistoryStore } from './store';
import { InspectionConfig } from './localInspection';
import { containsLikelySecret } from './secretDetection';

export interface CheckpointRequest { sessionId:string;sequence:number;name:string; }

async function validateDirectory(root:string):Promise<void>{
 const stat=await fs.lstat(root);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Invalid history directory');
 let count=0;
 for await(const entry of await fs.opendir(root)){
  if(++count>100000||entry.isSymbolicLink())throw new Error('Unsafe history directory');
 }
}

/** Preview or create checkpoint metadata for an existing recorded position. */
export async function manageRecordedCheckpoint(config:InspectionConfig,request:CheckpointRequest,confirmation?:string):
 Promise<{sessionId:string;sequence:number;name:string;confirmation:string;checkpointId?:string}>{
 if(!request||typeof request.name!=='string')throw new Error('Invalid checkpoint request');
 const {sessionId,sequence}=request,name=request.name.trim();
 if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<2||sequence>Number.MAX_SAFE_INTEGER-1||
  !name||name.length>128||/[\u0000-\u001f\u007f]/.test(name)||containsLikelySecret(name))throw new Error('Invalid checkpoint request');
 await validateDirectory(config.directory);
 const file=path.join(config.directory,'events-'+sessionId+'.jsonl'),info=await fs.lstat(file);
 if(!info.isFile()||info.isSymbolicLink()||info.size>32*1024*1024)throw new Error('Invalid event history');
 const read=new HistoryStore(config.directory,config.workspaceId,true);
 const verify=async(store:HistoryStore)=>{
  if(!await store.getSession(sessionId))throw new Error('Session unavailable');
  const event=(await store.eventsBetween(sessionId,sequence-1,sequence,1))[0];
  if(!event||event.sequence!==sequence||event.sessionId!==sessionId||event.workspaceId!==config.workspaceId)
   throw new Error('Recorded position unavailable');
  return hashContent(JSON.stringify(['checkpoint-v1',config.workspaceId,sessionId,sequence,event.id,name]));
 };
 const expected=await verify(read),result={sessionId,sequence,name,confirmation:expected};
 if(confirmation===undefined)return result;
 if(confirmation!==expected)throw new Error('Checkpoint confirmation does not match the preview');
 const writer=new HistoryStore(config.directory,config.workspaceId);
 await writer.acquireWriterLease();
 try{
  if(await verify(writer)!==expected)throw new Error('Recorded position changed');
  const checkpoint=await writer.checkpoint(sessionId,name,sequence);
  return {...result,checkpointId:checkpoint.id};
 }finally{await writer.releaseWriterLease();}
}
