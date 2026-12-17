import { hashContent } from './content';
import { inventoryWorkspace } from './inventory';
import type { InventoryResult } from './inventory';

/** Count uncertain omissions while excluding known non-text files. */
export function verificationInventoryOmissions(inventory:Pick<InventoryResult,'omittedPaths'|'unsupportedFiles'|'omissionsTruncated'>):number{
 return Math.max(0,inventory.omittedPaths.length-inventory.unsupportedFiles)+(inventory.omissionsTruncated?1:0);
}

export const VERIFICATION_MANIFEST_LIMITS={roots:64,files:5000,bytes:64*1024*1024} as const;
export interface VerificationManifestRoot {uri:string;path?:string;patterns:string[];excludedStoragePath?:string;secretDetectionEnabled:boolean;}

/** Bound the entire workspace, including candidates rejected by text or secret checks. */
export async function collectVerificationManifest(roots:readonly VerificationManifestRoot[],
 limits:{roots:number;files:number;bytes:number}=VERIFICATION_MANIFEST_LIMITS,
 prefixFor:(uri:string)=>string=uri=>hashContent(uri).slice(0,12)):Promise<{files:Record<string,string>;complete:boolean;omitted:number}>{
 if(![limits.roots,limits.files,limits.bytes].every(n=>Number.isSafeInteger(n)&&n>0))throw new Error('Invalid verification inventory limits');
 const sorted=[...roots].sort((a,b)=>a.uri.localeCompare(b.uri));
 const files:Record<string,string>=Object.create(null) as Record<string,string>;
 let complete=sorted.length>0&&sorted.length<=limits.roots,omitted=sorted.length>limits.roots?sorted.length-limits.roots:0;
 let filesLeft=limits.files,bytesLeft=limits.bytes;
 const prefixes=new Set<string>();
 const selected=sorted.slice(0,limits.roots).map(root=>{
  const prefix=sorted.length>1?prefixFor(root.uri):'';
  if(sorted.length>1&&(!/^[a-f0-9]{12}$/.test(prefix)||prefixes.has(prefix)))throw new Error('Verification root namespace collision');
  if(prefix)prefixes.add(prefix);
  return {root,prefix};
 });
 for(const {root,prefix} of selected){
  if(!root.path||filesLeft<=0||bytesLeft<=0){complete=false;omitted++;continue;}
  let part;
  try{
   part=await inventoryWorkspace(root.path,root.patterns,{maxFiles:filesLeft,maxBytes:bytesLeft,
    excludedStoragePath:root.excludedStoragePath,includeContents:false,secretDetectionEnabled:root.secretDetectionEnabled});
  }catch{complete=false;omitted++;continue;}
  filesLeft-=part.filesInspected;bytesLeft-=part.bytesReserved;
  for(const [name,hash] of Object.entries(part.files)){
   const key=prefix?`@${prefix}/${name}`:name;
   if(Object.hasOwn(files,key))throw new Error('Verification manifest path collision');
   Object.defineProperty(files,key,{value:hash,enumerable:true,writable:true,configurable:true});
  }
  const missing=verificationInventoryOmissions(part);
  // Known binary files are outside the text manifest. Links, failed reads,
  // truncated omission lists and other uncertain omissions prevent exactness.
  complete&&=part.complete&&missing===0;omitted+=missing;
 }
 return {files,complete,omitted};
}
