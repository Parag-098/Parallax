import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { InspectionConfig } from './localInspection';
import { withExclusiveHistoryMaintenance } from './historyMaintenanceLease';
import { inspectClosedStorage, readCompactionFile } from './storageCompaction';
import { assertStableStorageIdentity } from './storageIdentity';
import { withExclusiveSidecarMaintenance } from './sidecarMaintenanceLease';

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
async function writeNew(directory:string,name:string,bytes:Buffer):Promise<void>{
 const file=path.join(directory,name),temporary=path.join(directory,PENDING+name);
 if(!same(await fs.realpath(directory),directory))throw new Error('Unsafe maintenance directory');
 const handle=await fs.open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
  (process.platform==='win32'?0:constants.O_NOFOLLOW??0),0o600);
 try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
 try{await fs.lstat(file);throw new Error('Maintenance destination already exists');}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 if(!same(await fs.realpath(directory),directory))throw new Error('Unsafe maintenance directory');
 await fs.rename(temporary,file);
 await syncDirectory(directory);
}
async function directoryIdentity(directory:string):Promise<{dev:string;ino:string}>{
 if(!path.isAbsolute(directory)||!same(path.resolve(directory),directory)||
  !same(await fs.realpath(directory),directory))throw new Error('Unsafe maintenance directory');
 const info=await fs.lstat(directory,{bigint:true});
 assertStableStorageIdentity(info);
 if(!info.isDirectory()||info.isSymbolicLink())
  throw new Error('Unsafe maintenance directory');
 return {dev:info.dev.toString(),ino:info.ino.toString()};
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
async function marker(quarantine:string,name:Marker,checksum:string){
 await writeNew(quarantine,name,Buffer.from(checksum));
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
 await directoryIdentity(parent);
 const relative=path.relative(config.directory,quarantine);
 if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))
  throw new Error('Quarantine must be outside the store');
 const policy=()=>ensurePolicy?.()??Promise.resolve();
 return withExclusiveHistoryMaintenance(config.directory,config.workspaceId,async (historyCheck,store)=>
  withExclusiveSidecarMaintenance(config.directory,historyCheck,async check=>{
  await policy();await check();
  if(operation==='quarantine'){
   const inventory=await inspectClosedStorage(config,quarantine,false,check,cancelled,store);
   const items=inventory.omitted.map(entry=>({hash:entry.name.slice(8),size:entry.size}));
   const token=digest(JSON.stringify(['gc-v1',operation,inventory.confirmation,items]));
   const result={operation,quarantine,files:items.length,bytes:items.reduce((n,i)=>n+i.size,0),confirmation:token};
   if(confirmation===undefined)return result;
   if(confirmation!==token)throw new Error('Maintenance preview changed');
   const root=await directoryIdentity(config.directory);
   await check();await policy();
   await fs.mkdir(quarantine,{mode:0o700});await syncDirectory(parent);
   const q=await directoryIdentity(quarantine);
   if(q.dev!==root.dev)throw new Error('Quarantine must be on the same filesystem');
   await fs.mkdir(path.join(quarantine,'blobs'),{mode:0o700});await syncDirectory(quarantine);
   const data:JournalData={version:1,workspaceId:config.workspaceId,root:config.directory,rootDev:root.dev,rootIno:root.ino,
    quarantine,quarantineDev:q.dev,quarantineIno:q.ino,inventory:inventory.confirmation,items};
   const checksum=digest(JSON.stringify(data));
   await writeNew(quarantine,JOURNAL,Buffer.from(JSON.stringify({data,sha256:checksum})));
   const content=path.join(config.directory,'content'),blobs=path.join(quarantine,'blobs');
   for(const item of items){
    await check();await policy();
    await directoryIdentity(content);await directoryIdentity(blobs);
    const bytes=await maybeBlob(content,item.hash,item.size);
    if(!bytes)throw new Error('Source content disappeared');
    await writeNew(blobs,item.hash,bytes);
    if(!await maybeBlob(blobs,item.hash,item.size))throw new Error('Quarantine copy missing');
    await check();await policy();
    if(!await maybeBlob(content,item.hash,item.size))throw new Error('Source content disappeared');
    await fs.unlink(path.join(content,item.hash));await syncDirectory(content);
   }
   await check();await marker(quarantine,'quarantined',checksum);
   return {...result,changed:true};
  }
  const journal=await loadJournal(config,quarantine);
  const {items,markers,checksum}=journal;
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
  const content=path.join(config.directory,'content'),blobs=path.join(quarantine,'blobs');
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
  if(operation==='restore'){
   // Temporary writes are never authoritative. Remove only journal-named files
   // whose bytes still match the reviewed inventory.
   for(const entry of pending){
    await check();await policy();await directoryIdentity(entry.directory);
    if(digest(await readCompactionFile(entry.directory,entry.name))!==entry.hash)
     throw new Error('Interrupted write changed');
    await fs.unlink(path.join(entry.directory,entry.name));await syncDirectory(entry.directory);
   }
   if(!markers.has('restoring'))await marker(quarantine,'restoring',checksum);
   for(const item of items){
    await check();await policy();await directoryIdentity(content);await directoryIdentity(blobs);
    const source=await maybeBlob(content,item.hash,item.size),copy=await maybeBlob(blobs,item.hash,item.size);
    if(!source&&copy)await writeNew(content,item.hash,copy);
    if(copy){
     if(!await maybeBlob(content,item.hash,item.size))throw new Error('Restored content missing');
     await check();await fs.unlink(path.join(blobs,item.hash));await syncDirectory(blobs);
    }
   }
   await marker(quarantine,'restored',checksum);
  }else{
   if(!markers.has('purging'))await marker(quarantine,'purging',checksum);
   for(const item of items){
    await check();await policy();await directoryIdentity(blobs);
    if(await maybeBlob(blobs,item.hash,item.size)){
     await check();await fs.unlink(path.join(blobs,item.hash));await syncDirectory(blobs);
    }
   }
   await marker(quarantine,'purged',checksum);
  }
  return {...result,changed:true};
 }),cancelled);
}
