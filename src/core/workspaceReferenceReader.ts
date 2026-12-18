import * as path from 'path';
import { Worker } from 'node:worker_threads';
import { HistoryStore } from './store';
import { WORKSPACE_REFERENCE_TIMEOUT_MS, WorkspaceReferenceResult, isWorkspaceReferenceResult } from './workspaceReferenceProtocol';

export class WorkspaceReferenceCancelledError extends Error {
 constructor(){super('Workspace reconstruction was cancelled');this.name='WorkspaceReferenceCancelledError';}
}

/** A single cancellable read-only worker for interactive workspace restore previews. */
export class WorkspaceReferenceReader {
 private active?:{cancel:()=>void};
 private disposed=false;

 read(store:HistoryStore,sessionId:string,sequence:number,isCancelled:()=>boolean=()=>false):Promise<WorkspaceReferenceResult>{
  if(this.disposed||isCancelled())return Promise.reject(new WorkspaceReferenceCancelledError());
  if(this.active)return Promise.reject(new Error('A workspace reconstruction is already running'));
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<0)
   return Promise.reject(new Error('Invalid workspace reconstruction request'));
  return new Promise((resolve,reject)=>{
   const worker=new Worker(path.join(__dirname,'workspaceReferenceWorker.js'),{workerData:{root:store.storageDirectory,
    workspaceId:store.workspaceId,sessionId,sequence},resourceLimits:{maxOldGenerationSizeMb:1536}});
   let finishing=false;
   const finish=(error?:Error,result?:WorkspaceReferenceResult)=>{
    if(finishing)return;finishing=true;clearInterval(poll);clearTimeout(timeout);
    void worker.terminate().catch(()=>undefined).then(()=>{
     this.active=undefined;
     if(error)reject(error);else if(this.disposed||isCancelled())reject(new WorkspaceReferenceCancelledError());
     else if(result)resolve(result);else reject(new Error('Workspace reconstruction returned no result'));
    });
   };
   const cancel=()=>finish(new WorkspaceReferenceCancelledError());
   const poll=setInterval(()=>{if(isCancelled())cancel();},25);
   const timeout=setTimeout(()=>finish(new Error('Workspace reconstruction exceeded the 120-second limit')),WORKSPACE_REFERENCE_TIMEOUT_MS);
   this.active={cancel};
   worker.once('message',(value:unknown)=>{
    if(!value||typeof value!=='object'){finish(new Error('Invalid workspace reconstruction response'));return;}
    const response=value as {ok?:unknown;result?:unknown;error?:unknown};
    if(response.ok===false&&typeof response.error==='string')finish(new Error(response.error));
    else if(response.ok===true&&isWorkspaceReferenceResult(response.result))finish(undefined,response.result);
    else finish(new Error('Invalid workspace reconstruction response'));
   });
   worker.once('error',error=>finish(error));
   worker.once('exit',code=>{if(!finishing)finish(new Error(`Workspace reconstruction worker exited without a result (code ${code})`));});
  });
 }

 dispose():void{this.disposed=true;this.active?.cancel();}
}
