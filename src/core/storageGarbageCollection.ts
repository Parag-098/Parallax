import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import type { InspectionConfig } from './localInspection';
import { withExclusiveHistoryMaintenance } from './historyMaintenanceLease';
import { inspectClosedStorage, readCompactionFile } from './storageCompaction';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';
import { SidecarDirectoryGuard, withExclusiveSidecarMaintenance } from './sidecarMaintenanceLease';
import { WindowsMaintenanceSession } from './windowsMaintenanceNative';

const HASH = /^[a-f0-9]{64}$/;
const JOURNAL = 'journal.json';
const MARKERS = ['quarantined','restoring','restored','purging','purged'] as const;
const PENDING = '.gc-pending-';
type Marker = typeof MARKERS[number];
type Item = { hash:string; size:number };
type JournalData = {
 version:1; workspaceId:string; root:string; rootDev:string; rootIno:string;
 quarantine:string; quarantineDev:string; quarantineIno:string; inventory:string; items:Item[];
};
type Operation = 'quarantine'|'restore'|'purge';
const digest = (value:Buffer|string) => createHash('sha256').update(value).digest('hex');
const same = (a:string,b:string) => process.platform==='win32' ? a.toLowerCase()===b.toLowerCase() : a===b;
const object = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v);
type DirectoryIdentity={dev:string;ino:string};
async function listNames(directory:string,limit:number):Promise<string[]>{
 const names:string[]=[];
 for await(const entry of await fs.opendir(directory)){
  if(names.length>=limit)throw new Error('Quarantine entry limit exceeded');
  names.push(entry.name);
 }
 return names;
}

/** Sync directory entries where the platform/filesystem supports it. */
async function syncDirectory(directory:string):Promise<void>{
 let handle;
 try{handle=await fs.open(directory,'r');await handle.sync();}
 catch(error){
  const code=(error as NodeJS.ErrnoException).code;
  if(process.platform!=='win32'||!['EACCES','EPERM','EISDIR','EINVAL','ENOTSUP'].includes(code??''))throw error;
 }finally{await handle?.close();}
}
export async function directoryIdentity(directory:string):Promise<DirectoryIdentity>{
 if(!path.isAbsolute(directory)||!same(path.resolve(directory),directory)||
  !same(await fs.realpath(directory),directory))throw new Error('Unsafe maintenance directory');
 const info=await fs.lstat(directory,{bigint:true});
 assertStableStorageIdentity(info);
 if(!info.isDirectory()||info.isSymbolicLink())
  throw new Error('Unsafe maintenance directory');
 return {dev:info.dev.toString(),ino:info.ino.toString()};
}
const sameDirectory=(a:DirectoryIdentity,b:DirectoryIdentity)=>a.dev===b.dev&&a.ino===b.ino;
async function checkDirectoryIdentity(directory:string,identity:DirectoryIdentity):Promise<void>{
 if(!sameDirectory(await directoryIdentity(directory),identity))throw new Error('Maintenance directory changed');
}
async function withNativeMaintenanceDirectory<T>(native:WindowsMaintenanceSession,directory:string,
 identity:DirectoryIdentity,action:()=>Promise<T>):Promise<T>{
 const pin=await native.pin(directory,identity);
 try{
  const result=await action();await checkDirectoryIdentity(directory,identity);return result;
 }finally{await pin.dispose();}
}

