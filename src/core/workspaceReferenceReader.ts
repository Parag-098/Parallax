import * as path from 'path';
import { Worker } from 'node:worker_threads';
import { HistoryStore } from './store';
import { WORKSPACE_REFERENCE_TIMEOUT_MS, WorkspaceReferenceBounds, WorkspaceReferenceResult, isWorkspaceReferenceBounds, validateWorkspaceReferenceResult } from './workspaceReferenceProtocol';

export class WorkspaceReferenceCancelledError extends Error {
 constructor(){super('Workspace reconstruction was cancelled');this.name='WorkspaceReferenceCancelledError';}
}

interface ReferenceJob {
 root:string;workspaceId:string;sessionId:string;sequence:number;bounds:WorkspaceReferenceBounds;
 isCancelled:()=>boolean;deadline:number;poll:NodeJS.Timeout;
 resolve:(value:WorkspaceReferenceResult)=>void;reject:(error:Error)=>void;
}

/** Serializes cancellable read-only workspace requests with a bounded queue. */
export class WorkspaceReferenceReader {
 private readonly queue:ReferenceJob[]=[];
 private active?:{job:ReferenceJob;cancel:(error:Error)=>void};
 private disposed=false;

 read(store:HistoryStore,sessionId:string,sequence:number,isCancelled:()=>boolean=()=>false,bounds:WorkspaceReferenceBounds={}):Promise<WorkspaceReferenceResult>{
  if(this.disposed||isCancelled())return Promise.reject(new WorkspaceReferenceCancelledError());
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<0||!isWorkspaceReferenceBounds(bounds))
   return Promise.reject(new Error('Invalid workspace reconstruction request'));
  if(this.queue.length+(this.active?1:0)>=8)return Promise.reject(new Error('Too many workspace reconstructions are pending'));
  return new Promise((resolve,reject)=>{
   const job:ReferenceJob={root:store.storageDirectory,workspaceId:store.workspaceId,sessionId,sequence,bounds,isCancelled,
    deadline:Date.now()+WORKSPACE_REFERENCE_TIMEOUT_MS,resolve,reject,poll:setInterval(()=>this.check(job),25)};
   this.queue.push(job);this.startNext();
  });
 }

 private check(job:ReferenceJob):void{
  if(this.disposed||job.isCancelled())this.cancel(job,new WorkspaceReferenceCancelledError());
  else if(Date.now()>=job.deadline)this.cancel(job,new Error('Workspace reconstruction exceeded the 120-second limit'));
 }
 private cancel(job:ReferenceJob,error:Error):void{
  if(this.active?.job===job){this.active.cancel(error);return;}
  const index=this.queue.indexOf(job);if(index<0)return;
  this.queue.splice(index,1);clearInterval(job.poll);job.reject(error);
 }
 private startNext():void{
  if(this.active||this.disposed)return;
  const job=this.queue.shift();if(!job)return;
  if(job.isCancelled()||Date.now()>=job.deadline){
   clearInterval(job.poll);job.reject(job.isCancelled()?new WorkspaceReferenceCancelledError():new Error('Workspace reconstruction exceeded the 120-second limit'));
   this.startNext();return;
  }
  let worker:Worker;
  try{worker=new Worker(path.join(__dirname,'workspaceReferenceWorker.js'),{workerData:{root:job.root,
   workspaceId:job.workspaceId,sessionId:job.sessionId,sequence:job.sequence,bounds:job.bounds},resourceLimits:{maxOldGenerationSizeMb:1536}});}
  catch(error){clearInterval(job.poll);job.reject(error instanceof Error?error:new Error(String(error)));this.startNext();return;}
  let finishing=false,received=false;
  const finish=(error?:Error,result?:WorkspaceReferenceResult)=>{
   if(finishing)return;finishing=true;clearInterval(job.poll);
   void worker.terminate().catch(()=>undefined).then(()=>{
    this.active=undefined;
    if(error)job.reject(error);else if(this.disposed||job.isCancelled())job.reject(new WorkspaceReferenceCancelledError());
    else if(Date.now()>=job.deadline)job.reject(new Error('Workspace reconstruction exceeded the 120-second limit'));
    else if(result)job.resolve(result);else job.reject(new Error('Workspace reconstruction returned no result'));
    this.startNext();
   });
  };
  this.active={job,cancel:error=>finish(error)};
  worker.once('message',(value:unknown)=>{
   received=true;
   if(!value||typeof value!=='object'){finish(new Error('Invalid workspace reconstruction response'));return;}
   const response=value as {ok?:unknown;result?:unknown;error?:unknown};
   if(response.ok===false&&typeof response.error==='string')finish(new Error(response.error));
   else if(response.ok===true){
    void validateWorkspaceReferenceResult(response.result,()=>finishing||this.disposed||job.isCancelled()).then(valid=>{
     if(finishing)return;
     if(job.isCancelled()||this.disposed)finish(new WorkspaceReferenceCancelledError());
     else if(valid)finish(undefined,response.result as WorkspaceReferenceResult);
     else finish(new Error('Invalid workspace reconstruction response'));
    }).catch(error=>finish(error instanceof Error?error:new Error(String(error))));
   }else finish(new Error('Invalid workspace reconstruction response'));
  });
  worker.once('error',error=>finish(error));
  worker.once('exit',code=>{if(!finishing&&!received)finish(new Error('Workspace reconstruction worker exited without a result (code '+code+')'));});
 }

 dispose():void{
  this.disposed=true;
  for(const job of [...this.queue])this.cancel(job,new WorkspaceReferenceCancelledError());
  this.active?.cancel(new WorkspaceReferenceCancelledError());
 }
}
