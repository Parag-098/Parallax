import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { CausalMaterializationError } from './causalRewind';
import { hashContent } from './content';
import { LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER, LastKnownWorkingStatePreviewMarker } from './lastKnownWorkingStatePreview';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { containsLikelySecret } from './secretDetection';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';
import { HistoryStore } from './store';
import { VerificationStore } from './verification';
import { assertVerifiedWorkspaceLineage, verificationRootPrefixes } from './verifiedWorkspaceLocator';

const MAX_FILE_BYTES=10*1024*1024;
const MAX_TOTAL_BYTES=64*1024*1024;

async function writeNewFile(file:string,text:string):Promise<void>{
 const flags=constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
  (process.platform==='win32'?0:constants.O_NOFOLLOW??0);
 const handle=await fs.open(file,flags,0o600);
 try{await handle.writeFile(text,'utf8');}finally{await handle.close();}
}

export interface VerifiedWorkspacePreview {
 root:string;
 workspaceFile:string;
 marker:LastKnownWorkingStatePreviewMarker;
 files:number;
 bytes:number;
 dispose():Promise<void>;
}

export interface VerifiedWorkspacePreviewOptions {
 excludePatterns:string[];
 secretDetectionEnabled?:boolean;
 isCancelled?:()=>boolean;
}