/** Pin the directory so a replaced path cannot redirect a mutation. */
export async function withVerifiedMaintenanceDirectory<T>(directory:string,identity:DirectoryIdentity,
 action:(base:string)=>Promise<T>,allowStickyParent=false):Promise<T>{
 const check=async()=>{if(!sameDirectory(await directoryIdentity(directory),identity))
  throw new Error('Maintenance directory changed');};
 await check();
 if(process.platform!=='linux')throw new Error('Safe maintenance mutations require Linux directory handles');
 const assertPrivate=(info:{uid:bigint;mode:bigint})=>{
  const uid=BigInt(process.getuid!()),writable=(info.mode&0o022n)!==0n;
  const stickyParent=allowStickyParent&&(info.mode&0o1000n)!==0n&&(info.uid===0n||info.uid===uid);
  if((info.uid!==uid||writable)&&!stickyParent)
   throw new Error('Maintenance directory must be owned by the current user and protected from other writers');
 };
 const checkAncestors=async()=>{
  const uid=BigInt(process.getuid!());let parent=path.dirname(directory),count=0;
  while(true){
   if(++count>128)throw new Error('Maintenance directory ancestry exceeds its limit');
   const info=await fs.lstat(parent,{bigint:true}),trusted=info.uid===0n||info.uid===uid;
   const writable=(info.mode&0o022n)!==0n,sticky=(info.mode&0o1000n)!==0n;
   if(!info.isDirectory()||info.isSymbolicLink()||!trusted||writable&&!sticky)
    throw new Error('Maintenance directory ancestry must be protected from other writers');
   const next=path.dirname(parent);if(next===parent)break;parent=next;
  }
 };
 const handle=await fs.open(directory,constants.O_RDONLY|(constants.O_DIRECTORY??0)|(constants.O_NOFOLLOW??0));
 try{
  const stat=await handle.stat({bigint:true}),base='/proc/self/fd/'+handle.fd;
  if(!stat.isDirectory()||stat.dev.toString()!==identity.dev||stat.ino.toString()!==identity.ino||
   !same(await fs.realpath(base),directory))throw new Error('Maintenance directory changed');
  assertPrivate(stat);
  const checkPrivate=async()=>{await check();assertPrivate(await fs.lstat(directory,{bigint:true}));await checkAncestors();};
  await checkPrivate();const result=await action(base);await checkPrivate();return result;
 }finally{await handle.close();}
}
export async function createVerifiedDirectory(directory:string,identity:DirectoryIdentity,name:string,
 native?:WindowsMaintenanceSession,allowStickyParent=false):Promise<DirectoryIdentity>{
 if(native){
  const created=await withNativeMaintenanceDirectory(native,directory,identity,()=>native.mkdir(directory,identity,name));
  await checkDirectoryIdentity(path.join(directory,name),created);return created;
 }
 const created=await withVerifiedMaintenanceDirectory(directory,identity,async base=>{
  const child=path.join(base,name);
  await fs.mkdir(child,{mode:0o700});
  const info=await fs.lstat(child,{bigint:true});
  if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==BigInt(process.getuid!())||(info.mode&0o077n)!==0n)
   throw new Error('Unsafe created maintenance directory');
  await syncDirectory(base);return {dev:info.dev.toString(),ino:info.ino.toString()};
 },allowStickyParent);
 await checkDirectoryIdentity(path.join(directory,name),created);return created;
}
/** The root is pinned before acquiring any history or sidecar locks. */
export function createMaintenanceDirectoryGuard(native?:WindowsMaintenanceSession):SidecarDirectoryGuard{
 return {
  mkdir:(directory,identity,name)=>createVerifiedDirectory(directory,identity,name,native),
  pin:async(directory,identity)=>{
   if(native)return native.pin(directory,identity);
   await withVerifiedMaintenanceDirectory(directory,identity,async()=>undefined);
   return {dispose:async()=>undefined};
  }
 };
}
export async function writeNew(directory:string,identity:DirectoryIdentity,name:string,bytes:Buffer,
 native?:WindowsMaintenanceSession):Promise<void>{
 if(native){
  await withNativeMaintenanceDirectory(native,directory,identity,()=>native.publish(directory,identity,PENDING+name,name,bytes));
  return;
 }
 await withVerifiedMaintenanceDirectory(directory,identity,async base=>{
  const file=path.join(base,name),temporary=path.join(base,PENDING+name);
  const handle=await fs.open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
   (process.platform==='win32'?0:constants.O_NOFOLLOW??0),0o600);
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  try{await fs.lstat(file);throw new Error('Maintenance destination already exists');}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  // Publish without replacing a destination created after the existence check.
  await fs.link(temporary,file);
  await syncDirectory(base);
 });
 await unlinkVerified(directory,identity,PENDING+name,digest(bytes),bytes.length,name);
}
export async function unlinkVerified(directory:string,identity:DirectoryIdentity,name:string,expectedHash:string,size?:number,
 linkedName?:string,native?:WindowsMaintenanceSession,expectedFile?:{dev:bigint;ino:bigint}):Promise<void>{
 if(native){
  if(linkedName)throw new Error('Unexpected linked maintenance publication');
  const located=await fs.lstat(path.join(directory,name),{bigint:true});assertStableStorageIdentity(located);
  if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||
   expectedFile&&!sameStableStorageIdentity(located,expectedFile))throw new Error('Maintenance file identity changed');
  const fileIdentity=expectedFile??located;
  if(size===undefined){
   const bytes=await readCompactionFile(directory,name);
   if(digest(bytes)!==expectedHash)throw new Error('Maintenance content changed');
   size=bytes.length;
  }
  const verifiedSize=size;
  await withNativeMaintenanceDirectory(native,directory,identity,()=>native.deleteVerified(directory,identity,name,expectedHash,verifiedSize,
   {dev:fileIdentity.dev.toString(),ino:fileIdentity.ino.toString()}));
  return;
 }
 await withVerifiedMaintenanceDirectory(directory,identity,async base=>{
  const file=path.join(base,name);
  const handle=await fs.open(file,constants.O_RDONLY|(process.platform==='win32'?0:constants.O_NOFOLLOW??0));
  const stageName='.gc-removing-'+randomUUID(),stagePath=path.join(base,stageName);
  let stage:Awaited<ReturnType<typeof fs.open>>|undefined;
  try{
   const before=await handle.stat({bigint:true});
   assertStableStorageIdentity(before);
   if(expectedFile&&!sameStableStorageIdentity(before,expectedFile))throw new Error('Maintenance file identity changed');
   const expectedLinks=linkedName?2n:1n;
   if(linkedName){
    const linked=await fs.lstat(path.join(base,linkedName),{bigint:true});
    if(!linked.isFile()||linked.isSymbolicLink()||linked.dev!==before.dev||linked.ino!==before.ino)
     throw new Error('Maintenance publication changed');
   }
   if(!before.isFile()||before.nlink!==expectedLinks||before.size>32n*1024n*1024n||
    size!==undefined&&before.size!==BigInt(size))throw new Error('Unsafe maintenance content');
   const bytes=Buffer.alloc(Number(before.size));let offset=0;
   while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);
    if(!read.bytesRead)throw new Error('Maintenance content changed');offset+=read.bytesRead;}
   const after=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
   if(digest(bytes)!==expectedHash||after.size!==before.size||after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs||
    !located.isFile()||located.isSymbolicLink()||located.dev!==before.dev||located.ino!==before.ino)
    throw new Error('Maintenance content changed');
   // Move into a fresh private directory before deleting. A replacement at
   // the original name is never unlinked after the identity check.
   await fs.mkdir(stagePath,{mode:0o700});
   stage=await fs.open(stagePath,constants.O_RDONLY|(constants.O_DIRECTORY??0)|(constants.O_NOFOLLOW??0));
   const stageInfo=await stage.stat({bigint:true}),stageBase='/proc/self/fd/'+stage.fd;
   if(!stageInfo.isDirectory()||stageInfo.uid!==BigInt(process.getuid!())||
    (stageInfo.mode&0o077n)!==0n||!same(await fs.realpath(stageBase),path.join(await fs.realpath(base),stageName)))
    throw new Error('Unsafe maintenance staging directory');
   const intent=await fs.open(path.join(stageBase,'intent.json'),'wx',0o600);
   try{await intent.writeFile(JSON.stringify({name,expectedHash,size}));await intent.sync();}finally{await intent.close();}
   await syncDirectory(stageBase);await syncDirectory(base);
   await fs.rename(file,path.join(stageBase,'content'));
   await syncDirectory(stageBase);await syncDirectory(base);
   const staged=await fs.lstat(path.join(stageBase,'content'),{bigint:true}),current=await handle.stat({bigint:true});
   if(!staged.isFile()||staged.isSymbolicLink()||staged.nlink!==expectedLinks||
    staged.dev!==before.dev||staged.ino!==before.ino||current.size!==before.size||current.mtimeNs!==before.mtimeNs)
    throw new Error('Maintenance content changed; inspect the retained staging directory');
   // Re-read the pinned file after the rename, since its contents may have
   // changed between the first read and publication into the private stage.
   offset=0;
   while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);
    if(!read.bytesRead)throw new Error('Maintenance content changed; inspect the retained staging directory');offset+=read.bytesRead;}
   const final=await handle.stat({bigint:true}),atStage=await fs.lstat(path.join(stageBase,'content'),{bigint:true});
   if(linkedName){
    const linked=await fs.lstat(path.join(base,linkedName),{bigint:true});
    if(!linked.isFile()||linked.isSymbolicLink()||linked.dev!==before.dev||linked.ino!==before.ino)
     throw new Error('Maintenance publication changed; inspect the retained staging directory');
   }
   if(digest(bytes)!==expectedHash||final.size!==before.size||final.mtimeNs!==current.mtimeNs||
    !atStage.isFile()||atStage.dev!==before.dev||atStage.ino!==before.ino)
    throw new Error('Maintenance content changed; inspect the retained staging directory');
   await fs.unlink(path.join(stageBase,'content'));
   await fs.unlink(path.join(stageBase,'intent.json'));await syncDirectory(stageBase);
   const atPath=await fs.lstat(stagePath,{bigint:true});
   if(!atPath.isDirectory()||atPath.isSymbolicLink()||atPath.dev!==stageInfo.dev||atPath.ino!==stageInfo.ino)
    throw new Error('Maintenance staging directory changed');
   await fs.rmdir(stagePath);await syncDirectory(base);
  }finally{
   await stage?.close();await handle.close();
   // Leave any interrupted stage for inspection. Never remove it here.
  }
 });
}
async function maybeBlob(directory:string,hash:string,size:number):Promise<Buffer|undefined>{
 try{
  const bytes=await readCompactionFile(directory,hash);
  if(bytes.length!==size||digest(bytes)!==hash)throw new Error('Quarantined content integrity mismatch');
  return bytes;
 }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
}
async function loadJournal(config:InspectionConfig,quarantine:string){
 const root=await directoryIdentity(config.directory),q=await directoryIdentity(quarantine);
 const names=await listNames(quarantine,16);
 const rootPending=names.filter(name=>name.startsWith(PENDING)&&
  (name===PENDING+JOURNAL||MARKERS.some(marker=>name===PENDING+marker)));
 if(names.some(name=>name!==JOURNAL&&name!=='blobs'&&!MARKERS.includes(name as Marker)&&!rootPending.includes(name)))
  throw new Error('Unknown quarantine entry');
 await directoryIdentity(path.join(quarantine,'blobs'));
 const bytes=await readCompactionFile(quarantine,JOURNAL);
 const wrapper:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!object(wrapper)||Object.keys(wrapper).sort().join(',')!=='data,sha256'||!object(wrapper.data)||
  typeof wrapper.sha256!=='string'||digest(JSON.stringify(wrapper.data))!==wrapper.sha256)
  throw new Error('Invalid quarantine journal');
 const data=wrapper.data;
 if(Object.keys(data).sort().join(',')!=='inventory,items,quarantine,quarantineDev,quarantineIno,root,rootDev,rootIno,version,workspaceId'||
  data.version!==1||data.workspaceId!==config.workspaceId||data.root!==config.directory||
  data.quarantine!==quarantine||data.rootDev!==root.dev||data.rootIno!==root.ino||
  data.quarantineDev!==q.dev||data.quarantineIno!==q.ino||typeof data.inventory!=='string'||!HASH.test(data.inventory)||
  !Array.isArray(data.items)||data.items.length>100000)
  throw new Error('Quarantine journal does not match this store');
 let total=0;const seen=new Set<string>();const items:Item[]=[];
 for(const item of data.items){
  if(!object(item)||Object.keys(item).sort().join(',')!=='hash,size'||typeof item.hash!=='string'||
   !HASH.test(item.hash)||seen.has(item.hash)||!Number.isSafeInteger(item.size)||Number(item.size)<0||
   Number(item.size)>32*1024*1024||(total+=Number(item.size))>512*1024*1024)
   throw new Error('Invalid quarantine journal item');
  seen.add(item.hash);items.push({hash:item.hash,size:Number(item.size)});
 }
 const markers=new Set<Marker>();
 for(const marker of MARKERS)if(names.includes(marker)){
  if((await readCompactionFile(quarantine,marker)).toString('utf8')!==wrapper.sha256)
   throw new Error('Invalid quarantine journal marker');
  markers.add(marker);
 }
 if(markers.has('restored')&&!markers.has('restoring')||markers.has('purged')&&!markers.has('purging')||
  markers.has('restoring')&&markers.has('restored')&&markers.has('purged'))
  throw new Error('Invalid quarantine journal state');
 const blobNames=await listNames(path.join(quarantine,'blobs'),200000);
 const blobPending=blobNames.filter(name=>name.startsWith(PENDING)&&seen.has(name.slice(PENDING.length)));
 const pendingNames=new Set(blobPending);
 if(blobNames.some(name=>!seen.has(name)&&!pendingNames.has(name)))throw new Error('Unknown quarantined blob');
 return {items,checksum:wrapper.sha256,markers,q,rootPending,blobPending};
}
async function marker(quarantine:string,identity:DirectoryIdentity,name:Marker,checksum:string,native?:WindowsMaintenanceSession){
 await writeNew(quarantine,identity,name,Buffer.from(checksum),native);
}

