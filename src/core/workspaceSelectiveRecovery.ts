import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { diffArrays } from 'diff';
import { decodeUtf8Text, hashContent, isSupportedText } from './content';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { containsLikelySecret } from './secretDetection';
import { applySelectiveRecoveryHunks, createSelectiveRecoveryPlan, createSelectiveRecoveryPreview } from './selectiveRecovery';
import { restoreWorkspace, WorkspaceRestoreOptions } from './restore';

const MAX_FILES=32,MAX_FILE_BYTES=2*1024*1024,MAX_TOTAL_BYTES=16*1024*1024,MAX_LINES=20000;
type Text=string|undefined;
export interface WorkspaceSelectiveInput {path:string;base:Text;desired:Text;current:Text;}
export interface WorkspaceSelectiveFile {
 path:string;status:'ready'|'unchanged'|'conflict';reason?:string;
 before?:string;after?:string;preview?:string;
}
export interface WorkspaceSelectivePlan {schemaVersion:1;files:WorkspaceSelectiveFile[];fingerprint:string;}
interface Edit {start:number;end:number;lines:string[];}

function lines(text:string):string[]{
 const result=text.match(/[^\n]*\n|[^\n]+$/g)??[];
 if(result.length>MAX_LINES)throw new Error('File exceeds the 20,000-line recovery limit');
 return result;
}
async function edits(base:string[],next:string[]):Promise<Edit[]>{
 if(base.length===next.length&&base.every((line,i)=>line===next[i]))return[];
 const changes=await new Promise<NonNullable<ReturnType<typeof diffArrays<string>>>>((resolve,reject)=>{
  diffArrays(base,next,{maxEditLength:2000,timeout:1500,callback:result=>{
   if(result)resolve(result);else reject(new Error('Recovery diff exceeded its work limit'));
  }});
 });
 const result:Edit[]=[];let offset=0,active:Edit|undefined;
 for(const change of changes){
  if(!change.added&&!change.removed){if(active){result.push(active);active=undefined;}offset+=change.value.length;continue;}
  if(!active)active={start:offset,end:offset,lines:[]};
  if(change.removed){offset+=change.value.length;active.end=offset;}
  if(change.added)active.lines.push(...change.value);
 }
 if(active)result.push(active);
 return result;
}
function overlaps(a:Edit,b:Edit):boolean{
 // Insertions at a changed range boundary are ambiguous and require review.
 if(a.start===a.end)return a.start>=b.start&&a.start<=b.end;
 if(b.start===b.end)return b.start>=a.start&&b.start<=a.end;
 return a.start<b.end&&b.start<a.end;
}
function sameEdit(a:Edit,b:Edit):boolean{
 return a.start===b.start&&a.end===b.end&&a.lines.length===b.lines.length&&a.lines.every((line,i)=>line===b.lines[i]);
}
async function merge(base:Text,desired:Text,current:Text):Promise<Text>{
 if(current===desired||base===desired)return current;
 if(current===base)return desired;
 if(base===undefined||desired===undefined||current===undefined)throw new Error('File existence changed since the selected endpoint');
 const original=lines(base),live=lines(current),target=lines(desired);
 const wanted=await edits(original,target),local=await edits(original,live),mapped:Edit[]=[];
 for(const edit of wanted){
  const collisions=local.filter(other=>overlaps(edit,other));
  if(collisions.length===1&&sameEdit(edit,collisions[0]!))continue;
  if(collisions.length)throw new Error('Selected changes overlap current edits');
  let shift=0;
  for(const other of local)if(other.end<=edit.start)shift+=other.lines.length-(other.end-other.start);
  const start=edit.start+shift,end=edit.end+shift;
  if(live.slice(start,end).join('')!==original.slice(edit.start,edit.end).join(''))
   throw new Error('Selected changes could not be mapped to the current file');
  // Repeated lines can make a diff choose one of several equally valid
  // locations. Require unique surrounding evidence in both versions.
  const contextStart=Math.max(0,edit.start-2),contextEnd=Math.min(original.length,edit.end+2);
  const context=original.slice(contextStart,contextEnd).join('');
  const mappedContext=live.slice(contextStart+shift,contextEnd+shift).join('');
  const unique=(text:string):boolean=>{
   const first=text.indexOf(context);return !!context&&first>=0&&text.indexOf(context,first+1)<0;
  };
  if(context!==mappedContext||!unique(base)||!unique(current))
   throw new Error('Selected changes have ambiguous or changed context');
  mapped.push({...edit,start,end});
 }
 const output=[...live];
 for(const edit of mapped.reverse())output.splice(edit.start,edit.end-edit.start,...edit.lines);
 return output.join('');
}
function filePath(value:unknown):asserts value is string{
 assertSafeRestorePath(value);
 if(value.length>4096||/[\u0000-\u001f\u007f\u2028\u2029]/.test(value))throw new Error('Invalid recovery path');
}
function checkedText(value:unknown):number{
 if(value===undefined)return 0;
 if(typeof value!=='string'||value.length>MAX_FILE_BYTES)throw new Error('Recovery requires bounded text files');
 const bytes=Buffer.from(value,'utf8');
 if(bytes.length>MAX_FILE_BYTES||decodeUtf8Text(bytes)!==value||!isSupportedText(bytes))
  throw new Error('Recovery is limited to supported UTF-8 files up to 2 MiB');
 if(containsLikelySecret(value))throw new Error('Recovery content matches a credential pattern');
 return bytes.length;
}
function fingerprint(files:WorkspaceSelectiveFile[]):string{
 return hashContent(JSON.stringify([1,files.map(file=>[file.path,file.status,file.reason??null,
  file.before===undefined?null:hashContent(file.before),file.after===undefined?null:hashContent(file.after),
  file.preview===undefined?null:hashContent(file.preview)])]));
}

