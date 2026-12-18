import { assertSafeRestorePath } from './pathSafety';

export const WORKSPACE_REFERENCE_MAX_FILES=100_000;
export const WORKSPACE_REFERENCE_MAX_PATH_BYTES=16*1024*1024;
export const WORKSPACE_REFERENCE_TIMEOUT_MS=120_000;

export interface WorkspaceReferenceResult {
 entries:[string,string][];
 omittedPaths:string[];
 omissionsTruncated:boolean;
}

/** Validate the bounded worker response before using it in a restore preview. */
export function isWorkspaceReferenceResult(value:unknown):value is WorkspaceReferenceResult{
 if(!value||typeof value!=='object')return false;
 const result=value as Partial<WorkspaceReferenceResult>;
 if(!Array.isArray(result.entries)||result.entries.length>WORKSPACE_REFERENCE_MAX_FILES||
  !Array.isArray(result.omittedPaths)||result.omittedPaths.length>500||typeof result.omissionsTruncated!=='boolean')return false;
 let bytes=0;const seen=new Set<string>();
 try{
  for(const entry of result.entries){
   if(!Array.isArray(entry)||entry.length!==2||typeof entry[0]!=='string'||entry[0].length>4096||
    typeof entry[1]!=='string'||!/^[a-f0-9]{64}$/.test(entry[1])||seen.has(entry[0]))return false;
   assertSafeRestorePath(entry[0]);seen.add(entry[0]);bytes+=Buffer.byteLength(entry[0],'utf8');
   if(bytes>WORKSPACE_REFERENCE_MAX_PATH_BYTES)return false;
  }
  for(const file of result.omittedPaths){if(typeof file!=='string'||file.length>4096)return false;assertSafeRestorePath(file);}
 }catch{return false;}
 return true;
}
