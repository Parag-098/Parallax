import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { createHash, randomInt, randomUUID } from 'crypto';
import type { InspectionConfig } from './localInspection';
import { containsLikelySecret } from './secretDetection';
import { assertSafeRestorePath } from './pathSafety';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryStore } from './store';
import { visibleHistoricalEventIds } from './historicalVisibility';
import { assertHistoryActivityWritable } from './historyLinkedActivityWriter';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

const HASH=/^[a-f0-9]{64}$/;
const LIMIT=2000;
const KINDS=['started','completed','failed','interrupted','change-reported'] as const;
export type GenericAgentReportKind=typeof KINDS[number];
export interface GenericAgentEvidence {path:string;sessionId:string;eventId:string;sequence:number;}
export interface GenericAgentReport {
 schemaVersion:1; source:'generic-reporter'; workspaceId:string; observationId:string;
 agent:string; taskKey:string; kind:GenericAgentReportKind; observedAt:number; evidence?:GenericAgentEvidence;
}
export interface GenericAgentReportDraft {agent:string;taskKey:string;kind:GenericAgentReportKind;evidence?:GenericAgentEvidence;}
const digest=(value:string)=>createHash('sha256').update(value,'utf8').digest('hex');
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:string[])=>Object.keys(value).length===keys.length&&Object.keys(value).every(k=>keys.includes(k));
const validAgent=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z][a-zA-Z0-9 ._-]{0,47}$/.test(v)&&v.trim()===v&&!containsLikelySecret(v);
const kind=(v:unknown):v is GenericAgentReportKind=>typeof v==='string'&&KINDS.some(k=>k===v);
function validEvidence(v:unknown):v is GenericAgentEvidence {
 if(!object(v)||!exact(v,['path','sessionId','eventId','sequence'])||typeof v.path!=='string'||v.path.length>512||
  containsLikelySecret(v.path)||typeof v.sessionId!=='string'||!/^[\w-]{1,128}$/.test(v.sessionId)||
  typeof v.eventId!=='string'||!/^[\w-]{1,128}$/.test(v.eventId)||!Number.isSafeInteger(v.sequence)||Number(v.sequence)<1)return false;
 try{assertSafeRestorePath(v.path,'win32');assertSafeRestorePath(v.path,'posix');return true;}catch{return false;}
}

/** The caller supplies a correlation ID, never a prompt or command. Persist only its workspace-scoped digest. */
export function genericAgentDraft(workspaceId:string,input:unknown):GenericAgentReportDraft {
 if(!HASH.test(workspaceId)||!object(input)||!exact(input,input.kind==='change-reported'?['agent','taskId','kind','evidence']:['agent','taskId','kind'])||!validAgent(input.agent)||
  typeof input.taskId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(input.taskId)||containsLikelySecret(input.taskId)||!kind(input.kind))
  throw new Error('Invalid generic agent report');
 if(input.kind==='change-reported'&&!validEvidence(input.evidence))throw new Error('Invalid generic agent evidence');
 return {agent:input.agent,taskKey:digest(JSON.stringify(['generic-task-v1',workspaceId,input.agent,input.taskId])),kind:input.kind,
  ...(input.kind==='change-reported'?{evidence:input.evidence as GenericAgentEvidence}:{})};
}
export function validateGenericAgentReport(value:unknown,workspaceId:string):asserts value is GenericAgentReport {
 if(!object(value)||!exact(value,['schemaVersion','source','workspaceId','observationId','agent','taskKey','kind','observedAt',...(value.kind==='change-reported'?['evidence']:[])])||
  value.schemaVersion!==1||value.source!=='generic-reporter'||value.workspaceId!==workspaceId||
  typeof value.observationId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.observationId)||
  !validAgent(value.agent)||typeof value.taskKey!=='string'||!HASH.test(value.taskKey)||!kind(value.kind)||
  (value.kind==='change-reported'&&!validEvidence(value.evidence))||
  !Number.isSafeInteger(value.observedAt)||Number(value.observedAt)<0||Number(value.observedAt)>8_640_000_000_000_000)
  throw new Error('Invalid generic agent report');
}

