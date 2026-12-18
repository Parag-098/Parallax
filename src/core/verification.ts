import { reclaimDeadWriterLock } from './reclaimWriterLock';
import { publishDurableSidecar } from './durableSidecar';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { constants as fsConstants } from 'fs';
import * as os from 'os';
import { hashContent } from './content';
import { VerificationEvidence, validateVerificationEvidence, sameVerificationFileIdentity } from './verificationEvidence';
import { assertHistoryImportComplete } from './store';

export type VerificationProcessResult='passed'|'failed'|'cancelled'|'timed-out'|'error';
export type VerificationStateRelation='exact'|'spanned'|'incomplete';

export interface VerificationState {
 fingerprint:string;
 complete:boolean;
 files:number;
 omitted:number;
}

/** The recorded result of a user-confirmed selective recovery. */
export interface RecoveryVerificationReference {
 sessionId:string;
 sequence:number;
 targetHash:string|null;
}

/** Optional association kept outside the version-1 verification records. */
export interface VerificationRecoveryLink {
 schemaVersion:1;
 kind:'recovery-link';
 runId:string;
 workspaceId:string;
 sessionId:string;
 beforeFingerprint:string;
 references:RecoveryVerificationReference[];
 linkedAt:number;
}

export function matchesRecoveryVerificationReference(
 reference:RecoveryVerificationReference,
 event:{sessionId:string;sequence:number;kind:string;path?:string;contentHash?:string}|undefined,
 manifest:Readonly<Record<string,string>>,
 sessionId:string|undefined,
 sequence:number
):boolean{
 return !!event&&sessionId===reference.sessionId&&sequence>=reference.sequence&&
  event.sessionId===reference.sessionId&&event.sequence===reference.sequence&&typeof event.path==='string'&&
  (reference.targetHash===null
   ?event.kind==='delete'&&!Object.prototype.hasOwnProperty.call(manifest,event.path)
   :(event.kind==='modify'||event.kind==='create')&&event.contentHash===reference.targetHash&&
    Object.prototype.hasOwnProperty.call(manifest,event.path)&&manifest[event.path]===reference.targetHash);
}

export interface VerificationRunStarted {
 schemaVersion:1;
 kind:'started';
 runId:string;
 workspaceId:string;
 sessionId?:string;
 profileId:string;
 profileFingerprint?:string;
 startedAt:number;
 before:VerificationState;
}

export interface VerificationRunCompleted {
 schemaVersion:1;
 kind:'completed';
 runId:string;
 workspaceId:string;
 profileId:string;
 endedAt:number;
 durationMs:number;
 result:VerificationProcessResult;
 exitCode?:number;
 after?:VerificationState;
 stateRelation:VerificationStateRelation;
}

export type VerificationEntry=VerificationRunStarted|VerificationRunCompleted;

export interface VerificationRunSummary {
 runId:string;
 workspaceId:string;
 sessionId?:string;
 profileId:string;
 profileFingerprint?:string;
 recovery?:RecoveryVerificationReference[];
 startedAt:number;
 endedAt?:number;
 durationMs?:number;
 result:'interrupted'|VerificationProcessResult;
 exitCode?:number;
 before:VerificationState;
 after?:VerificationState;
 stateRelation:VerificationStateRelation;
 status:'passed-same-endpoints'|'failed'|'stale'|'inconclusive';
}

/** Links a verification endpoint to an exact point in the local event stream. */
export interface VerificationHistoryLink {
 schemaVersion:1;
 kind:'endpoint-link';
 runId:string;
 workspaceId:string;
 phase:'before'|'after';
 sessionId:string;
 sequence:number;
 /** Missing only on prototype links written before root-count metadata existed. */
 rootCount?:number;
 fingerprint:string;
 linkedAt:number;
}

export interface VerificationStoreLimits {maxEntries?:number;maxBytes?:number;}

const HASH=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESULTS=new Set<VerificationProcessResult>(['passed','failed','cancelled','timed-out','error']);
const RELATIONS=new Set<VerificationStateRelation>(['exact','spanned','incomplete']);
const DEFAULT_MAX_ENTRIES=5000;
const DEFAULT_MAX_BYTES=8*1024*1024;

export function canonicalManifestFingerprint(files:Readonly<Record<string,string>>):string{
 const entries=Object.entries(files);
 for(const [relative,hash] of entries){if(!validRelativePath(relative)||!HASH.test(hash))throw new Error('Invalid workspace manifest entry');}
 entries.sort(([a],[b])=>a<b?-1:a>b?1:0);
 return hashContent(JSON.stringify(entries));
}

