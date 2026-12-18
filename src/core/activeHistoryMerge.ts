import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { combineHistoryArchives } from './historyArchiveMerge';
import { inspectHistoryArchive, prepareHistoryArchive, previewHistoryArchiveSource } from './historyArchive';
import { withExclusiveHistoryMaintenance } from './historyMaintenanceLease';
import { withExclusiveSidecarMaintenance } from './sidecarMaintenanceLease';
import { createMaintenanceDirectoryGuard, createVerifiedDirectory, directoryIdentity, unlinkVerified, withVerifiedMaintenanceDirectory } from './storageGarbageCollection';
import { WindowsMaintenanceSession } from './windowsMaintenanceNative';
import { runWithCleanup } from './runWithCleanup';
import { assertStableStorageIdentity } from './storageIdentity';
import type { HistoryStore } from './store';
import type { InspectionConfig } from './localInspection';

const PENDING='.parallax-history-merge-pending';
const MAX_FILE=32*1024*1024;
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
type NamedBytes={name:string;bytes:Buffer};
type SourceFile={name:string;digest:string};
type Journal={version:1|2;workspaceId:string;patterns:string[];rootPrefixes:string[];rootDev:number|string;rootIno:number|string;
 originalDigest:string;incomingDigest:string;sourceFiles:SourceFile[];confirmation:string};

/** Keep the same lock order as deletion and compaction. Sidecar writers check
 * the pending marker under their own locks, so acquire every lock before
 * publishing that marker and retain them until publication or failure ends. */
async function withMergeMaintenance<T>(config:InspectionConfig,recover:boolean,
 action:(check:()=>Promise<void>,store:HistoryStore,native?:WindowsMaintenanceSession)=>Promise<T>,cancelled:()=>boolean):Promise<T>{
 const native=process.platform==='win32'?new WindowsMaintenanceSession():undefined;
 const guard=createMaintenanceDirectoryGuard(native);
 let pin:Awaited<ReturnType<typeof guard.pin>>|undefined;
 try{
  const identity=await directoryIdentity(config.directory);
  pin=await guard.pin(config.directory,identity);
  return await runWithCleanup(
   ()=>withExclusiveHistoryMaintenance(config.directory,config.workspaceId,(historyCheck,store)=>
    withExclusiveSidecarMaintenance(config.directory,historyCheck,check=>action(check,store,native),guard,true),
    cancelled,recover,false,true),
   async()=>{await pin?.dispose();pin=undefined;}
  );
 }finally{native?.dispose();}
}