/** The archive has already validated the complete, visible original file lineage. */
export function genericReportMatchesArchive(report:GenericAgentReport,
 sessions:ReadonlyMap<string,{events:readonly import('./model').HistoryEvent[]}>):boolean{
 const e=report.evidence;
 if(report.kind!=='change-reported'||!e)return false;
 const event=sessions.get(e.sessionId)?.events[e.sequence-1];
 return !!event&&event.workspaceId===report.workspaceId&&event.sessionId===e.sessionId&&
  event.sequence===e.sequence&&event.id===e.eventId&&event.path===e.path&&
  ['create','modify','delete','rename'].includes(event.kind);
}

/** Decode only canonical bounded slot records. Slot names never come from a report. */
export function decodeGenericAgentSlot(name:string,bytes:Buffer,workspaceId:string):GenericAgentReport{
 if(!/^generic-agent-reports-v1\/(?:0|[1-9][0-9]{0,3})\.json$/.test(name)||
  Number(name.slice(name.lastIndexOf('/')+1,-5))>=LIMIT||bytes.length>1024)throw new Error('Invalid generic report slot');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value:unknown=JSON.parse(text);
 validateGenericAgentReport(value,workspaceId);
 if(JSON.stringify(value)!==text)throw new Error('Noncanonical generic report');
 return value;
}
/** Recheck current policy and exact recorded event before displaying or publishing a report. */
export async function verifyGenericAgentEvidence(config:InspectionConfig,evidence:GenericAgentEvidence):Promise<boolean>{
 return (await verifyGenericAgentEvidenceBatch(config,[evidence]))[0]===true;
}

