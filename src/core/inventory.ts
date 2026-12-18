import * as fs from 'fs/promises';
import * as path from 'path';
import { decodeUtf8Text, hashContent, isSupportedText } from './content';
import { isExcluded } from './excludes';
import { containsLikelySecret } from './secretDetection';
import { readBoundedWorkspaceFile, workspaceFileMetadata, WorkspaceFileMetadata } from './boundedWorkspaceFile';

export interface InventoryResult { files:Record<string,string>; contents:Record<string,string>; omittedPaths:string[]; omissionsTruncated:boolean; complete:boolean; filesRead:number; bytesRead:number; filesInspected:number; bytesReserved:number; unsupportedFiles:number; }
type Candidate = WorkspaceFileMetadata;
const FILE_WORKERS=16;
const READ_WORKERS=8;

/** Capture a bounded eligible-text baseline. Enumeration stays ordered; bounded workers read independent files. */
export async function inventoryWorkspace(rootPath:string,patterns:string[],options:{maxFiles?:number;maxBytes?:number;excludedStoragePath?:string;includeContents?:boolean;secretDetectionEnabled?:boolean;isCancelled?:()=>boolean}={}):Promise<InventoryResult>{
 const root=await fs.realpath(rootPath),maxFiles=options.maxFiles??5000,maxBytes=options.maxBytes??64*1024*1024,candidates:string[]=[],files:Record<string,string>={},contents:Record<string,string>={},omittedPaths:string[]=[];
 let complete=true,omissionsTruncated=false,entriesVisited=0,filesRead=0,bytesRead=0,unsupportedFiles=0;
 if(!Number.isSafeInteger(maxFiles)||maxFiles<1||!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new Error('Inventory limits must be positive safe integers');
 const check=()=>{if(options.isCancelled?.())throw new InventoryCancelledError();};
 check();
 const excludedStorage=options.excludedStoragePath?await fs.realpath(options.excludedStoragePath).catch(()=>path.resolve(options.excludedStoragePath!)):undefined;
 const omit=(relative:string):void=>{if(omittedPaths.length<500)omittedPaths.push(relative);else omissionsTruncated=true;};
 const walk=async(directory:string):Promise<void>=>{
  check();
  try{const realDirectory=await fs.realpath(directory);if(!inside(root,realDirectory)){complete=false;return;}
  const entries=await fs.opendir(directory,{bufferSize:32});
  for await(const entry of entries){
   check();
   entriesVisited++;if(entriesVisited>50000){complete=false;omissionsTruncated=true;return;}
   const absolute=path.join(directory,entry.name),relative=path.relative(root,absolute).split(path.sep).join('/');
   if(isExcluded(relative,patterns)||excludedStorage&&inside(excludedStorage,absolute))continue;
   if(entry.isSymbolicLink()){complete=false;omit(relative);continue;}
   if(entry.isDirectory()){
    try{const real=await fs.realpath(absolute);if(!inside(root,real)){complete=false;omit(relative);continue;}}catch{complete=false;omit(relative);continue;}
    await walk(absolute);if(entriesVisited>50000)return;continue;
   }
   if(entry.isFile())candidates.push(relative);
  }}catch(error){if(error instanceof InventoryCancelledError)throw error;complete=false;}
 };
 await walk(root);candidates.sort((a,b)=>a.localeCompare(b));
 if(candidates.length>maxFiles){complete=false;omissionsTruncated=true;candidates.length=maxFiles;}

 const inspected=await mapConcurrent(candidates,FILE_WORKERS,async relative=>{
  check();
  try{
   return await workspaceFileMetadata(root,relative);
  }catch{complete=false;omit(relative);return undefined;}
 });

 // Allocate the shared byte budget in stable path order before any content reads begin.
 const admitted:Candidate[]=[];let reservedBytes=0;
 for(const candidate of inspected){
  if(!candidate)continue;
  if(candidate.size>10n*1024n*1024n||candidate.size>BigInt(maxBytes-reservedBytes)){complete=false;omit(candidate.relative);continue;}
  reservedBytes+=Number(candidate.size);admitted.push(candidate);
 }
 await mapConcurrent(admitted,READ_WORKERS,async candidate=>{
  check();
  try{
   const bytes=await readBoundedWorkspaceFile(root,candidate.relative,Number(candidate.size),candidate);
   check();
   if(!isSupportedText(bytes!)){unsupportedFiles++;omit(candidate.relative);return;}
   const text=decodeUtf8Text(bytes!);if(options.secretDetectionEnabled!==false&&containsLikelySecret(text)){complete=false;omissionsTruncated=true;return;}
   Object.defineProperty(files,candidate.relative,{value:hashContent(text),enumerable:true,writable:true,configurable:true});
   if(options.includeContents!==false)Object.defineProperty(contents,candidate.relative,{value:text,enumerable:true,writable:true,configurable:true});
   filesRead++;bytesRead+=bytes!.length;
  }catch(error){if(error instanceof InventoryCancelledError)throw error;complete=false;omit(candidate.relative);}
 });
 check();
 return{files,contents,omittedPaths,omissionsTruncated,complete,filesRead,bytesRead,filesInspected:candidates.length,bytesReserved:reservedBytes,unsupportedFiles};
}

export class InventoryCancelledError extends Error {
 constructor(){super('Workspace inventory cancelled');this.name='InventoryCancelledError';}
}

async function mapConcurrent<T,R>(items:readonly T[],concurrency:number,work:(item:T)=>Promise<R>):Promise<R[]>{
 const results=new Array<R>(items.length);let next=0;
 await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{while(true){const index=next++;if(index>=items.length)return;results[index]=await work(items[index]!);}}));
 return results;
}
function inside(parent:string,candidate:string):boolean{const rel=path.relative(parent,candidate);return rel===''||(!rel.startsWith(`..${path.sep}`)&&rel!=='..'&&!path.isAbsolute(rel));}