/** Read a bounded regular file without following a final symlink. */
async function read(root:string,name:string):Promise<Buffer|undefined>{
 const file=path.join(root,...name.split('/')),parent=path.dirname(file);
 if(!same(await fs.realpath(parent),parent))throw new Error('Unsafe merge directory');
 let info;try{info=await fs.lstat(file,{bigint:true});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
 if(!info.isFile()||info.isSymbolicLink()||info.size>BigInt(MAX_FILE))throw new Error('Unsafe merge file');
 const handle=await fs.open(file,constants.O_RDONLY|(process.platform==='win32'?0:constants.O_NOFOLLOW??0));
 try{
  const opened=await handle.stat({bigint:true});assertStableStorageIdentity(opened);if(!opened.isFile()||opened.dev!==info.dev||opened.ino!==info.ino||opened.size!==info.size)throw new Error('Merge file changed');
  const bytes=Buffer.alloc(Number(opened.size));let offset=0;
  while(offset<bytes.length){const n=await handle.read(bytes,offset,bytes.length-offset,offset);if(!n.bytesRead)throw new Error('Merge file changed');offset+=n.bytesRead;}
  const after=await handle.stat({bigint:true});if(after.size!==opened.size||after.mtimeNs!==opened.mtimeNs||after.ctimeNs!==opened.ctimeNs)throw new Error('Merge file changed');
  return bytes;
 }finally{await handle.close();}
}
async function syncDirectory(dir:string):Promise<void>{
 if(process.platform==='win32')return;
 const handle=await fs.open(dir,constants.O_RDONLY);try{await handle.sync();}finally{await handle.close();}
}
async function writeNew(dir:string,name:string,bytes:Buffer):Promise<void>{
 if(!same(await fs.realpath(dir),dir))throw new Error('Unsafe merge directory');
 const handle=await fs.open(path.join(dir,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);
 try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
}
type FileIdentity={dev:bigint;ino:bigint};
type OwnedStageFile=FileIdentity&{expected:Buffer};
const sameFile=(a:FileIdentity,b:FileIdentity)=>a.dev===b.dev&&a.ino===b.ino;

/** Remove only files whose creation was observed in this private stage. */
async function cleanMergeStage(root:string,name:string,identity:{dev:string;ino:string},
 files:Map<string,OwnedStageFile>,native?:WindowsMaintenanceSession):Promise<void>{
 const stage=path.join(root,name),guard=createMaintenanceDirectoryGuard(native);
 const current=await directoryIdentity(stage);
 if(current.dev!==identity.dev||current.ino!==identity.ino)throw new Error('Merge stage changed');
 const pin=await guard.pin(stage,identity);
 try{
  const failures:unknown[]=[];
  for(const [file,owned] of files){
   try{
   const located=await fs.lstat(path.join(stage,file),{bigint:true});
   if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||!sameFile(located,owned))
    throw new Error('Merge stage entry changed');
   const bytes=await read(stage,file);
   if(!bytes||bytes.length>owned.expected.length||!bytes.equals(owned.expected.subarray(0,bytes.length)))
    throw new Error('Merge stage entry content changed');
   const after=await fs.lstat(path.join(stage,file),{bigint:true});
   if(!after.isFile()||after.isSymbolicLink()||after.nlink!==1n||!sameFile(after,owned))
    throw new Error('Merge stage entry changed');
   await unlinkVerified(stage,identity,file,hash(bytes),bytes.length,undefined,native,owned);
   }catch(error){failures.push(error);}
  }
  if(failures.length)throw new AggregateError(failures,'Merge stage entries could not be safely removed');
 }finally{await pin.dispose();}
 const final=await directoryIdentity(stage);
 if(final.dev!==identity.dev||final.ino!==identity.ino)throw new Error('Merge stage changed');
 // Unknown entries are never removed. rmdir fails if any remain.
 await fs.rmdir(stage);await syncDirectory(root);
}

/** Publish the complete journal only after all private stage files are durable. */
async function stageMerge(root:string,entries:NamedBytes[],check:()=>Promise<void>,cancelled:()=>boolean,native?:WindowsMaintenanceSession):Promise<void>{
 const rootId=await directoryIdentity(root),name='.parallax-history-merge-stage-'+randomUUID(),stage=path.join(root,name);
 const identity=await createVerifiedDirectory(root,rootId,name,native);
 const files=new Map<string,OwnedStageFile>(),guard=createMaintenanceDirectoryGuard(native);
 let pin:Awaited<ReturnType<typeof guard.pin>>|undefined,published=false;
 try{
  await runWithCleanup(async()=>{
   pin=await guard.pin(stage,identity);
   for(const entry of entries){
    await check();
    const current=await directoryIdentity(stage);
    if(current.dev!==identity.dev||current.ino!==identity.ino)throw new Error('Merge stage changed');
    if(native){
     // The native publisher creates a private file with an explicit DACL.
     // A failed publication may retain its private temporary file for inspection.
     await native.publish(stage,identity,'tmp-'+randomUUID(),entry.name,entry.bytes);
     const info=await fs.lstat(path.join(stage,entry.name),{bigint:true});assertStableStorageIdentity(info);
     if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1n)throw new Error('Unsafe merge stage entry');
     files.set(entry.name,{dev:info.dev,ino:info.ino,expected:entry.bytes});
     continue;
    }
    await withVerifiedMaintenanceDirectory(stage,identity,async base=>{
     const handle=await fs.open(path.join(base,entry.name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
      (constants.O_NOFOLLOW??0),0o600);
     try{
      const info=await handle.stat({bigint:true});assertStableStorageIdentity(info);
      if(!info.isFile()||info.nlink!==1n)throw new Error('Unsafe merge stage entry');
      files.set(entry.name,{dev:info.dev,ino:info.ino,expected:entry.bytes});
      await handle.writeFile(entry.bytes);await handle.sync();
     }finally{await handle.close();}
    });
   }
   await syncDirectory(stage);await check();
   await pin.dispose();pin=undefined;
   const current=await directoryIdentity(stage);
   if(current.dev!==identity.dev||current.ino!==identity.ino)throw new Error('Merge stage changed');
   await check();
   const publishStage=async(base:string)=>{
    const info=await fs.lstat(path.join(base,name),{bigint:true});
    if(!info.isDirectory()||info.isSymbolicLink()||info.dev.toString()!==identity.dev||info.ino.toString()!==identity.ino)
     throw new Error('Merge stage changed');
    if(cancelled())throw new Error('History maintenance cancelled');
    await fs.rename(path.join(base,name),path.join(base,PENDING));published=true;
    const destination=await fs.lstat(path.join(base,PENDING),{bigint:true});
    if(!destination.isDirectory()||destination.isSymbolicLink()||destination.dev!==info.dev||destination.ino!==info.ino)
     throw new Error('Published merge stage changed; inspect the pending journal');
    await syncDirectory(base);
   };
   if(native)await publishStage(root);
   else await withVerifiedMaintenanceDirectory(root,rootId,publishStage);
  },async()=>{await pin?.dispose();pin=undefined;});
 }catch(error){
  if(!published){
   try{await cleanMergeStage(root,name,identity,files,native);}
   catch(cleanup){throw new AggregateError([error,cleanup],
    'Merge staging cleanup failed; inspect the retained private stage '+stage+'. Original error: '+String(error));}
  }
  throw error;
 }
}
function archiveFiles(archive:ReturnType<typeof inspectHistoryArchive>['archive'],selected?:Set<string>):NamedBytes[]{
 const files:NamedBytes[]=[],hashes=new Set<string>();
 const add=(name:string,value:unknown)=>files.push({name,bytes:Buffer.from(JSON.stringify(value))});
 for(const item of archive.sessions){
  if(selected&&!selected.has(item.session.id))continue;
  const id=item.session.id;
  add('session-'+id+'.json',item.session);add('snapshot-'+id+'-2.json',item.baseline);
  files.push({name:'events-'+id+'.jsonl',bytes:Buffer.from(item.events.map(e=>JSON.stringify(e)+'\n').join(''))});
  for(const c of item.checkpoints)add('checkpoint-'+c.id+'.json',c);
  for(const h of Object.values(item.baseline.files))hashes.add(h);
  for(const e of item.events){if(e.contentHash)hashes.add(e.contentHash);if(e.previousHash)hashes.add(e.previousHash);}
 }
 for(const h of [...hashes].sort())files.unshift({name:'content/'+h,bytes:Buffer.from(archive.contents[h]!,'base64')});
 // Publish session metadata last so readers never discover a session before its dependencies.
 return files.sort((a,b)=>Number(a.name.startsWith('session-'))-Number(b.name.startsWith('session-'))||a.name.localeCompare(b.name));
}
function journalHash(j:Omit<Journal,'confirmation'>):string{return hash(JSON.stringify(j));}
async function sourceFiles(root:string,archive:ReturnType<typeof inspectHistoryArchive>['archive']):Promise<SourceFile[]>{
 const result:SourceFile[]=[];
 for(const item of archiveFiles(archive)){
  const bytes=await read(root,item.name);if(!bytes)throw new Error('Source history changed');
  if(item.name.startsWith('content/')){
   if(hash(bytes)!==item.name.slice(8))throw new Error('Source content changed');
  }else if(item.name.endsWith('.jsonl')){
   const rows=(value:Buffer)=>value.toString('utf8').trimEnd().split('\n').map(line=>JSON.parse(line) as unknown);
   if(JSON.stringify(rows(bytes))!==JSON.stringify(rows(item.bytes)))throw new Error('Source history changed');
  }else if(JSON.stringify(JSON.parse(bytes.toString('utf8')) as unknown)!==item.bytes.toString('utf8'))
   throw new Error('Source history changed');
  result.push({name:item.name,digest:hash(bytes)});
 }
 return result.sort((a,b)=>a.name.localeCompare(b.name));
}
async function validateSource(root:string,j:Journal,original:ReturnType<typeof inspectHistoryArchive>['archive'],targets:NamedBytes[]):Promise<void>{
 const expectedNames=archiveFiles(original).map(f=>f.name).sort();
 if(JSON.stringify(j.sourceFiles.map(f=>f.name).sort())!==JSON.stringify(expectedNames))throw new Error('Invalid merge journal source');
 for(const file of j.sourceFiles){const bytes=await read(root,file.name);if(!bytes||hash(bytes)!==file.digest)throw new Error('Source history changed');}
 const allowed=new Set([...j.sourceFiles.map(f=>f.name),...targets.map(f=>f.name)]);
 const incomingIds=new Set(targets.flatMap(f=>{const m=/^session-([\w-]{1,128})\.json$/.exec(f.name);return m?[m[1]!]:[];}));
 const dir=await fs.opendir(root);let count=0;
 for await(const entry of dir){
  if(++count>100000)throw new Error('History directory exceeds limit');
  if(/^(?:session-[\w-]+\.json|events-[\w-]+\.jsonl|checkpoint-[\w-]+\.json)$/.test(entry.name)&&!allowed.has(entry.name))
   throw new Error('Unexpected history appeared during merge');
  const snapshot=/^snapshot-([\w-]{1,128})-(\d+)\.json$/.exec(entry.name);
  if(snapshot&&incomingIds.has(snapshot[1]!)&&!allowed.has(entry.name))throw new Error('Unexpected snapshot for incoming session');
 }
 for(const target of targets){const existing=await read(root,target.name);if(existing&&hash(existing)!==hash(target.bytes))throw new Error('Conflicting history file');}
}
async function assertNoIncomingSnapshots(root:string,ids:ReadonlySet<string>):Promise<void>{
 const dir=await fs.opendir(root);let count=0;
 for await(const entry of dir){
  if(++count>100000)throw new Error('History directory exceeds limit');
  const snapshot=/^snapshot-([\w-]{1,128})-(\d+)\.json$/.exec(entry.name);
  if(snapshot&&ids.has(snapshot[1]!))throw new Error('Unexpected snapshot for incoming session');
 }
}
async function loadJournal(config:InspectionConfig){
 const pending=path.join(config.directory,PENDING);
 const jBytes=await read(pending,'journal.json'),original=await read(pending,'original.json'),incoming=await read(pending,'incoming.json');
 if(!jBytes||!original||!incoming)throw new Error('Incomplete merge journal');
 const j=JSON.parse(jBytes.toString('utf8')) as Journal;
 const {confirmation,...body}=j,info=await fs.lstat(config.directory,{bigint:true});
 assertStableStorageIdentity(info);
 const identityMatches=j.version===2
  ? typeof j.rootDev==='string'&&typeof j.rootIno==='string'&&j.rootDev===info.dev.toString()&&j.rootIno===info.ino.toString()
  : j.version===1&&typeof j.rootDev==='number'&&typeof j.rootIno==='number'&&Number.isSafeInteger(j.rootDev)&&Number.isSafeInteger(j.rootIno)&&j.rootDev>=0&&j.rootIno>0&&BigInt(j.rootDev)===info.dev&&BigInt(j.rootIno)===info.ino;
 if(!identityMatches||j.workspaceId!==config.workspaceId||
  JSON.stringify(j.patterns)!==JSON.stringify(config.patterns)||JSON.stringify(j.rootPrefixes)!==JSON.stringify(config.rootPrefixes)||
  !Array.isArray(j.sourceFiles)||j.sourceFiles.length>10000||j.sourceFiles.some(f=>!f||typeof f.name!=='string'||!/^(?:content\/[a-f0-9]{64}|(?:session|checkpoint)-[\w-]{1,128}\.json|events-[\w-]{1,128}\.jsonl|snapshot-[\w-]{1,128}-2\.json)$/.test(f.name)||!/^[a-f0-9]{64}$/.test(f.digest))||
  new Set(j.sourceFiles.map(f=>f.name)).size!==j.sourceFiles.length||confirmation!==journalHash(body)||
  hash(original)!==j.originalDigest||hash(incoming)!==j.incomingDigest)throw new Error('Invalid merge journal');
 const combined=combineHistoryArchives(config,original,incoming);
 const existing=new Set(combined.original.sessions.map(s=>s.session.id));
 const selected=new Set(combined.imported.sessions.filter(s=>!existing.has(s.session.id)).map(s=>s.session.id));
 return {j,original:combined.original,targets:archiveFiles(combined.imported,selected),selected};
}

async function publish(config:InspectionConfig,check:()=>Promise<void>,confirmation:string,
 afterPublish?:(name:string)=>Promise<void>){
 const {j,original,targets,selected}=await loadJournal(config);
 if(j.confirmation!==confirmation)throw new Error('History merge changed since preview');
 const root=config.directory,pending=path.join(root,PENDING);
 await validateSource(root,j,original,targets);
 for(let i=0;i<targets.length;i++){
  await check();const target=targets[i]!,existing=await read(root,target.name);
  if(existing){if(hash(existing)!==hash(target.bytes))throw new Error('Conflicting history file');continue;}
  const part='part-'+i;let bytes=await read(pending,part);
  // A crash can leave a partially written staging file. The validated archive
  // is authoritative, and no destination exists for this part yet.
  if(bytes&&hash(bytes)!==hash(target.bytes)){await fs.unlink(path.join(pending,part));bytes=undefined;}
  if(!bytes){await writeNew(pending,part,target.bytes);bytes=target.bytes;}
  await check();
  const destination=path.join(root,...target.name.split('/'));
  if(!same(await fs.realpath(path.dirname(destination)),path.dirname(destination)))throw new Error('Unsafe merge destination');
  try{await fs.link(path.join(pending,part),destination);}catch(error){
   if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
   const raced=await read(root,target.name);if(!raced||hash(raced)!==hash(bytes))throw new Error('Conflicting history file');
  }
  await syncDirectory(path.dirname(destination));
  await fs.unlink(path.join(pending,part));
  await afterPublish?.(target.name);
 }
 await check();await validateSource(root,j,original,targets);
 for(const target of targets){const bytes=await read(root,target.name);if(!bytes||hash(bytes)!==hash(target.bytes))throw new Error('Published history changed');}
 await check();
 const completed=path.join(root,'.parallax-history-merge-complete-'+randomUUID());
 await fs.rename(pending,completed);await syncDirectory(root);
 // Only remove files created by this transaction. A crash here leaves an inert directory.
 for(let i=0;i<targets.length;i++)await fs.unlink(path.join(completed,'part-'+i)).catch(()=>undefined);
 for(const name of ['journal.json','original.json','incoming.json'])await fs.unlink(path.join(completed,name)).catch(()=>undefined);
 await fs.rmdir(completed).catch(()=>undefined);
 return {confirmation,addedSessions:selected.size,created:true};
}

/** Preview or apply an additive merge into a stopped store. A pending journal gates normal history access. */
export async function mergeActiveHistory(config:InspectionConfig,incoming:Buffer,confirmation?:string,
 cancelled:()=>boolean=()=>false,afterPublish?:(name:string)=>Promise<void>){
 const run=async(check:()=>Promise<void>,writer?:HistoryStore,native?:WindowsMaintenanceSession)=>{
  const original=writer?await prepareHistoryArchive(config,cancelled,writer):await previewHistoryArchiveSource(config,cancelled);await check();
  const combined=combineHistoryArchives(config,original.bytes,incoming);
  const info=await fs.lstat(config.directory,{bigint:true});assertStableStorageIdentity(info);
  const files=await sourceFiles(config.directory,combined.original);
  const body:Omit<Journal,'confirmation'>={version:2,workspaceId:config.workspaceId,patterns:config.patterns,
   rootPrefixes:config.rootPrefixes,rootDev:info.dev.toString(),rootIno:info.ino.toString(),originalDigest:hash(original.bytes),incomingDigest:hash(incoming),sourceFiles:files};
  const expected=journalHash(body),selected=new Set(combined.imported.sessions.filter(s=>!combined.original.sessions.some(o=>o.session.id===s.session.id)).map(s=>s.session.id));
  const targets=archiveFiles(combined.imported,selected);
  await assertNoIncomingSnapshots(config.directory,selected);
  for(const target of targets){await check();const exists=await read(config.directory,target.name);
   if(exists&&( !target.name.startsWith('content/')||hash(exists)!==hash(target.bytes)))throw new Error('Conflicting history file');}
  const result={confirmation:expected,addedSessions:selected.size,duplicateSessions:combined.duplicates,
   files:targets.length,limitations:['Closed file history only. Existing files and sidecars are preserved. Recover a pending merge before recording.']};
  if(confirmation===undefined)return result;
  if(!/^[a-f0-9]{64}$/.test(confirmation)||confirmation!==expected)throw new Error('History merge changed since preview');
  if(!selected.size)return {...result,created:false};
  await stageMerge(config.directory,[
   {name:'original.json',bytes:original.bytes},{name:'incoming.json',bytes:incoming},
   {name:'journal.json',bytes:Buffer.from(JSON.stringify({...body,confirmation:expected}))}
  ],check,cancelled,native);
  return {...result,...await publish(config,check,expected,afterPublish)};
 };
 if(confirmation===undefined)return run(async()=>{if(cancelled())throw new Error('History merge cancelled');});
 return withMergeMaintenance(config,false,run,cancelled);
}

/** Preview or resume a pending journal after interruption. No existing history file is replaced. */
export async function recoverActiveHistory(config:InspectionConfig,confirmation?:string,cancelled:()=>boolean=()=>false){
 return withMergeMaintenance(config,true,async(check)=>{
  const {j,original,targets,selected}=await loadJournal(config);await validateSource(config.directory,j,original,targets);await check();
  if(confirmation===undefined)return {confirmation:j.confirmation,addedSessions:selected.size};
  if(confirmation!==j.confirmation)throw new Error('History merge changed since preview');
  return publish(config,check,confirmation);
 },cancelled);
}
