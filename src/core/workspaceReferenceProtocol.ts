import { assertSafeRestorePath } from './pathSafety';

export const WORKSPACE_REFERENCE_MAX_FILES=100_000;
export const WORKSPACE_REFERENCE_MAX_PATH_BYTES=16*1024*1024;
export const WORKSPACE_REFERENCE_TIMEOUT_MS=120_000;

export interface WorkspaceReferenceBounds {maxFiles?:number;maxSnapshotBytes?:number;maxEvents?:number;}
export function isWorkspaceReferenceBounds(value:unknown):value is WorkspaceReferenceBounds{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const bounds=value as WorkspaceReferenceBounds;
 return (bounds.maxFiles===undefined||Number.isSafeInteger(bounds.maxFiles)&&bounds.maxFiles>0&&bounds.maxFiles<=WORKSPACE_REFERENCE_MAX_FILES)&&
  (bounds.maxSnapshotBytes===undefined||Number.isSafeInteger(bounds.maxSnapshotBytes)&&bounds.maxSnapshotBytes>0&&bounds.maxSnapshotBytes<=256*1024*1024)&&
  (bounds.maxEvents===undefined||Number.isSafeInteger(bounds.maxEvents)&&bounds.maxEvents>0&&bounds.maxEvents<=100_000);
}

export interface WorkspaceReferenceResult {
 entries:[string,string][];
 omittedPaths:string[];
 omissionsTruncated:boolean;
}

function* validateReferenceResult(value:unknown):Generator<void,boolean>{
 if(!value||typeof value!=='object')return false;
 const result=value as Partial<WorkspaceReferenceResult>;
 if(!Array.isArray(result.entries)||result.entries.length>WORKSPACE_REFERENCE_MAX_FILES||
  !Array.isArray(result.omittedPaths)||result.omittedPaths.length>500||typeof result.omissionsTruncated!=='boolean')return false;
 let bytes=0,count=0;const seen=new Set<string>();
 try{
  for(const entry of result.entries){
   if(!Array.isArray(entry)||entry.length!==2||typeof entry[0]!=='string'||entry[0].length>4096||
    typeof entry[1]!=='string'||!/^[a-f0-9]{64}$/.test(entry[1])||seen.has(entry[0]))return false;
   assertSafeRestorePath(entry[0]);seen.add(entry[0]);bytes+=Buffer.byteLength(entry[0],'utf8');
   if(bytes>WORKSPACE_REFERENCE_MAX_PATH_BYTES)return false;
   if(++count%1024===0)yield;
  }
  for(const file of result.omittedPaths){if(typeof file!=='string'||file.length>4096)return false;assertSafeRestorePath(file);}
 }catch{return false;}
 return true;
}

/** Synchronous validation for the worker. */
export function isWorkspaceReferenceResult(value:unknown):value is WorkspaceReferenceResult{
 const validation=validateReferenceResult(value);let step=validation.next();
 while(!step.done)step=validation.next();return step.value;
}

/** Yield between chunks so large responses do not block the extension host. */
export async function validateWorkspaceReferenceResult(value:unknown,isCancelled:()=>boolean):Promise<boolean>{
 const validation=validateReferenceResult(value);let step=validation.next();
 while(!step.done){
  if(isCancelled())return false;
  await new Promise<void>(resolve=>setImmediate(resolve));step=validation.next();
 }
 return !isCancelled()&&step.value;
}