export function createVerificationState(files:Readonly<Record<string,string>>,complete:boolean,omitted:number):VerificationState{
 if(!Number.isSafeInteger(omitted)||omitted<0)throw new Error('Invalid omission count');
 return{fingerprint:canonicalManifestFingerprint(files),complete,files:Object.keys(files).length,omitted};
}

export function verificationStateRelation(before:VerificationState,after:VerificationState|undefined):VerificationStateRelation{
 if(!after||!before.complete||!after.complete)return'incomplete';
 return before.fingerprint===after.fingerprint?'exact':'spanned';
}

export function summarizeVerificationEntries(entries:readonly VerificationEntry[]):VerificationRunSummary[]{
 const starts=new Map<string,VerificationRunStarted>(),completed=new Map<string,VerificationRunCompleted>();
 for(const entry of entries){
  validateVerificationEntry(entry);
  if(entry.kind==='started'){if(starts.has(entry.runId))throw new Error('Duplicate verification start record');starts.set(entry.runId,entry);}
  else{if(completed.has(entry.runId))throw new Error('Duplicate verification completion record');completed.set(entry.runId,entry);}
 }
 for(const entry of completed.values())if(!starts.has(entry.runId))throw new Error('Verification completion has no matching start record');
 return[...starts.values()].map(start=>{
  const end=completed.get(start.runId);
  if(end&&(start.workspaceId!==end.workspaceId||start.profileId!==end.profileId||end.endedAt<start.startedAt))throw new Error('Verification records do not match');
  const result:'interrupted'|VerificationProcessResult=end?.result??'interrupted',relation=end?.stateRelation??'incomplete';
  const status:VerificationRunSummary['status']=result==='failed'&&relation==='exact'?'failed':result==='passed'&&relation==='exact'?'passed-same-endpoints':result==='passed'&&relation==='spanned'?'stale':'inconclusive';
  if(end?.stateRelation==='exact'&&(!start.before.complete||!end.after?.complete||start.before.fingerprint!==end.after.fingerprint))throw new Error('Exact verification does not match its workspace fingerprints');
  if(end?.stateRelation==='spanned'&&(!start.before.complete||!end.after?.complete||start.before.fingerprint===end.after.fingerprint))throw new Error('Spanned verification does not match its workspace fingerprints');
  return{runId:start.runId,workspaceId:start.workspaceId,...(start.sessionId?{sessionId:start.sessionId}:{}),profileId:start.profileId,...(start.profileFingerprint?{profileFingerprint:start.profileFingerprint}:{}),startedAt:start.startedAt,...(end?{endedAt:end.endedAt,durationMs:end.durationMs}:{}),result,...(end?.exitCode!==undefined?{exitCode:end.exitCode}:{}),before:start.before,...(end?.after?{after:end.after}:{}),stateRelation:relation,status};
 }).sort((a,b)=>b.startedAt-a.startedAt);
}

export class VerificationStore {
 private queue:Promise<unknown>=Promise.resolve();
 private readonly file:string;
 private readonly historyLinksFile:string;
 private readonly recoveryLinksFile:string;
 private readonly lockFile:string;
 private readonly reclaimDir:string;
 private readonly maxEntries:number;
 private readonly maxBytes:number;
 private readonly maxHistoryLinkEntries:number;

 /** Bind production writes to the history store even for legacy stores without schema.json. */
 static forHistory(historyRoot:string,workspaceId:string,limits:VerificationStoreLimits={}):VerificationStore{
  if(!path.isAbsolute(historyRoot))throw new Error('Invalid verification history location');
  const resolved=path.resolve(historyRoot);
  return new VerificationStore(path.join(resolved,'verification'),workspaceId,limits,resolved);
 }

 constructor(private readonly root:string,readonly workspaceId:string,limits:VerificationStoreLimits={},
  private readonly historyRoot?:string){
  if(!HASH.test(workspaceId))throw new Error('Invalid verification workspace identity');
  this.file=path.join(root,'verification-v1.jsonl');
  this.historyLinksFile=path.join(root,'verification-history-links-v1.jsonl');
  this.recoveryLinksFile=path.join(root,'verification-recovery-links-v1.jsonl');
  this.lockFile=`${this.file}.lock`;this.reclaimDir=`${this.lockFile}.reclaim`;
  this.maxEntries=limits.maxEntries??DEFAULT_MAX_ENTRIES;
  this.maxBytes=limits.maxBytes??DEFAULT_MAX_BYTES;
  this.maxHistoryLinkEntries=Math.min(10_000,Math.max(2,this.maxEntries*2));
  if(!Number.isSafeInteger(this.maxEntries)||this.maxEntries<2||!Number.isSafeInteger(this.maxBytes)||this.maxBytes<1024)throw new Error('Invalid verification storage limits');
 }

