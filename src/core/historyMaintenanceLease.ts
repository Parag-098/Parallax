import * as fs from 'fs/promises';
import * as path from 'path';
import { HistoryStore } from './store';
import { assertStableStorageIdentity } from './storageIdentity';
import { runWithCleanup } from './runWithCleanup';

/** A scoped writer lease shared with recording, checkpoint and archive operations.
 * Call check between bounded batches and immediately before any commit. This lease
 * does not coordinate independent sidecar writers or span separate legacy writes.
 */
export async function withExclusiveHistoryMaintenance<T>(root:string,workspaceId:string,
 action:(check:()=>Promise<void>,store:HistoryStore)=>Promise<T>,isCancelled:()=>boolean=()=>false,
 recoverPendingMerge=false,recoverPendingDeletion=false,strictCleanup=false):Promise<T>{
 if(!path.isAbsolute(root)||!workspaceId||workspaceId.length>256)throw new Error('Invalid history maintenance location');
 const info=await fs.lstat(root,{bigint:true});
 assertStableStorageIdentity(info);
 if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid history maintenance location');
 const canonical=await fs.realpath(root),same=(left:string,right:string)=>process.platform==='win32'?
  left.toLowerCase()===right.toLowerCase():left===right;
 if(!same(canonical,path.resolve(root)))throw new Error('History maintenance location contains a link');
 const cancelled=()=>{if(isCancelled())throw new Error('History maintenance cancelled');};
 cancelled();
 if(recoverPendingMerge&&recoverPendingDeletion)throw new Error('Conflicting history recovery modes');
 const store=recoverPendingDeletion?HistoryStore.forDeletionRecovery(root,workspaceId):
  recoverPendingMerge?HistoryStore.forMergeRecovery(root,workspaceId):new HistoryStore(root,workspaceId);
 await store.acquireWriterLease();
 return runWithCleanup(async()=>{
  const check=async()=>{
   cancelled();await store.assertWriterLease();
   const current=await fs.lstat(root,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==info.dev||current.ino!==info.ino||
    !same(await fs.realpath(root),canonical))throw new Error('History maintenance location changed');
  };
  await check();const result=await action(check,store);await check();return result;
 },async failure=>{
  try{await store.releaseWriterLease(strictCleanup);}
  catch(error){
   if(failure)throw new AggregateError([failure.error,error],String(error)+' Original error: '+String(failure.error));
   throw error;
  }
 });
}