/** Reapply selected working-state changes to live text, retaining disjoint live edits. */
export async function createWorkspaceSelectiveRecoveryPlan(input:WorkspaceSelectiveInput[]):Promise<WorkspaceSelectivePlan>{
 if(!Array.isArray(input)||!input.length||input.length>MAX_FILES)throw new Error('Choose between 1 and 32 files');
 const seen=new Set<string>();let total=0;
 for(const item of input){
  if(!item||typeof item!=='object')throw new Error('Invalid recovery input');
  filePath(item.path);const key=restorePathKey(item.path);if(seen.has(key))throw new Error('Duplicate recovery path');seen.add(key);
  total+=checkedText(item.base)+checkedText(item.desired)+checkedText(item.current);
  if(total>MAX_TOTAL_BYTES)throw new Error('Recovery input exceeds 16 MiB');
 }
 const files:WorkspaceSelectiveFile[]=[];
 for(const item of input){
  try{
   const after=await merge(item.base,item.desired,item.current);
   checkedText(after);
   if(after===item.current){files.push({path:item.path,status:'unchanged'});continue;}
   const beforeText=item.current??'',afterText=after??'';
   let preview=item.current===undefined?'Create file\n':after===undefined?'Delete file\n':'';
   if(beforeText!==afterText){
    const patch=await createSelectiveRecoveryPlan(beforeText,afterText);
    const selected=patch.hunks.map(hunk=>hunk.index);
    if(applySelectiveRecoveryHunks(beforeText,patch,selected)!==afterText)throw new Error('Recovery preview did not reproduce the target');
    preview+=createSelectiveRecoveryPreview(patch,selected,item.path).patch;
   }
   files.push({path:item.path,status:'ready',before:item.current,after,preview});
  }catch(error){
   files.push({path:item.path,status:'conflict',reason:error instanceof Error?error.message:'Recovery planning failed'});
  }
 }
 return{schemaVersion:1,files,fingerprint:fingerprint(files)};
}