/** Validate a bounded set with one original-history replay per session. */
export async function verifyGenericAgentEvidenceBatch(config:InspectionConfig,evidence:readonly GenericAgentEvidence[],
 cancelled:()=>boolean=()=>false):Promise<boolean[]>{
 if(evidence.length>LIMIT)throw new Error('Generic evidence exceeds its limit');
 const result=evidence.map(()=>false);
 const policies=(['win32','darwin'] as const).map(platform=>createHistoricalPathVisibility(config.patterns,config.rootPrefixes,platform));
 const visible=(file:string)=>(config.rootPrefixes.length>0||config.singleRoot===true||!/^@[a-f0-9]{12}\//i.test(file))&&policies.every(policy=>policy(file));
 const groups=new Map<string,number[]>();
 for(let i=0;i<evidence.length;i++){
  const e=evidence[i]!;
  if(!validEvidence(e)||e.sequence>5000||!visible(e.path))continue;
  const indices=groups.get(e.sessionId)??[];indices.push(i);groups.set(e.sessionId,indices);
 }
 const history=new HistoryStore(config.directory,config.workspaceId,true);
 for(const [sessionId,indices] of groups){
  if(cancelled())throw new Error('Generic evidence review cancelled');
  if(!await history.getSession(sessionId))continue;
  const through=Math.max(...indices.map(i=>evidence[i]!.sequence));
  const events=await history.eventsBetween(sessionId,0,through,5000);
  const candidates=new Map<string,typeof events[number]>(),matched:number[]=[];
  for(const i of indices){
   const e=evidence[i]!,event=events[e.sequence-1];
   if(!event||event.workspaceId!==config.workspaceId||event.sessionId!==sessionId||event.sequence!==e.sequence||
    event.id!==e.eventId||event.path!==e.path||!['create','modify','delete','rename'].includes(event.kind)||
    event.oldPath&&!visible(event.oldPath))continue;
   candidates.set(event.id,event);matched.push(i);
  }
  if(!candidates.size)continue;
  try{
   const ids=await visibleHistoricalEventIds(history,sessionId,[...candidates.values()],config.patterns,config.rootPrefixes,
    cancelled,events,undefined,undefined,undefined,visible);
   for(const i of matched)result[i]=ids.has(evidence[i]!.eventId);
  }catch(error){if(cancelled())throw error;}
 }
 return result;
}
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
// Serialize writers in this host before competing for the cross-process lock.
const localWriters=new Map<string,Promise<void>>();

/** Separate immutable reports. A fixed slot namespace bounds concurrent writes without a shared lock.
 * Reporter statements do not establish who changed a file or whether verification passed.
 */
export class GenericAgentReportStore {
 private readonly directory:string;
 constructor(root:string,private readonly workspaceId:string,private readonly capacity=LIMIT) {
  if(!path.isAbsolute(root)||!HASH.test(workspaceId)||!Number.isSafeInteger(capacity)||capacity<1||capacity>LIMIT)throw new Error('Invalid report storage');
  this.directory=path.join(root,'generic-agent-reports-v1');
 }
 private async checkedDirectory(create:boolean):Promise<import('fs').Stats|undefined>{
  if(create)await fs.mkdir(this.directory,{mode:0o700}).catch(e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});
  let info;
  try{info=await fs.lstat(this.directory);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(this.directory),this.directory))throw new Error('Unsafe report directory');
  return info;
 }
 private async locked<T>(action:()=>Promise<T>):Promise<T>{
  const key=process.platform==='win32'?this.directory.toLowerCase():this.directory;
  const previous=localWriters.get(key)??Promise.resolve();
  let release!:()=>void;const current=new Promise<void>(resolve=>{release=resolve;});
  localWriters.set(key,current);await previous;
  try{return await this.lockedExternal(action);}
  finally{release();if(localWriters.get(key)===current)localWriters.delete(key);}
 }
 private async lockedExternal<T>(action:()=>Promise<T>):Promise<T>{
  const directory=await this.checkedDirectory(true);
  if(!directory)throw new Error('Report storage unavailable');
  const lock=path.join(this.directory,'.write-lock');
  let acquired=false;
  const deadline=Date.now()+10_000;
  while(Date.now()<deadline){
   try{await fs.mkdir(lock,{mode:0o700});acquired=true;break;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    await new Promise(resolve=>setTimeout(resolve,15+randomInt(21)));}
  }
  if(!acquired)throw new Error('Generic report writer is busy or abandoned');
  const identity=await fs.lstat(lock);
  try{
   const current=await this.checkedDirectory(false);
   if(!current||current.dev!==directory.dev||current.ino!==directory.ino)throw new Error('Report directory changed');
   return await action();
  }finally{
   const current=await fs.lstat(lock).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino)
    await fs.rmdir(lock).catch(()=>undefined);
  }
 }
 async append(draft:GenericAgentReportDraft,authorized:()=>Promise<boolean>):Promise<GenericAgentReport>{
  const report:GenericAgentReport={schemaVersion:1,source:'generic-reporter',workspaceId:this.workspaceId,observationId:randomUUID(),...draft,observedAt:Date.now()};
  validateGenericAgentReport(report,this.workspaceId);
  if(Buffer.byteLength(JSON.stringify(report),'utf8')>1024)throw new Error('Generic report exceeds its size limit');
  const root=path.dirname(this.directory);
  await assertHistoryActivityWritable(root,this.workspaceId,draft.evidence?.sessionId);
  if(!await authorized())throw new Error('Report authorization changed');
  return this.locked(async()=>{
  await assertHistoryActivityWritable(root,this.workspaceId,draft.evidence?.sessionId);
  const info=await this.checkedDirectory(false);
  if(!info)throw new Error('Report storage unavailable');
  const temp=path.join(path.dirname(this.directory),'.generic-report-'+randomUUID()+'.tmp');
  const handle=await fs.open(temp,'wx',0o600);
  try{
   try{await handle.writeFile(JSON.stringify(report),'utf8');await handle.sync();}finally{await handle.close();}
   const check=async()=>{
    await assertHistoryActivityWritable(root,this.workspaceId,draft.evidence?.sessionId);
    if(!await authorized())throw new Error('Report authorization changed');
    const current=await this.checkedDirectory(false);
    if(!current||current.dev!==info.dev||current.ino!==info.ino)throw new Error('Report directory changed');
   };
   const names=new Set<string>();
   for await(const entry of await fs.opendir(this.directory)){
    if(entry.name==='.write-lock'&&entry.isDirectory())continue;
    if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(entry.name)||Number(entry.name.slice(0,-5))>=this.capacity||!entry.isFile())
     throw new Error('Unexpected generic report entry');
    names.add(entry.name);
   }
   const start=randomInt(this.capacity);
   for(let i=0;i<this.capacity;i++){
    const name=String((start+i)%this.capacity)+'.json';
    if(names.has(name))continue;
    await check();
    try{await fs.link(temp,path.join(this.directory,name));return report;}
    catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
   }
   // The lock serializes all current writers. Older writers can only link
   // into empty slots, so replacing an occupied slot cannot race their writes.
   let oldest:{file:string;mtime:number;dev:number;ino:number}|undefined;
   for(const name of names){
    const file=path.join(this.directory,name),stat=await fs.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024)throw new Error('Invalid generic report slot');
    if(!oldest||stat.mtimeMs<oldest.mtime||stat.mtimeMs===oldest.mtime&&file<oldest.file)
     oldest={file,mtime:stat.mtimeMs,dev:stat.dev,ino:stat.ino};
   }
   if(!oldest)throw new Error('Generic report storage is empty');
   const slotHandle=await fs.open(oldest.file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   try{
    const stat=await slotHandle.stat();if(!stat.isFile()||stat.size>1024||stat.dev!==oldest.dev||stat.ino!==oldest.ino)
     throw new Error('Generic report slot changed');
    const original=Buffer.alloc(stat.size);let offset=0;
    while(offset<original.length){const read=await slotHandle.read(original,offset,original.length-offset,offset);if(!read.bytesRead)throw new Error('Generic report slot changed');offset+=read.bytesRead;}
    validateGenericAgentReport(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(original)),this.workspaceId);
   }finally{await slotHandle.close();}
   await check();
   const current=await fs.lstat(oldest.file);
   if(!current.isFile()||current.isSymbolicLink()||current.dev!==oldest.dev||current.ino!==oldest.ino||
    current.mtimeMs!==oldest.mtime)throw new Error('Generic report slot changed');
   await fs.rename(temp,oldest.file);
   return report;
  }finally{await fs.unlink(temp).catch(()=>undefined);}
  });
 }
 async entries():Promise<GenericAgentReport[]>{
  if(!await this.checkedDirectory(false))return [];
  const directory=await fs.lstat(this.directory,{bigint:true});assertStableStorageIdentity(directory);
  const checkDirectory=async()=>{
   const current=await fs.lstat(this.directory,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,directory)||
    !same(await fs.realpath(this.directory),this.directory))throw new Error('Report directory changed');
  };
  const result:GenericAgentReport[]=[];
  const ids=new Set<string>();
  for await(const entry of await fs.opendir(this.directory)){
   if(entry.name==='.write-lock'&&entry.isDirectory())continue;
   if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(entry.name)||Number(entry.name.slice(0,-5))>=this.capacity||!entry.isFile())
    throw new Error('Unexpected generic report entry');
   await checkDirectory();
   const file=path.join(this.directory,entry.name),before=await fs.lstat(file,{bigint:true});
   assertStableStorageIdentity(before);
   if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>1024n)throw new Error('Invalid generic report file');
   const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   try{
    const info=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
    if(!info.isFile()||info.nlink!==1n||!located.isFile()||located.isSymbolicLink()||
     !sameStableStorageIdentity(info,before)||!sameStableStorageIdentity(info,located)||info.size!==before.size||
     !same(await fs.realpath(file),file)||process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),file))
     throw new Error('Report changed');
    const bytes=Buffer.alloc(Number(info.size));let offset=0;
    while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Report changed');offset+=read.bytesRead;}
    const after=await handle.stat({bigint:true});await checkDirectory();
    if(after.size!==info.size||after.mtimeNs!==info.mtimeNs||after.ctimeNs!==info.ctimeNs)throw new Error('Report changed');
    const value=decodeGenericAgentSlot('generic-agent-reports-v1/'+entry.name,bytes,this.workspaceId);
    if(ids.has(value.observationId))throw new Error('Duplicate generic report');
    ids.add(value.observationId);result.push(value);
   }finally{await handle.close();}
  }
  await checkDirectory();
  return result.sort((a,b)=>b.observedAt-a.observedAt||a.observationId.localeCompare(b.observationId));
 }
}

/** Preview binds confirmation to the selected local store, policy and sanitized report. */
export async function manageGenericAgentReport(config:InspectionConfig,input:unknown,confirmation?:string,ensurePolicy?:()=>Promise<void>):
 Promise<{draft:GenericAgentReportDraft;confirmation:string;report?:GenericAgentReport}>{
 const draft=genericAgentDraft(config.workspaceId,input);
 const verify=async()=>{if(draft.evidence&&!await verifyGenericAgentEvidence(config,draft.evidence))throw new Error('Generic report evidence is unavailable or excluded');};
 await verify();
 const expected=digest(JSON.stringify(['generic-report-v1',config.directory,config.workspaceId,config.patterns,config.rootPrefixes,draft,...(config.singleRoot===true?['single-root']:[])]));
 if(confirmation===undefined)return {draft,confirmation:expected};
 if(confirmation!==expected)throw new Error('Generic report confirmation does not match');
 const report=await new GenericAgentReportStore(config.directory,config.workspaceId).append(draft,async()=>{await ensurePolicy?.();await verify();return true;});
 return {draft,confirmation:expected,report};
}
