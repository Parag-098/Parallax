import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { hashContent } from './content';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { InspectionConfig, LocalInspection, SelectedVersion } from './localInspection';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { containsLikelySecret } from './secretDetection';
import { VerificationStore, VerificationRunSummary } from './verification';
import { TaskActivityEntry, TaskCategory, TaskOutcome, TASK_CATEGORIES, summarizeTaskActivity, validateTaskActivityEntry } from './taskActivity';
import { readCompactionFile } from './storageCompaction';

const MAX_BUNDLE=32*1024*1024,MAX_CONTENT=16*1024*1024,MAX_FILE=2*1024*1024;
interface BundleEntry extends SelectedVersion { contentHash:string; base64:string; }
interface Bundle { schemaVersion:1|2|3; kind:'parallax-reproduction'; workspaceId:string; entries:BundleEntry[];
 verification?:BundleVerification[]; instructions?:string[]; tasks?:BundleTask[]; }
export interface BundleVerification {runId:string;profileId:string;startedAt:number;endedAt?:number;
 result:VerificationRunSummary['result'];status:VerificationRunSummary['status'];}
export interface BundleTask {runId:string;sessionId:string;category:TaskCategory;startedAt:number;endedAt:number;outcome:TaskOutcome;}
export interface BundleEvidenceSelection {verificationRunIds?:string[];taskRunIds?:string[];instructions?:string[];}
export interface BundleSummary {
  schemaVersion:1|2|3; workspaceId:string; digest:string; totalBytes:number;
  entries:(SelectedVersion&{contentHash:string;byteLength:number})[];
  verification?:BundleVerification[];instructions?:string[];tasks?:BundleTask[];
}
type Policy=Pick<InspectionConfig,'patterns'|'rootPrefixes'>;
const digest=(bytes:Buffer):string=>createHash('sha256').update(bytes).digest('hex');
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function exact(value:Record<string,unknown>,fields:string[]):void{
  if(Object.keys(value).length!==fields.length||Object.keys(value).some(k=>!fields.includes(k)))throw new Error('Invalid bundle fields');
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function instructions(value:unknown):string[]{
 if(!Array.isArray(value)||value.length>20)throw new Error('Invalid reproduction instructions');
 return value.map(item=>{
  if(typeof item!=='string'||!item.trim()||item!==item.trim()||item.length>500||
   /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff`$<>|;&/\\]/.test(item)||
   /\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|\b(?:bearer|basic)\s+[A-Za-z0-9+_.=-]{8,}|\b(?:password|token|secret|api[_-]?key)\s*[:=]/i.test(item)||
   containsLikelySecret(item))
   throw new Error('Unsafe reproduction instruction');
  return item;
 });
}
function verification(value:unknown):BundleVerification[]{
 if(!Array.isArray(value)||value.length>20)throw new Error('Invalid bundle verification');
 const seen=new Set<string>();
 return value.map(row=>{
  if(!record(row))throw new Error('Invalid bundle verification');
  exact(row,['runId','profileId','startedAt','result','status',...(row.endedAt===undefined?[]:['endedAt'])]);
  if(typeof row.runId!=='string'||!UUID.test(row.runId)||seen.has(row.runId)||typeof row.profileId!=='string'||
   !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(row.profileId)||containsLikelySecret(row.profileId)||
   !Number.isSafeInteger(row.startedAt)||Number(row.startedAt)<0||
   row.endedAt!==undefined&&(!Number.isSafeInteger(row.endedAt)||Number(row.endedAt)<Number(row.startedAt))||
   typeof row.result!=='string'||!['passed','failed','cancelled','timed-out','error','interrupted'].includes(row.result)||
   typeof row.status!=='string'||!['passed-same-endpoints','failed','stale','inconclusive'].includes(row.status)||
   row.status==='passed-same-endpoints'&&(row.result!=='passed'||row.endedAt===undefined)||
   row.status==='failed'&&row.result!=='failed'||row.status==='stale'&&row.result!=='passed'||
   row.result==='interrupted'&&(row.endedAt!==undefined||row.status!=='inconclusive')||
   row.result!=='interrupted'&&row.endedAt===undefined||
   !['passed','failed'].includes(row.result)&&row.status!=='inconclusive')throw new Error('Invalid bundle verification');
  seen.add(row.runId);
  return {runId:row.runId,profileId:row.profileId,startedAt:Number(row.startedAt),result:row.result as BundleVerification['result'],
   status:row.status as BundleVerification['status'],...(row.endedAt===undefined?{}:{endedAt:Number(row.endedAt)})};
 });
}
function taskEvidence(value:unknown,sessions:ReadonlySet<string>):BundleTask[]{
 if(!Array.isArray(value)||value.length>20)throw new Error('Invalid bundle task evidence');
 const seen=new Set<string>();
 return value.map(row=>{
  if(!record(row))throw new Error('Invalid bundle task evidence');
  exact(row,['runId','sessionId','category','startedAt','endedAt','outcome']);
  if(typeof row.runId!=='string'||!UUID.test(row.runId)||seen.has(row.runId)||
   typeof row.sessionId!=='string'||!UUID.test(row.sessionId)||!sessions.has(row.sessionId)||
   typeof row.category!=='string'||!TASK_CATEGORIES.includes(row.category as TaskCategory)||
   !Number.isSafeInteger(row.startedAt)||Number(row.startedAt)<0||Number(row.startedAt)>8_640_000_000_000_000||
   !Number.isSafeInteger(row.endedAt)||Number(row.endedAt)<Number(row.startedAt)||Number(row.endedAt)>8_640_000_000_000_000||
   typeof row.outcome!=='string'||!['passed','failed','cancelled','unknown'].includes(row.outcome))
   throw new Error('Invalid bundle task evidence');
  seen.add(row.runId);
  return {runId:row.runId,sessionId:row.sessionId,category:row.category as TaskCategory,
   startedAt:Number(row.startedAt),endedAt:Number(row.endedAt),outcome:row.outcome as TaskOutcome};
 });
}
function bundleVisibility(policy:Policy):(file:string)=>boolean{
  const windows=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'win32');
  const mac=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'darwin');
  return file=>(policy.rootPrefixes.length>0||!/^@[a-f0-9]{12}\//i.test(file))&&windows(file)&&mac(file);
}
function version(value:unknown,visible:(file:string)=>boolean):SelectedVersion{
  if(!record(value))throw new Error('Invalid bundle version');
  const {sessionId,sequence,path:file}=value;
  if(typeof sessionId!=='string'||!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(sequence)||
    Number(sequence)<0||Number(sequence)>=Number.MAX_SAFE_INTEGER||typeof file!=='string'||file.length>4096)
    throw new Error('Invalid bundle provenance');
  assertSafeRestorePath(file,'posix');assertSafeRestorePath(file,'win32');
  if(!visible(file))throw new Error('Bundle path is excluded');
  return {sessionId,sequence:Number(sequence),path:file};
}
function unique(versions:SelectedVersion[]):void{
  for(const platform of ['win32','darwin'] as const){
    const keys=new Set<string>();
    for(const v of versions){
      const key=JSON.stringify([v.sessionId,v.sequence,restorePathKey(v.path,platform)]);
      if(keys.has(key))throw new Error('Duplicate bundle version');keys.add(key);
    }
  }
}

/** Validate canonical bytes before returning metadata. Content is never written to history. */
export function inspectBundle(bytes:Buffer,policy:Policy):BundleSummary{
  if(!bytes.length||bytes.length>MAX_BUNDLE)throw new Error('Bundle exceeds its size limit');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),value:unknown=JSON.parse(text);
  if(!record(value))throw new Error('Invalid bundle');
  exact(value,value.schemaVersion===3?['schemaVersion','kind','workspaceId','entries','verification','instructions','tasks']:
   value.schemaVersion===2?['schemaVersion','kind','workspaceId','entries','verification','instructions']:['schemaVersion','kind','workspaceId','entries']);
  if((value.schemaVersion!==1&&value.schemaVersion!==2&&value.schemaVersion!==3)||value.kind!=='parallax-reproduction'||typeof value.workspaceId!=='string'||
    !/^[a-f0-9]{64}$/.test(value.workspaceId)||!Array.isArray(value.entries)||!value.entries.length||value.entries.length>100)
    throw new Error('Unsupported bundle');
  const visible=bundleVisibility(policy),entries:BundleEntry[]=[],summary:BundleSummary['entries']=[];let totalBytes=0;
  for(const raw of value.entries){
    if(!record(raw))throw new Error('Invalid bundle entry');
    exact(raw,['sessionId','sequence','path','contentHash','base64']);
    const v=version(raw,visible);
    if(typeof raw.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(raw.contentHash)||typeof raw.base64!=='string'||
      raw.base64.length>Math.ceil(MAX_FILE/3)*4)throw new Error('Invalid bundle content reference');
    const content=Buffer.from(raw.base64,'base64');
    const decoded=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(content);
    if(content.length>MAX_FILE||content.toString('base64')!==raw.base64||hashContent(decoded)!==raw.contentHash)
      throw new Error('Bundle content integrity failed');
    if(containsLikelySecret(decoded))throw new Error('Bundle contains likely credentials');
    totalBytes+=content.length;if(totalBytes>MAX_CONTENT)throw new Error('Bundle content exceeds its limit');
    entries.push({...v,contentHash:raw.contentHash,base64:raw.base64});
    summary.push({...v,contentHash:raw.contentHash,byteLength:content.length});
  }
  unique(summary);
  const extra=value.schemaVersion===2||value.schemaVersion===3?{verification:verification(value.verification),instructions:instructions(value.instructions),
   ...(value.schemaVersion===3?{tasks:taskEvidence(value.tasks,new Set(summary.map(entry=>entry.sessionId)))}:{})}:undefined;
  const canonical:Bundle={schemaVersion:value.schemaVersion,kind:'parallax-reproduction',workspaceId:value.workspaceId,entries,...extra};
  if(!Buffer.from(JSON.stringify(canonical),'utf8').equals(bytes))throw new Error('Bundle is not canonical');
  return{schemaVersion:value.schemaVersion,workspaceId:value.workspaceId,digest:digest(bytes),totalBytes,entries:summary,...extra};
}

export async function prepareBundle(inspection:LocalInspection,config:InspectionConfig,selection:unknown,evidence?:unknown):Promise<{bytes:Buffer;summary:BundleSummary}>{
  if(inspection.workspaceId!==config.workspaceId)throw new Error('Bundle workspace does not match inspection');
  if(!Array.isArray(selection)||!selection.length||selection.length>100)throw new Error('Invalid bundle selection');
  const visible=bundleVisibility(config),versions=selection.map(raw=>{
    if(!record(raw))throw new Error('Invalid bundle selection');
    exact(raw,['sessionId','sequence','path']);return version(raw,visible);
  });
  unique(versions);
  const contents=await inspection.readSelectedVersions(versions);
  const bundle:Bundle={schemaVersion:1,kind:'parallax-reproduction',workspaceId:config.workspaceId,
    entries:contents.map(v=>({sessionId:v.sessionId,sequence:v.sequence,path:v.path,contentHash:v.contentHash,base64:Buffer.from(v.text,'utf8').toString('base64')}))};
  if(evidence!==undefined){
   if(!record(evidence)||Object.keys(evidence).some(key=>!['verificationRunIds','taskRunIds','instructions'].includes(key)))throw new Error('Invalid evidence selection');
   const ids=evidence.verificationRunIds??[];
   if(!Array.isArray(ids)||ids.length>20||ids.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(ids).size!==ids.length)
    throw new Error('Invalid verification selection');
   const notes=instructions(evidence.instructions??[]),selected:BundleVerification[]=[];
   if(ids.length){
    const dir=path.join(config.directory,'verification'),file=path.join(dir,'verification-v1.jsonl');
    const dirStat=await fs.lstat(dir),fileStat=await fs.lstat(file);
    if(!dirStat.isDirectory()||dirStat.isSymbolicLink()||!fileStat.isFile()||fileStat.isSymbolicLink()||fileStat.nlink!==1||fileStat.size>16*1024*1024)
     throw new Error('Invalid verification storage');
    const runs=await new VerificationStore(dir,config.workspaceId).runs();
    for(const id of ids){const run=runs.find(row=>row.runId===id&&row.workspaceId===config.workspaceId);
     if(!run)throw new Error('Selected verification is unavailable');
     selected.push({runId:run.runId,profileId:run.profileId,startedAt:run.startedAt,result:run.result,status:run.status,
      ...(run.endedAt===undefined?{}:{endedAt:run.endedAt})});
    }
   }
   const taskIds=evidence.taskRunIds??[];
   if(!Array.isArray(taskIds)||taskIds.length>20||taskIds.some(id=>typeof id!=='string'||!UUID.test(id))||
    new Set(taskIds).size!==taskIds.length)throw new Error('Invalid task selection');
   bundle.schemaVersion=2;bundle.verification=verification(selected);bundle.instructions=notes;
   if(taskIds.length){
    const bytes=await readCompactionFile(config.directory,'black-box/task-events-v1.jsonl',4*1024*1024);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    if(!text.endsWith('\n'))throw new Error('Invalid task storage');
    const lines=text.slice(0,-1).split('\n');
    if(lines.length>1000)throw new Error('Invalid task storage');
    const entries:TaskActivityEntry[]=lines.map(line=>{
     if(!line||Buffer.byteLength(line)>4096)throw new Error('Invalid task storage');
     const entry:unknown=JSON.parse(line);validateTaskActivityEntry(entry);
     if(entry.workspaceId!==config.workspaceId||JSON.stringify(entry)!==line)throw new Error('Invalid task storage');
     return entry;
    });
    const runs=summarizeTaskActivity(entries);
    const selectedTasks=taskIds.map(id=>{
     const run=runs.find(row=>row.runId===id&&row.workspaceId===config.workspaceId);
     if(!run||!run.sessionId||run.endedAt===undefined||run.outcome==='incomplete')throw new Error('Selected task is unavailable');
     return {runId:run.runId,sessionId:run.sessionId,category:run.taskCategory,
      startedAt:run.startedAt,endedAt:run.endedAt,outcome:run.outcome};
    });
    bundle.schemaVersion=3;bundle.tasks=taskEvidence(selectedTasks,new Set(versions.map(v=>v.sessionId)));
   }
  }
  const bytes=Buffer.from(JSON.stringify(bundle),'utf8');
  return{bytes,summary:inspectBundle(bytes,config)};
}

export async function readBundleFile(file:string,maxBytes=MAX_BUNDLE):Promise<Buffer>{
  if(!path.isAbsolute(file)||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_BUNDLE)throw new Error('Invalid bundle file');
  const before=await fs.lstat(file);if(!before.isFile()||before.isSymbolicLink()||before.size>maxBytes)throw new Error('Invalid bundle file');
  const handle=await fs.open(file,fsConstants.O_RDONLY|(process.platform!=='win32'?(fsConstants.O_NOFOLLOW??0):0));
  try{
    const info=await handle.stat();if(!info.isFile()||info.size>maxBytes)throw new Error('Invalid bundle file');
    const bytes=Buffer.alloc(info.size);let offset=0;
    while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Bundle file changed');offset+=read.bytesRead;}
    if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Bundle file changed');
    return bytes;
  }finally{await handle.close();}
}

/** Publish a new file without overwriting an existing destination. */
export async function writeNewBundle(file:string,bytes:Buffer,confirmation:string,storeDirectory:string):Promise<void>{
  if(!path.isAbsolute(file)||bytes.length>MAX_BUNDLE||!/^[a-f0-9]{64}$/.test(confirmation)||digest(bytes)!==confirmation)
    throw new Error('Bundle confirmation does not match');
  if(!path.isAbsolute(storeDirectory))throw new Error('Invalid protected history directory');
  const storeInfo=await fs.lstat(storeDirectory);
  if(!storeInfo.isDirectory()||storeInfo.isSymbolicLink())throw new Error('Invalid protected history directory');
  const storeRoot=await fs.realpath(storeDirectory);
  const parent=path.dirname(file),info=await fs.lstat(parent),real=await fs.realpath(parent);
  const same=process.platform==='win32'?real.toLowerCase()===parent.toLowerCase():real===parent;
  if(!info.isDirectory()||info.isSymbolicLink()||!same)throw new Error('Invalid bundle destination');
  const relative=path.relative(storeRoot,path.join(real,path.basename(file)));
  if(!relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)))
    throw new Error('Bundle destination is inside history storage');
  const temp=path.join(parent,`.parallax-bundle-${randomUUID()}.tmp`),handle=await fs.open(temp,'wx',0o600);
  try{await handle.writeFile(bytes);await handle.close();await fs.link(temp,file);}
  finally{await handle.close().catch(()=>undefined);await fs.unlink(temp).catch(()=>undefined);}
}
