import { parentPort, workerData } from 'node:worker_threads';
import { HistoryStore } from './store';
import { reconstructWorkspaceAt } from './reconstruct';
import { assertSafeRestorePath } from './pathSafety';
import { WORKSPACE_REFERENCE_MAX_FILES, WORKSPACE_REFERENCE_MAX_PATH_BYTES, WorkspaceReferenceBounds, WorkspaceReferenceResult, isWorkspaceReferenceBounds, isWorkspaceReferenceResult } from './workspaceReferenceProtocol';

interface Request {root:string;workspaceId:string;sessionId:string;sequence:number;bounds:WorkspaceReferenceBounds;}

async function read():Promise<void>{
 if(!parentPort)throw new Error('Workspace reference read requires a worker');
 try{
  const request=workerData as Request;
  if(!request||typeof request.root!=='string'||typeof request.workspaceId!=='string'||
   typeof request.sessionId!=='string'||!Number.isSafeInteger(request.sequence)||request.sequence<0||!isWorkspaceReferenceBounds(request.bounds))throw new Error('Invalid workspace reference request');
  const store=new HistoryStore(request.root,request.workspaceId,true);
  let omittedPaths:string[]=[],omissionsTruncated=false;
  const references=await reconstructWorkspaceAt(store,request.sessionId,request.sequence,{validateRestorePaths:true,
   shouldReadContent:()=>false,maxFiles:request.bounds.maxFiles??WORKSPACE_REFERENCE_MAX_FILES,
   maxSnapshotBytes:request.bounds.maxSnapshotBytes,maxEvents:request.bounds.maxEvents??100_000,requireCompleteInventory:true,
   projectSnapshotPathBytes:WORKSPACE_REFERENCE_MAX_PATH_BYTES,
   onAnchor:snapshot=>{
    const omitted=snapshot.omittedPaths??[];
    omittedPaths=omitted.filter(file=>{try{if(file.length>4096)return false;assertSafeRestorePath(file);return true;}catch{return false;}});
    omissionsTruncated=snapshot.omissionsTruncated===true||omittedPaths.length!==omitted.length;
   }});
  let bytes=0;for(const file of references.keys()){bytes+=Buffer.byteLength(file,'utf8');if(bytes>WORKSPACE_REFERENCE_MAX_PATH_BYTES)throw new Error('Workspace reference paths exceed the 16 MiB limit');}
  const result:WorkspaceReferenceResult={entries:[...references],omittedPaths,omissionsTruncated};
  if(!isWorkspaceReferenceResult(result))throw new Error('Invalid or oversized workspace reference result');
  parentPort.postMessage({ok:true,result});
 }catch(error){parentPort.postMessage({ok:false,error:error instanceof Error?error.message:String(error)});}
 finally{parentPort.close();}
}

void read();