/**
 * Quarantine, restore, or purge a closed file-history store. The journal is
 * durable before any original is removed. Purge is separately confirmed.
 */
export async function manageStorageGarbageCollection(config:InspectionConfig,quarantine:string,
 operation:Operation,confirmation?:string,ensurePolicy?:()=>Promise<void>,cancelled:()=>boolean=()=>false){
 if(!HASH.test(config.workspaceId)||!path.isAbsolute(quarantine)||!same(path.resolve(quarantine),quarantine)||
  confirmation!==undefined&&!HASH.test(confirmation))throw new Error('Invalid maintenance arguments');
 const parent=path.dirname(quarantine);
 const parentIdentity=await directoryIdentity(parent);
 const relative=path.relative(config.directory,quarantine);
 if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))
  throw new Error('Quarantine must be outside the store');
 const policy=()=>ensurePolicy?.()??Promise.resolve();
 const native=process.platform==='win32'?new WindowsMaintenanceSession():undefined;
 const guard=createMaintenanceDirectoryGuard(native);
 let rootPin:Awaited<ReturnType<SidecarDirectoryGuard['pin']>>|undefined;
 try{
  const root=await directoryIdentity(config.directory);
  // Preview acquires and releases writer locks too, so guard the root first.
  rootPin=await guard.pin(config.directory,root);
  return await withExclusiveHistoryMaintenance(config.directory,config.workspaceId,async (historyCheck,store)=>
  withExclusiveSidecarMaintenance(config.directory,historyCheck,async check=>{
  await policy();await check();
  const content=path.join(config.directory,'content'),contentIdentity=await directoryIdentity(content);
  if(operation==='quarantine'){
   const inventory=await inspectClosedStorage(config,quarantine,false,check,cancelled,store);
   const items=inventory.omitted.map(entry=>({hash:entry.name.slice(8),size:entry.size}));
   const token=digest(JSON.stringify(['gc-v1',operation,inventory.confirmation,items]));
   const result={operation,quarantine,files:items.length,bytes:items.reduce((n,i)=>n+i.size,0),confirmation:token};
   if(confirmation===undefined)return result;
   if(confirmation!==token)throw new Error('Maintenance preview changed');
   await check();await policy();
   const windows=native;
   const q=await createVerifiedDirectory(parent,parentIdentity,path.basename(quarantine),windows,true);
   if(q.dev!==root.dev)throw new Error('Quarantine must be on the same filesystem');
   const blobsIdentity=await createVerifiedDirectory(quarantine,q,'blobs',windows);
   const blobs=path.join(quarantine,'blobs');
   const data:JournalData={version:1,workspaceId:config.workspaceId,root:config.directory,rootDev:root.dev,rootIno:root.ino,
    quarantine,quarantineDev:q.dev,quarantineIno:q.ino,inventory:inventory.confirmation,items};
   const checksum=digest(JSON.stringify(data));
   await writeNew(quarantine,q,JOURNAL,Buffer.from(JSON.stringify({data,sha256:checksum})),windows);
   for(const item of items){
    await check();await policy();
    await directoryIdentity(content);await directoryIdentity(blobs);
    const bytes=await maybeBlob(content,item.hash,item.size);
    if(!bytes)throw new Error('Source content disappeared');
    await writeNew(blobs,blobsIdentity,item.hash,bytes,windows);
    if(!await maybeBlob(blobs,item.hash,item.size))throw new Error('Quarantine copy missing');
    await check();await policy();
    if(!await maybeBlob(content,item.hash,item.size))throw new Error('Source content disappeared');
    await unlinkVerified(content,contentIdentity,item.hash,item.hash,item.size,undefined,windows);
   }
   await check();await marker(quarantine,q,'quarantined',checksum,windows);
   return {...result,changed:true};
  }
  const journal=await loadJournal(config,quarantine);
  const {items,markers,checksum}=journal;
  const blobs=path.join(quarantine,'blobs'),blobsIdentity=await directoryIdentity(blobs);
  if(operation==='restore'&&(markers.has('restored')||markers.has('purged')))
   throw new Error('Quarantine is already finished');
  if(operation==='purge'&&(!markers.has('quarantined')||markers.has('restoring')||markers.has('purged')))
   throw new Error('Quarantine is not eligible for purge');
  let inventoryToken:string|undefined;
  if(operation==='purge'){
   const inventory=await inspectClosedStorage(config,quarantine,true,check,cancelled,store);
   if(items.some(item=>inventory.references.has(item.hash)))throw new Error('A quarantined blob is now referenced');
   inventoryToken=inventory.confirmation;
  }
  await directoryIdentity(content);await directoryIdentity(blobs);
  const pending:Array<{directory:string;name:string;hash:string}>=[];
  const inspectPending=async(directory:string,name:string)=>{
   const bytes=await readCompactionFile(directory,name);
   pending.push({directory,name,hash:digest(bytes)});
  };
  for(const name of journal.rootPending)await inspectPending(quarantine,name);
  for(const name of journal.blobPending)await inspectPending(blobs,name);
  for(const item of items){
   try{await inspectPending(content,PENDING+item.hash);}
   catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
  if(operation==='purge'&&pending.length)throw new Error('Recover interrupted writes before purging');
  const states:Array<[string,boolean,boolean]>=[];
  for(const item of items){
   await check();
   const source=!!await maybeBlob(content,item.hash,item.size),copy=!!await maybeBlob(blobs,item.hash,item.size);
   if(!source&&!copy&&!(markers.has('purging')&&(operation==='purge'||operation==='restore')))
    throw new Error('Journaled content is missing');
   states.push([item.hash,source,copy]);
  }
  const token=digest(JSON.stringify(['gc-v1',operation,checksum,[...markers].sort(),states,pending,inventoryToken,
   config.patterns,config.rootPrefixes]));
  const missing=states.filter(([,source,copy])=>!source&&!copy);
  const result={operation,quarantine,files:items.length,bytes:items.reduce((n,i)=>n+i.size,0),
   ...(operation==='restore'?{unrecoverableFiles:missing.length}:{}),confirmation:token};
  if(confirmation===undefined)return result;
  if(confirmation!==token)throw new Error('Maintenance preview changed');
  await check();await policy();
  const windows=native;
  if(operation==='restore'){
   // Temporary writes are never authoritative. Remove only journal-named files
   // whose bytes still match the reviewed inventory.
   for(const entry of pending){
    await check();await policy();await directoryIdentity(entry.directory);
    if(digest(await readCompactionFile(entry.directory,entry.name))!==entry.hash)
     throw new Error('Interrupted write changed');
    const identity=entry.directory===quarantine?journal.q:entry.directory===blobs?blobsIdentity:contentIdentity;
    await unlinkVerified(entry.directory,identity,entry.name,entry.hash,undefined,undefined,windows);
   }
   if(!markers.has('restoring'))await marker(quarantine,journal.q,'restoring',checksum,windows);
   for(const item of items){
    await check();await policy();await directoryIdentity(content);await directoryIdentity(blobs);
    const source=await maybeBlob(content,item.hash,item.size),copy=await maybeBlob(blobs,item.hash,item.size);
    if(!source&&copy)await writeNew(content,contentIdentity,item.hash,copy,windows);
    if(copy){
     if(!await maybeBlob(content,item.hash,item.size))throw new Error('Restored content missing');
     await check();await unlinkVerified(blobs,blobsIdentity,item.hash,item.hash,item.size,undefined,windows);
    }
   }
   await marker(quarantine,journal.q,'restored',checksum,windows);
  }else{
   if(!markers.has('purging'))await marker(quarantine,journal.q,'purging',checksum,windows);
   for(const item of items){
    await check();await policy();await directoryIdentity(blobs);
    if(await maybeBlob(blobs,item.hash,item.size)){
     await check();await unlinkVerified(blobs,blobsIdentity,item.hash,item.hash,item.size,undefined,windows);
    }
   }
   await marker(quarantine,journal.q,'purged',checksum,windows);
  }
  return {...result,changed:true};
 },guard),cancelled);
 }finally{try{await rootPin?.dispose();}finally{native?.dispose();}}
}