 private serialize<T>(task:()=>Promise<T>):Promise<T>{const result=this.queue.then(task,task);this.queue=result.catch(()=>undefined);return result;}

 private async withFileLock<T>(task:()=>Promise<T>):Promise<T>{
  const token=randomUUID(),hostname=os.hostname();await fs.mkdir(this.root,{recursive:true});let acquired=false;
  for(let attempt=0;attempt<80;attempt++){
   let handle;
   try{handle=await fs.open(this.lockFile,'wx');try{await handle.writeFile(JSON.stringify({token,pid:process.pid,host:hostname,heartbeat:Date.now()}));}catch(error){await handle.close();await fs.unlink(this.lockFile).catch(()=>undefined);throw error;}await handle.close();acquired=true;break;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await this.reclaimStaleLock();await new Promise<void>(resolve=>setTimeout(resolve,50));}
  }
  if(!acquired)throw new Error('Verification history is being updated by another Parallax window');
  try{
   // Maintenance can be interrupted after publishing a marker and releasing
   // the writer lock. Check every fence while holding the lock before changing rows.
   const directory=path.resolve(this.root),name=path.basename(directory);
   const history=this.historyRoot??((process.platform==='win32'?name.toLowerCase()==='verification':name==='verification')?path.dirname(directory):undefined);
   if(history){
    try{
     await fs.lstat(path.join(history,'.parallax-history-deletion-pending'));
     throw new Error('History deletion is pending; restore the retained history backup before updating verification');
    }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    await assertHistoryImportComplete(history);
   }
   return await task();
  }
  finally{try{const owner=JSON.parse(await fs.readFile(this.lockFile,'utf8')) as {token?:string};if(owner.token===token)await fs.unlink(this.lockFile);}catch{/* A replacement lock belongs to another process. */}}
 }

 private async reclaimStaleLock():Promise<void>{await reclaimDeadWriterLock(this.lockFile,this.reclaimDir);}