/** Create an editable, marked temporary multi-root workspace after verifying its complete lineage. */
export async function materializeVerifiedMultiRootPreview(history:HistoryStore,verification:VerificationStore,
 runId:string,uris:readonly string[],options:VerifiedWorkspacePreviewOptions):Promise<VerifiedWorkspacePreview>{
 const check=()=>{if(options.isCancelled?.())throw new Error('Verified workspace preview cancelled');};
 check();
 if(!Array.isArray(options.excludePatterns)||options.excludePatterns.some(value=>typeof value!=='string'))
  throw new Error('Invalid verification exclusions');
 if(uris.length<2||uris.length>64||uris.some(uri=>{
  if(typeof uri!=='string'||uri.length>8192||/[\r\n\0]/.test(uri))return true;
  try{const parsed=new URL(uri);return parsed.protocol!=='file:'||!!parsed.host||!!parsed.search||!!parsed.hash;}catch{return true;}
 }))throw new Error('Verified multi-root preview requires local file roots');
 verificationRootPrefixes(uris);
 const workspaceId=hashContent([...uris].sort((a,b)=>a.localeCompare(b)).join('\n'));
 if(history.workspaceId!==workspaceId||verification.workspaceId!==workspaceId)
  throw new Error('Verification roots do not match the history workspace');
 const [runs,links]=await Promise.all([verification.runs(),verification.historyLinks(runId)]);
 check();
 const run=runs.find(item=>item.runId===runId),link=links.find(item=>item.phase==='after');
 if(!run||run.workspaceId!==workspaceId||run.result!=='passed'||run.status!=='passed-same-endpoints'||
  run.stateRelation!=='exact'||!run.sessionId||!run.after?.complete||run.after.omitted!==0||
  !link||link.workspaceId!==workspaceId||link.sessionId!==run.sessionId||link.rootCount!==uris.length||
  link.fingerprint!==run.after.fingerprint)
  throw new Error('A complete linked passing multi-root verification is required');
 const before=links.find(item=>item.phase==='before');
 if(before&&(before.rootCount!==link.rootCount||before.sessionId!==link.sessionId||before.sequence>link.sequence))
  throw new Error('Verification links have inconsistent roots, sessions or ordering');
 const references=await assertVerifiedWorkspaceLineage(history,link.sessionId,link.sequence,run.after,
  options.excludePatterns,uris,options.isCancelled);
 check();

 const prefixes=new Set(uris.map(uri=>hashContent(uri).slice(0,12)));
 const aliases=new Map<string,string>(),fileKeys=new Set<string>(),directoryKeys=new Set<string>();
 const files:Array<{prefix:string;relative:string;hash:string}>=[];
 for(const [name,hash] of references){
  check();const match=/^@([a-f0-9]{12})\/(.+)$/.exec(name);
  if(!match||!prefixes.has(match[1]!)||!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid verified root reference');
  const prefix=match[1]!,relative=match[2]!;
  assertSafeRestorePath(relative);
  const parts=relative.split('/');let current='';
  for(let index=0;index<parts.length;index++){
   current=current?current+'/'+parts[index]:parts[index]!;
   const key=prefix+'/'+restorePathKey(current),prior=aliases.get(key);
   if(prior!==undefined&&prior!==current||index<parts.length-1&&fileKeys.has(key))
    throw new Error('Verified workspace contains aliased or conflicting paths');
   aliases.set(key,current);
   if(index<parts.length-1)directoryKeys.add(key);
  }
  const key=prefix+'/'+restorePathKey(relative);
  if(fileKeys.has(key)||directoryKeys.has(key))throw new Error('Verified workspace contains duplicate or conflicting paths');
  fileKeys.add(key);files.push({prefix,relative,hash});
 }
 files.sort((a,b)=>a.prefix<b.prefix?-1:a.prefix>b.prefix?1:a.relative<b.relative?-1:a.relative>b.relative?1:0);
 const contents:Array<{prefix:string;relative:string;text:string}>=[];let bytes=0;
 for(const file of files){
  check();const content=await history.getContentBounded(file.hash,MAX_FILE_BYTES);check();
  if('tooLarge'in content||content.byteLength>MAX_TOTAL_BYTES-bytes)throw new Error('Verified workspace exceeds the preview byte limit');
  if(options.secretDetectionEnabled!==false&&containsLikelySecret(content.text))throw new Error('Verified workspace contains a possible credential');
  bytes+=content.byteLength;contents.push({prefix:file.prefix,relative:file.relative,text:content.text});
 }
 check();
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-'));
 const identity=await fs.lstat(root,{bigint:true});assertStableStorageIdentity(identity);
 const canonicalRoot=await fs.realpath(root),canonicalTemp=await fs.realpath(os.tmpdir());
 const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 let disposed=false;
 const dispose=async()=>{
  if(disposed)return;
  let current;try{current=await fs.lstat(root,{bigint:true});}catch(error){
   if((error as NodeJS.ErrnoException).code==='ENOENT'){disposed=true;return;}throw error;
  }
  if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(identity,current)||
   !samePath(await fs.realpath(root),canonicalRoot)||!samePath(path.dirname(canonicalRoot),canonicalTemp))
   throw new Error('Verified preview directory changed; no files were deleted');
  await fs.rm(root,{recursive:true});disposed=true;
 };
 try{
  if(!samePath(path.dirname(canonicalRoot),canonicalTemp))throw new Error('Preview root escaped temporary storage');
  const folders=[...prefixes].sort().map(prefix=>({path:'root-'+prefix}));
  for(const folder of folders){check();await fs.mkdir(path.join(root,folder.path));}
  for(const file of contents){
   check();let parent=path.join(root,'root-'+file.prefix);
   for(const part of file.relative.split('/').slice(0,-1)){
    parent=path.join(parent,part);
    try{await fs.mkdir(parent);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
    const info=await fs.lstat(parent);
    if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Unsafe preview directory');
   }
   const relativeParent=path.relative(root,parent);
   if(!samePath(await fs.realpath(parent),path.join(canonicalRoot,relativeParent)))throw new Error('Preview directory changed');
   check();await writeNewFile(path.join(parent,path.basename(file.relative)),file.text);
  }
  const workspaceFile=path.join(root,'Parallax.code-workspace');
  const marker:LastKnownWorkingStatePreviewMarker={schemaVersion:1,kind:'last-known-working-state-preview',
   workspaceId,runId,fingerprint:run.after.fingerprint,token:randomUUID()};
  check();await writeNewFile(workspaceFile,JSON.stringify({folders},null,2));
  check();await writeNewFile(path.join(root,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER),JSON.stringify(marker));
  check();return{root,workspaceFile,marker,files:contents.length,bytes,dispose};
 }catch(error){
  try{await dispose();}catch(cleanupError){
   throw new CausalMaterializationError(`Verified preview failed and cleanup failed at ${root}: ${String(cleanupError)}`,root,dispose);
  }
  throw error;
 }
}
