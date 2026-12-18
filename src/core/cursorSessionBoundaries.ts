import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { createHash, randomUUID, randomInt } from 'crypto';
import { assertHistoryImportComplete } from './store';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

const HASH=/^[a-f0-9]{64}$/;
export const CURSOR_BOUNDARY_LIMIT=2000;
const LIMIT=CURSOR_BOUNDARY_LIMIT;
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export interface CursorSessionBoundary {
 schemaVersion:1; adapter:'cursor'|'grok-terminal'; workspaceId:string; observationId:string;
 sessionKey:string; kind:'session-started'|'session-ended'; observedAt:number;
}
/** Terminal UI payloads have their own field names and identity namespace. */
export function parseGrokTerminalBoundary(input:unknown,workspaceId:string,observedAt=Date.now()):CursorSessionBoundary {
 if(!HASH.test(workspaceId)||!Number.isSafeInteger(observedAt)||observedAt<0||observedAt>8_640_000_000_000_000||
  !input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid terminal boundary');
 const row=input as Record<string,unknown>;
 if((row.hookEventName!=='SessionStart'&&row.hookEventName!=='SessionEnd')||typeof row.sessionId!=='string'||
  !row.sessionId.length||row.sessionId.length>256||/[\0-\x1f\x7f]/u.test(row.sessionId))throw new Error('Invalid terminal boundary');
 return {schemaVersion:1,adapter:'grok-terminal',workspaceId,observationId:randomUUID(),
  sessionKey:createHash('sha256').update('grok-terminal-session-v1\0').update(workspaceId).update('\0').update(row.sessionId).digest('hex'),
  kind:row.hookEventName==='SessionStart'?'session-started':'session-ended',observedAt};
}
export function parseCursorSessionBoundary(input:unknown,workspaceId:string,observedAt=Date.now()):CursorSessionBoundary {
 if(!HASH.test(workspaceId)||!Number.isSafeInteger(observedAt)||observedAt<0||observedAt>8_640_000_000_000_000||
  !input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid Cursor boundary');
 const row=input as Record<string,unknown>;
 if((row.hook_event_name!=='sessionStart'&&row.hook_event_name!=='sessionEnd')||
  typeof row.session_id!=='string'||!row.session_id.length||row.session_id.length>256)throw new Error('Invalid Cursor boundary');
 return {schemaVersion:1,adapter:'cursor',workspaceId,observationId:randomUUID(),
  sessionKey:createHash('sha256').update('cursor-session-v1\0').update(workspaceId).update('\0').update(row.session_id).digest('hex'),
  kind:row.hook_event_name==='sessionStart'?'session-started':'session-ended',observedAt};
}
export function validateCursorSessionBoundary(value:unknown,workspaceId:string,adapter:'cursor'|'grok-terminal'='cursor'):asserts value is CursorSessionBoundary{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid Cursor boundary');
 const r=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','observationId','sessionKey','kind','observedAt'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||
  r.schemaVersion!==1||r.adapter!==adapter||r.workspaceId!==workspaceId||
  typeof r.observationId!=='string'||!/^[a-f0-9-]{36}$/.test(r.observationId)||
  typeof r.sessionKey!=='string'||!HASH.test(r.sessionKey)||
  (r.kind!=='session-started'&&r.kind!=='session-ended')||!Number.isSafeInteger(r.observedAt)||
  Number(r.observedAt)<0||Number(r.observedAt)>8_640_000_000_000_000)throw new Error('Invalid Cursor boundary');
}
export function validateGrokTerminalBoundary(value:unknown,workspaceId:string):asserts value is CursorSessionBoundary{
 validateCursorSessionBoundary(value,workspaceId,'grok-terminal');
}
/** Bounded fixed slots, serialized with the maintenance writer lock. */
export class CursorSessionBoundaryStore {
 private readonly directory:string;
 constructor(private readonly root:string,private readonly workspaceId:string,private readonly capacity=LIMIT,private readonly adapter:'cursor'|'grok-terminal'='cursor'){
  if(!path.isAbsolute(root)||!HASH.test(workspaceId)||!Number.isSafeInteger(capacity)||capacity<1||capacity>LIMIT)
   throw new Error('Invalid Cursor boundary store');
  this.directory=path.join(root,adapter==='cursor'?'cursor-session-boundaries-v1':'grok-terminal-session-boundaries-v1');
 }
 private async directoryInfo(create=false){
  if(create)await fs.mkdir(this.directory,{mode:0o700}).catch(e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});
  let info;
  try{info=await fs.lstat(this.directory,{bigint:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}
  assertStableStorageIdentity(info);
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(this.directory),this.directory))throw new Error('Unsafe Cursor boundary directory');
  return info;
 }
 private async read(name:string):Promise<CursorSessionBoundary>{
  const file=path.join(this.directory,name),before=await fs.lstat(file,{bigint:true});
  assertStableStorageIdentity(before);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>1024n)throw new Error('Invalid Cursor boundary slot');
  const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try{
   const stat=await handle.stat({bigint:true});
   if(!stat.isFile()||stat.nlink!==1n||!sameStableStorageIdentity(stat,before)||stat.size!==before.size)throw new Error('Cursor boundary changed');
   const bytes=Buffer.alloc(Number(stat.size));let offset=0;
   while(offset<bytes.length){const result=await handle.read(bytes,offset,bytes.length-offset,offset);if(!result.bytesRead)throw new Error('Cursor boundary changed');offset+=result.bytesRead;}
   const after=await handle.stat({bigint:true});
   if(after.nlink!==1n||after.size!==stat.size||after.mtimeNs!==stat.mtimeNs||after.ctimeNs!==stat.ctimeNs)throw new Error('Cursor boundary changed');
   const row:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));validateCursorSessionBoundary(row,this.workspaceId,this.adapter);return row;
  }finally{await handle.close();}
 }
 private async names():Promise<string[]>{
  const names:string[]=[];
  for await(const entry of await fs.opendir(this.directory)){
   if(entry.name==='.write-lock'&&entry.isDirectory())continue;
   if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(entry.name)||Number(entry.name.slice(0,-5))>=this.capacity||!entry.isFile())
    throw new Error('Unexpected Cursor boundary entry');
   names.push(entry.name);
  }
  return names;
 }
 async append(row:CursorSessionBoundary,authorized:()=>Promise<boolean>):Promise<void>{
  validateCursorSessionBoundary(row,this.workspaceId,this.adapter);if(!await authorized())return;
  await assertHistoryImportComplete(this.root);
  const dir=await this.directoryInfo(true);if(!dir)throw new Error('Cursor boundary directory unavailable');
  const lock=path.join(this.directory,'.write-lock');let acquired=false;
  for(let i=0;i<40;i++){
   if(!await authorized())return;
   try{await fs.mkdir(lock,{mode:0o700});acquired=true;break;}
   catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;await new Promise(resolve=>setTimeout(resolve,25));}
  }
  if(!acquired)throw new Error('Cursor boundary writer is busy or abandoned');
  const lockInfo=await fs.lstat(lock,{bigint:true});assertStableStorageIdentity(lockInfo);
  const check=async()=>{
   const current=await this.directoryInfo(),l=await fs.lstat(lock,{bigint:true});
   if(!current||!sameStableStorageIdentity(current,dir)||!l.isDirectory()||l.isSymbolicLink()||
    !sameStableStorageIdentity(l,lockInfo))throw new Error('Cursor boundary lock changed');
   if(!await authorized())return false;
   await assertHistoryImportComplete(this.root);return true;
  };
  // Keep staging inside the owned lock directory. A crash cannot leave a
  // hard-linked slot or an unrecognized file in the history root.
  const tmp=path.join(lock,'entry-'+randomUUID()+'.tmp');
  try{
   await assertHistoryImportComplete(this.root);
   const handle=await fs.open(tmp,'wx',0o600);
   try{await handle.writeFile(JSON.stringify(row));await handle.sync();}finally{await handle.close();}
   const names=await this.names(),occupied=new Set(names),start=randomInt(this.capacity);
   for(let i=0;i<this.capacity;i++){
    const name=String((start+i)%this.capacity)+'.json';
    if(occupied.has(name))continue;
    if(!await check())return;
    await fs.rename(tmp,path.join(this.directory,name));return;
   }
   let oldest:{name:string;time:number;id:string}|undefined;
   for(const name of names){
    const previous=await this.read(name);
    if(!oldest||previous.observedAt<oldest.time||previous.observedAt===oldest.time&&name<oldest.name)
     oldest={name,time:previous.observedAt,id:previous.observationId};
   }
   if(!oldest)throw new Error('Invalid Cursor boundary slots');
   if((await this.read(oldest.name)).observationId!==oldest.id)throw new Error('Cursor boundary changed');
   if(!await check())return;
   await fs.rename(tmp,path.join(this.directory,oldest.name));
  }finally{
   await fs.unlink(tmp).catch(()=>undefined);
   const current=await fs.lstat(lock,{bigint:true}).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,lockInfo))
    await fs.rmdir(lock).catch(()=>undefined);
  }
 }
 async entries():Promise<CursorSessionBoundary[]>{
  if(!await this.directoryInfo())return [];
  const names=await this.names(),rows:CursorSessionBoundary[]=[];
  for(let i=0;i<names.length;i+=32)rows.push(...await Promise.all(names.slice(i,i+32).map(name=>this.read(name))));
  return rows.sort((a,b)=>b.observedAt-a.observedAt||a.observationId.localeCompare(b.observationId));
 }
}
export class GrokTerminalBoundaryStore extends CursorSessionBoundaryStore {
 constructor(root:string,workspaceId:string,capacity=LIMIT){super(root,workspaceId,capacity,'grok-terminal');}
}