 /** Recheck a queued start after acquiring the shared writer lock. Standalone
  * verification stores without a Parallax schema retain their existing behavior.
  */
 private async assertHistorySession(sessionId:string):Promise<void>{
  const directory=path.resolve(this.root),name=path.basename(directory);
  if(!this.historyRoot&&!(process.platform==='win32'?name.toLowerCase()==='verification':name==='verification'))return;
  const parent=this.historyRoot??path.dirname(directory);
  if(!this.historyRoot){
   try{await fs.lstat(path.join(parent,'schema.json'));}
   catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  }
  const file=path.join(parent,'session-'+sessionId+'.json');
  let located:Awaited<ReturnType<typeof fs.lstat>>;
  try{located=await fs.lstat(file,{bigint:true});}
  catch(error){
   if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('Verification session was deleted; start a new verification in the current session');
   throw error;
  }
  if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||located.size>4096n)
   throw new Error('Verification session is unavailable');
  let handle:Awaited<ReturnType<typeof fs.open>>;
  try{handle=await fs.open(file,fsConstants.O_RDONLY|(process.platform==='win32'?0:(fsConstants.O_NOFOLLOW??0)|(fsConstants.O_NONBLOCK??0)));}
  catch(error){
   if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('Verification session was deleted; start a new verification in the current session');
   throw error;
  }
  try{
   const info=await handle.stat({bigint:true}),current=await fs.lstat(file,{bigint:true});
   const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
   if(!info.isFile()||info.nlink!==1n||info.size>4096n||!current.isFile()||current.isSymbolicLink()||
    !sameVerificationFileIdentity(info,located)||!sameVerificationFileIdentity(info,current)||!same(await fs.realpath(file),file))throw new Error('Verification session is unavailable');
   const bytes=Buffer.alloc(Number(info.size));let offset=0;
   while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Verification session changed');offset+=read.bytesRead;}
   const after=await handle.stat({bigint:true}),value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   if(after.size!==info.size||after.mtimeNs!==info.mtimeNs||after.ctimeNs!==info.ctimeNs||!value||typeof value!=='object'||
    (value as {id?:unknown}).id!==sessionId||(value as {workspaceId?:unknown}).workspaceId!==this.workspaceId)
    throw new Error('Verification session is unavailable');
  }finally{await handle.close();}
 }

 private async readRaw():Promise<string>{
  let handle;try{handle=await fs.open(this.file,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return'';throw error;}
  try{
   const before=await handle.stat();if(!before.isFile()||before.size>this.maxBytes)throw new Error('Verification history exceeds its storage limit');
   const bytes=Buffer.alloc(before.size);let offset=0;while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(read.bytesRead===0)throw new Error('Verification history changed while it was being read');offset+=read.bytesRead;}
   const after=await handle.stat();if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new Error('Verification history changed while it was being read');
   return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }finally{await handle.close();}
 }

 async append(entry:VerificationEntry):Promise<void>{
  validateVerificationEntry(entry);
  if(entry.workspaceId!==this.workspaceId)throw new Error('Verification record belongs to another workspace');
  const serialized=JSON.stringify(entry)+'\n';
  if(Buffer.byteLength(serialized,'utf8')>16*1024)throw new Error('Verification record exceeds the size limit');
  return this.serialize(()=>this.withFileLock(async()=>{
   if(entry.kind==='started'&&entry.sessionId)await this.assertHistorySession(entry.sessionId);
   await fs.mkdir(this.root,{recursive:true});
   for(const name of await fs.readdir(this.root)){if(name.startsWith('verification-v1.jsonl.')&&name.endsWith('.tmp'))await fs.unlink(path.join(this.root,name)).catch(()=>undefined);}
   let existing=await this.readRaw();
   if(Buffer.byteLength(existing,'utf8')>this.maxBytes)throw new Error('Verification history exceeds its storage limit');
   if(existing&&!existing.endsWith('\n')){const lastLine=existing.lastIndexOf('\n');existing=lastLine<0?'':existing.slice(0,lastLine+1);}
   const entries=existing.split('\n').filter(Boolean).map(line=>parseEntry(line));
   if(entries.some(parsed=>parsed.workspaceId!==this.workspaceId))throw new Error('Verification history contains a record for another workspace');
   entries.push(entry);summarizeVerificationEntries(entries);
   const contentFor=(rows:readonly VerificationEntry[]):string=>rows.length?rows.map(row=>JSON.stringify(row)).join('\n')+'\n':'';
   while(entries.length>this.maxEntries||Buffer.byteLength(contentFor(entries),'utf8')>this.maxBytes){const oldestRun=entries[0]?.runId;if(!oldestRun)break;for(let index=entries.length-1;index>=0;index--)if(entries[index]!.runId===oldestRun)entries.splice(index,1);}
   if(!entries.some(row=>row.runId===entry.runId))throw new Error('Verification history limits cannot retain this run');
   summarizeVerificationEntries(entries);
   const content=contentFor(entries);
   await publishDurableSidecar(this.file,content);
  }));
 }

 async entries():Promise<VerificationEntry[]>{
  const raw=await this.readRaw();if(!raw)return[];
  if(Buffer.byteLength(raw,'utf8')>this.maxBytes)throw new Error('Verification history exceeds its storage limit');
  const lines=raw.split('\n');if(lines.at(-1)==='')lines.pop();
  if(lines.length>this.maxEntries)throw new Error('Verification history exceeds its record limit');
  const parsed:VerificationEntry[]=[];
  for(let index=0;index<lines.length;index++){
   const line=lines[index]!;if(!line)continue;
   try{const entry=parseEntry(line);if(entry.workspaceId!==this.workspaceId)throw new Error('Verification history contains a record for another workspace');parsed.push(entry);}
   catch(error){if(index===lines.length-1&&!raw.endsWith('\n'))break;throw error;}
  }
  return parsed;
 }

 async appendHistoryLink(link:VerificationHistoryLink):Promise<void>{
  validateVerificationHistoryLink(link);if(link.rootCount===undefined)throw new Error('New verification history links require root-count metadata');if(link.workspaceId!==this.workspaceId)throw new Error('Verification history link belongs to another workspace');
  return this.serialize(()=>this.withFileLock(async()=>{
   for(const name of await fs.readdir(this.root)){if(name.startsWith('verification-history-links-v1.jsonl.')&&name.endsWith('.tmp'))await fs.unlink(path.join(this.root,name)).catch(()=>undefined);}
   const entries=await this.entries(),start=entries.find((entry):entry is VerificationRunStarted=>entry.kind==='started'&&entry.runId===link.runId),end=entries.find((entry):entry is VerificationRunCompleted=>entry.kind==='completed'&&entry.runId===link.runId);
   if(!start||start.workspaceId!==link.workspaceId||start.sessionId!==link.sessionId)throw new Error('Verification history link has no matching recorded session');
   const expected=link.phase==='before'?start.before.fingerprint:end?.after?.fingerprint;
   if(expected===undefined||expected!==link.fingerprint)throw new Error('Verification history link does not match its recorded endpoint');
   const links=await this.readHistoryLinks();const duplicate=links.find(row=>row.runId===link.runId&&row.phase===link.phase);
   if(duplicate){if(JSON.stringify(duplicate)===JSON.stringify(link))return;throw new Error('Verification endpoint already has a different history link');}
   links.push(link);
   const contentFor=(rows:readonly VerificationHistoryLink[]):string=>rows.length?rows.map(row=>JSON.stringify(row)).join('\n')+'\n':'';
   while(links.length>this.maxHistoryLinkEntries||Buffer.byteLength(contentFor(links),'utf8')>this.maxBytes){
    const oldestRun=links.reduce((oldest,row)=>!oldest||row.linkedAt<oldest.linkedAt?row:oldest,undefined as VerificationHistoryLink|undefined)?.runId;
    if(!oldestRun||oldestRun===link.runId)throw new Error('Verification history-link limits cannot retain this endpoint');
    for(let index=links.length-1;index>=0;index--)if(links[index]!.runId===oldestRun)links.splice(index,1);
   }
   const content=contentFor(links);
   await publishDurableSidecar(this.historyLinksFile,content);
  }));
 }

 async historyLinks(runId?:string):Promise<VerificationHistoryLink[]>{
  if(runId!==undefined&&!UUID.test(runId))throw new Error('Invalid verification run identifier');
  const [links,entries]=await Promise.all([this.readHistoryLinks(),this.entries()]),starts=new Map<string,VerificationRunStarted>(),ends=new Map<string,VerificationRunCompleted>();
  for(const entry of entries)if(entry.kind==='started')starts.set(entry.runId,entry);else ends.set(entry.runId,entry);
  return links.filter(link=>{
   const start=starts.get(link.runId);if(!start)return false;
   if(start.workspaceId!==link.workspaceId||start.sessionId!==link.sessionId)throw new Error('Verification history link does not match its recorded session');
   if(link.phase==='before'&&start.before.fingerprint!==link.fingerprint)throw new Error('Verification history link does not match its recorded endpoint');
   if(link.phase==='after'){const end=ends.get(link.runId);if(!end)return false;if(end.after?.fingerprint!==link.fingerprint)throw new Error('Verification history link does not match its recorded endpoint');}
   return runId===undefined||link.runId===runId;
  });
 }

 private async readHistoryLinks():Promise<VerificationHistoryLink[]>{
  let handle;try{handle=await fs.open(this.historyLinksFile,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
  let raw:string;
  try{const before=await handle.stat();if(!before.isFile()||before.size>this.maxBytes)throw new Error('Verification history links exceed their storage limit');const bytes=Buffer.alloc(before.size);let offset=0;while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Verification history links changed while being read');offset+=read.bytesRead;}const after=await handle.stat();if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new Error('Verification history links changed while being read');raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}finally{await handle.close();}
  const lines=raw.split('\n');if(lines.at(-1)==='')lines.pop();if(lines.length>this.maxHistoryLinkEntries)throw new Error('Verification history links exceed their record limit');const parsed:VerificationHistoryLink[]=[],seen=new Set<string>();
  for(let index=0;index<lines.length;index++){const line=lines[index]!;if(!line)continue;try{const value=JSON.parse(line) as unknown;validateVerificationHistoryLink(value);if(value.workspaceId!==this.workspaceId)throw new Error('Verification history link belongs to another workspace');const key=`${value.runId}:${value.phase}`;if(seen.has(key))throw new Error('Duplicate verification endpoint link');seen.add(key);parsed.push(value);}catch(error){if(index===lines.length-1&&!raw.endsWith('\n'))break;throw error;}}
  return parsed;
 }

 async appendRecoveryLink(link:VerificationRecoveryLink):Promise<void>{
  validateVerificationRecoveryLink(link);
  if(link.workspaceId!==this.workspaceId)throw new Error('Recovery link belongs to another workspace');
  return this.serialize(()=>this.withFileLock(async()=>{
   const entries=await this.entries(),start=entries.find((entry):entry is VerificationRunStarted=>entry.kind==='started'&&entry.runId===link.runId);
   const before=(await this.historyLinks(link.runId)).find(row=>row.phase==='before');
   if(!start||start.sessionId!==link.sessionId||!start.before.complete||start.before.fingerprint!==link.beforeFingerprint||
    !before||before.fingerprint!==link.beforeFingerprint||before.sessionId!==link.sessionId||before.rootCount===undefined||
    link.references.some(ref=>ref.sequence>before.sequence))
    throw new Error('Recovery link requires a matching complete verification endpoint');
   const links=await this.readRecoveryLinks(),duplicate=links.find(row=>row.runId===link.runId);
   if(duplicate){if(JSON.stringify(duplicate)===JSON.stringify(link))return;throw new Error('Verification already has a different recovery link');}
   links.push(link);
   const contentFor=():string=>links.length?links.map(row=>JSON.stringify(row)).join('\n')+'\n':'';
   while(links.length>this.maxEntries||Buffer.byteLength(contentFor(),'utf8')>this.maxBytes){
    const oldest=links.reduce((a,b)=>a.linkedAt<=b.linkedAt?a:b);
    if(oldest.runId===link.runId)throw new Error('Recovery link exceeds storage limits');
    links.splice(links.indexOf(oldest),1);
   }
   for(const name of await fs.readdir(this.root))if(name.startsWith('verification-recovery-links-v1.jsonl.')&&name.endsWith('.tmp'))await fs.unlink(path.join(this.root,name)).catch(()=>undefined);
   await publishDurableSidecar(this.recoveryLinksFile,contentFor());
  }));
 }

 async recoveryLinks():Promise<VerificationRecoveryLink[]>{
  const links=await this.readRecoveryLinks();if(!links.length)return[];
  const [entries,history]=await Promise.all([this.entries(),this.historyLinks()]);
  const starts=new Map(entries.filter((entry):entry is VerificationRunStarted=>entry.kind==='started').map(entry=>[entry.runId,entry]));
  return links.filter(link=>{
   const start=starts.get(link.runId);if(!start)return false;
   const before=history.find(row=>row.runId===link.runId&&row.phase==='before');
   if(start.sessionId!==link.sessionId||!start.before.complete||start.before.fingerprint!==link.beforeFingerprint||
    !before||before.sessionId!==link.sessionId||before.fingerprint!==link.beforeFingerprint||before.rootCount===undefined||
    link.references.some(ref=>ref.sequence>before.sequence))return false;
   return true;
  });
 }

 private async readRecoveryLinks():Promise<VerificationRecoveryLink[]>{
  let located;try{located=await fs.lstat(this.recoveryLinksFile,{bigint:true});}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
  if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||located.size>BigInt(this.maxBytes))throw new Error('Unsafe recovery links file');
  let handle;try{handle=await fs.open(this.recoveryLinksFile,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
  let raw:string;
  try{
   const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
   const rootInfo=await fs.lstat(this.root);
   if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw new Error('Unsafe recovery links directory');
   const canonicalRoot=await fs.realpath(this.root),canonicalFile=path.join(canonicalRoot,path.basename(this.recoveryLinksFile));
   const before=await handle.stat({bigint:true});if(!before.isFile()||before.nlink!==1n||!sameVerificationFileIdentity(before,located)||
    before.size!==located.size||!same(await fs.realpath(this.recoveryLinksFile),canonicalFile)||
    process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),canonicalFile))
    throw new Error('Recovery links file changed');
   const bytes=Buffer.alloc(Number(before.size));let offset=0;
   while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Recovery links changed while being read');offset+=read.bytesRead;}
   const after=await handle.stat({bigint:true});if(after.nlink!==1n||after.size!==before.size||after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs||
    (await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Recovery links changed while being read');
   raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }finally{await handle.close();}
  const lines=raw.split('\n');if(lines.at(-1)==='')lines.pop();
  if(lines.length>this.maxEntries)throw new Error('Recovery links exceed their record limit');
  const links:VerificationRecoveryLink[]=[],seen=new Set<string>();
  for(const line of lines){if(!line)continue;const value:unknown=JSON.parse(line);validateVerificationRecoveryLink(value);
   if(value.workspaceId!==this.workspaceId||seen.has(value.runId))throw new Error('Invalid or duplicate recovery link');
   seen.add(value.runId);links.push(value);
  }
  return links;
 }

 async runs():Promise<VerificationRunSummary[]>{
  const runs=summarizeVerificationEntries(await this.entries());
  // Optional sidecar corruption must leave ordinary verification history readable.
  const links=await this.recoveryLinks().catch(()=>[] as VerificationRecoveryLink[]);
  const byRun=new Map(links.map(link=>[link.runId,link.references]));
  return runs.map(run=>byRun.has(run.runId)?{...run,recovery:byRun.get(run.runId)}:run);
 }

 /** Optional evidence remains in an additive sidecar for older v1 readers. */
 private async readEvidence():Promise<VerificationEvidence[]>{
  const file=path.join(this.root,'verification-evidence-v1.jsonl');let located;
  try{located=await fs.lstat(file,{bigint:true});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
  if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||located.size>BigInt(this.maxBytes))throw new Error('Unsafe verification evidence file');
  const handle=await fs.open(file,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));let raw:string;
  try{
   const before=await handle.stat({bigint:true});if(!before.isFile()||before.nlink!==1n||!sameVerificationFileIdentity(before,located)||before.size!==located.size)throw new Error('Verification evidence changed');
   const bytes=Buffer.alloc(Number(before.size));let offset=0;while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Verification evidence changed');offset+=read.bytesRead;}
   const after=await handle.stat({bigint:true});if(after.size!==before.size||after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs)throw new Error('Verification evidence changed');
   raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }finally{await handle.close();}
  const lines=raw.split('\n').filter(Boolean);if(lines.length>this.maxEntries)throw new Error('Verification evidence exceeds its record limit');
  const rows:VerificationEvidence[]=[],seen=new Set<string>();for(const line of lines){const row:unknown=JSON.parse(line);validateVerificationEvidence(row);if(row.workspaceId!==this.workspaceId||seen.has(row.runId))throw new Error('Invalid verification evidence identity');seen.add(row.runId);rows.push(row);}return rows;
 }

 async appendEvidence(evidence:VerificationEvidence):Promise<void>{
  validateVerificationEvidence(evidence);if(evidence.workspaceId!==this.workspaceId)throw new Error('Verification evidence belongs to another workspace');
  return this.serialize(()=>this.withFileLock(async()=>{
   const entries=await this.entries();if(!entries.some(row=>row.kind==='completed'&&row.runId===evidence.runId))throw new Error('Verification evidence requires a completed run');
   const rows=await this.readEvidence(),duplicate=rows.find(row=>row.runId===evidence.runId);
   if(duplicate){if(JSON.stringify(duplicate)===JSON.stringify(evidence))return;throw new Error('Verification evidence already exists');}
   rows.push(evidence);const render=()=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
   while(rows.length>this.maxEntries||Buffer.byteLength(render(),'utf8')>this.maxBytes){if(rows[0]===evidence)throw new Error('Verification evidence exceeds storage limits');rows.shift();}
   const file=path.join(this.root,'verification-evidence-v1.jsonl');
   await publishDurableSidecar(file,render());
  }));
 }

 async evidence(runId:string):Promise<VerificationEvidence|undefined>{
  if(!UUID.test(runId))throw new Error('Invalid verification run identifier');
  const rows=await this.readEvidence(),row=rows.find(item=>item.runId===runId);if(!row)return undefined;
  return (await this.entries()).some(entry=>entry.kind==='completed'&&entry.runId===runId)?row:undefined;
 }

 async evidenceRecords():Promise<VerificationEvidence[]>{
  const [rows,entries]=await Promise.all([this.readEvidence(),this.entries()]);
  const completed=new Set(entries.filter(entry=>entry.kind==='completed').map(entry=>entry.runId));
  return rows.filter(row=>completed.has(row.runId));
 }
}

export function validateVerificationHistoryLink(value:unknown):asserts value is VerificationHistoryLink{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid verification history link');
 const link=value as Record<string,unknown>;
 if(!hasOnlyKeys(link,['schemaVersion','kind','runId','workspaceId','phase','sessionId','sequence','rootCount','fingerprint','linkedAt'])||link.schemaVersion!==1||link.kind!=='endpoint-link'||typeof link.runId!=='string'||!UUID.test(link.runId)||typeof link.workspaceId!=='string'||!HASH.test(link.workspaceId)||!(link.phase==='before'||link.phase==='after')||typeof link.sessionId!=='string'||!UUID.test(link.sessionId)||!Number.isSafeInteger(link.sequence)||Number(link.sequence)<0||link.rootCount!==undefined&&(!Number.isSafeInteger(link.rootCount)||Number(link.rootCount)<1||Number(link.rootCount)>1000)||typeof link.fingerprint!=='string'||!HASH.test(link.fingerprint)||!Number.isSafeInteger(link.linkedAt)||Number(link.linkedAt)<0)throw new Error('Invalid verification history link');
}

export function validateVerificationRecoveryLink(value:unknown):asserts value is VerificationRecoveryLink{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid recovery verification link');
 const link=value as Record<string,unknown>;
 if(!hasOnlyKeys(link,['schemaVersion','kind','runId','workspaceId','sessionId','beforeFingerprint','references','linkedAt'])||
  link.schemaVersion!==1||link.kind!=='recovery-link'||typeof link.runId!=='string'||!UUID.test(link.runId)||
  typeof link.workspaceId!=='string'||!HASH.test(link.workspaceId)||typeof link.sessionId!=='string'||!UUID.test(link.sessionId)||
  typeof link.beforeFingerprint!=='string'||!HASH.test(link.beforeFingerprint)||!Number.isSafeInteger(link.linkedAt)||Number(link.linkedAt)<0||
  !Array.isArray(link.references)||link.references.length<1||link.references.length>32)throw new Error('Invalid recovery verification link');
 const sequences=new Set<number>();
 for(const ref of link.references){
  if(!ref||typeof ref!=='object'||Array.isArray(ref)||!hasOnlyKeys(ref,['sessionId','sequence','targetHash'])||
   ref.sessionId!==link.sessionId||!Number.isSafeInteger(ref.sequence)||ref.sequence<1||ref.sequence>=Number.MAX_SAFE_INTEGER||
   !(ref.targetHash===null||typeof ref.targetHash==='string'&&HASH.test(ref.targetHash))||sequences.has(ref.sequence))
   throw new Error('Invalid recovery verification reference');
  sequences.add(ref.sequence);
 }
}

export function validateVerificationEntry(value:unknown):asserts value is VerificationEntry{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid verification record');
 const record=value as Record<string,unknown>;
 if(record.schemaVersion!==1||typeof record.runId!=='string'||!UUID.test(record.runId)||typeof record.workspaceId!=='string'||!HASH.test(record.workspaceId)||typeof record.profileId!=='string'||!ID.test(record.profileId))throw new Error('Invalid verification record identity');
 if(record.kind==='started'){
  if(!hasOnlyKeys(record,['schemaVersion','kind','runId','workspaceId','sessionId','profileId','profileFingerprint','startedAt','before']))throw new Error('Unknown verification start record field');
  if(record.profileFingerprint!==undefined&&(typeof record.profileFingerprint!=='string'||!HASH.test(record.profileFingerprint)))throw new Error('Invalid verification profile fingerprint');
  if(record.sessionId!==undefined&&(typeof record.sessionId!=='string'||!UUID.test(record.sessionId))||typeof record.startedAt!=='number'||!Number.isSafeInteger(record.startedAt)||!validState(record.before))throw new Error('Invalid verification start record');
 }else if(record.kind==='completed'){
  if(!hasOnlyKeys(record,['schemaVersion','kind','runId','workspaceId','profileId','endedAt','durationMs','result','exitCode','after','stateRelation']))throw new Error('Unknown verification completion record field');
  if(typeof record.endedAt!=='number'||!Number.isSafeInteger(record.endedAt)||typeof record.durationMs!=='number'||!Number.isSafeInteger(record.durationMs)||record.durationMs<0||typeof record.result!=='string'||!RESULTS.has(record.result as VerificationProcessResult)||typeof record.stateRelation!=='string'||!RELATIONS.has(record.stateRelation as VerificationStateRelation))throw new Error('Invalid verification completion record');
  if(record.exitCode!==undefined&&(typeof record.exitCode!=='number'||!Number.isSafeInteger(record.exitCode)||record.exitCode< -2147483648||record.exitCode>4294967295))throw new Error('Invalid verification exit status');
  if(record.result==='passed'&&record.exitCode!==0||record.result==='failed'&&(record.exitCode===undefined||record.exitCode===0))throw new Error('Verification process result does not match its exit status');
  if(record.after!==undefined&&!validState(record.after))throw new Error('Invalid verification after-state');
  if(record.stateRelation==='exact'&&(!record.after||!(record.after as VerificationState).complete))throw new Error('Exact verification must include a complete after-state');
 }else throw new Error('Unknown verification record kind');
}

function validState(value:unknown):value is VerificationState{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const state=value as Partial<VerificationState>;
 return hasOnlyKeys(value as Record<string,unknown>,['fingerprint','complete','files','omitted'])&&HASH.test(String(state.fingerprint))&&typeof state.complete==='boolean'&&Number.isSafeInteger(state.files)&&state.files!>=0&&Number.isSafeInteger(state.omitted)&&state.omitted!>=0&&!(state.complete&&state.omitted!>0);
}

function hasOnlyKeys(value:Record<string,unknown>,allowed:readonly string[]):boolean{return Object.keys(value).every(key=>allowed.includes(key));}

function validRelativePath(value:string):boolean{return value.length>0&&value.length<=4096&&!value.includes('\\')&&!value.startsWith('/')&&!value.split('/').some(part=>part===''||part==='.'||part==='..');}

function parseEntry(line:string):VerificationEntry{const value=JSON.parse(line) as unknown;validateVerificationEntry(value);return value;}