/** Read an existing text file without following symlinks or allocating an unbounded buffer. */
export class UnsupportedWorkspaceTextError extends Error {}
export async function readWorkspaceSelectiveCurrent(root:string,relative:string):Promise<Text>{
 filePath(relative);let cursor=await fs.realpath(root);
 const parts=relative.split('/');
 for(let i=0;i<parts.length;i++){
  cursor=path.join(cursor,parts[i]!);
  let info;
  try{info=await fs.lstat(cursor);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  if(info.isSymbolicLink()||(i<parts.length-1?!info.isDirectory():!info.isFile()))
   throw new Error('Recovery refuses symlink or non-file paths');
 }
 const handle=await fs.open(cursor,fsConstants.O_RDONLY|(process.platform!=='win32'?(fsConstants.O_NOFOLLOW??0):0));
 try{
  const info=await handle.stat();
  if(!info.isFile())throw new Error('Recovery file is not regular');
  if(info.size>MAX_FILE_BYTES)throw new UnsupportedWorkspaceTextError('Recovery file exceeds its size limit');
  const bytes=Buffer.alloc(info.size);let offset=0;
  while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Recovery file changed');offset+=read.bytesRead;}
  if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Recovery file changed');
  if(!isSupportedText(bytes))throw new UnsupportedWorkspaceTextError('Recovery requires supported text');
  return decodeUtf8Text(bytes);
 }finally{await handle.close();}
}

/** Apply only a confirmed plan. The caller must persist its recovery journal first. */
export async function applyWorkspaceSelectiveRecovery(rootPath:string,plan:WorkspaceSelectivePlan,confirmedFingerprint:string,
 options:WorkspaceRestoreOptions={}):Promise<void>{
 if(!plan||plan.schemaVersion!==1||!Array.isArray(plan.files)||!plan.files.length||plan.files.length>MAX_FILES||
  typeof confirmedFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(confirmedFingerprint)||confirmedFingerprint!==plan.fingerprint)
  throw new Error('Recovery preview changed; review it again');
 let total=0;
 for(const file of plan.files){
  if(!file||typeof file!=='object'||!['ready','unchanged','conflict'].includes(file.status)||
   file.reason!==undefined&&(typeof file.reason!=='string'||file.reason.length>1024)||
   file.preview!==undefined&&(typeof file.preview!=='string'||file.preview.length>8*1024*1024))
   throw new Error('Recovery preview changed; review it again');
  filePath(file.path);total+=checkedText(file.before)+checkedText(file.after);
  if(total>MAX_TOTAL_BYTES*2)throw new Error('Recovery preview exceeds its size limit');
  if(file.status==='ready'&&(file.before===file.after||typeof file.preview!=='string'))
   throw new Error('Recovery preview changed; review it again');
 }
 if(fingerprint(plan.files)!==confirmedFingerprint)throw new Error('Recovery preview changed; review it again');
 if(plan.files.some(file=>file.status==='conflict'))throw new Error('Resolve all recovery conflicts before applying');
 const root=await fs.realpath(rootPath),entries=[];const seen=new Set<string>();
 for(const file of plan.files){
  if(options.isCancelled?.())throw new Error('Recovery cancelled');
  filePath(file.path);const key=restorePathKey(file.path);
  if(seen.has(key))throw new Error('Duplicate recovery path');seen.add(key);
  if(file.status!=='ready')continue;
  checkedText(file.before);checkedText(file.after);
  const current=await readWorkspaceSelectiveCurrent(root,file.path);
  if(current!==file.before)throw new Error(`Recovery conflict at ${file.path}; review the preview again`);
  entries.push({path:file.path,expectedCurrentHash:current===undefined?undefined:hashContent(current),historicalContent:file.after});
 }
 if(!entries.length)throw new Error('No recovery changes to apply');
 await restoreWorkspace(root,entries,options);
}
