import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { createHash, randomUUID, randomInt } from 'crypto';

const HASH=/^[a-f0-9]{64}$/;
export const CLAUDE_BOUNDARY_LIMIT=2000;
const LIMIT=CLAUDE_BOUNDARY_LIMIT;
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export interface ClaudeSessionBoundary {
 schemaVersion:1; adapter:'claude-code'; workspaceId:string; observationId:string;
 sessionKey:string; kind:'session-started'|'session-ended'; observedAt:number;
}
export function parseClaudeSessionBoundary(input:unknown,workspaceId:string,observedAt=Date.now()):ClaudeSessionBoundary {
 if(!HASH.test(workspaceId)||!Number.isSafeInteger(observedAt)||observedAt<0||observedAt>8_640_000_000_000_000||
  !input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid Claude boundary');
 const row=input as Record<string,unknown>;
 if((row.hook_event_name!=='SessionStart'&&row.hook_event_name!=='SessionEnd')||
  typeof row.session_id!=='string'||!row.session_id.length||row.session_id.length>256)throw new Error('Invalid Claude boundary');
 return {schemaVersion:1,adapter:'claude-code',workspaceId,observationId:randomUUID(),
  sessionKey:createHash('sha256').update('claude-session-v1\0').update(workspaceId).update('\0').update(row.session_id).digest('hex'),
  kind:row.hook_event_name==='SessionStart'?'session-started':'session-ended',observedAt};
}
export function validateClaudeSessionBoundary(value:unknown,workspaceId:string):asserts value is ClaudeSessionBoundary{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid Claude boundary');
 const r=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','observationId','sessionKey','kind','observedAt'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||
  r.schemaVersion!==1||r.adapter!=='claude-code'||r.workspaceId!==workspaceId||
  typeof r.observationId!=='string'||!/^[a-f0-9-]{36}$/.test(r.observationId)||
  typeof r.sessionKey!=='string'||!HASH.test(r.sessionKey)||
  (r.kind!=='session-started'&&r.kind!=='session-ended')||!Number.isSafeInteger(r.observedAt)||
  Number(r.observedAt)<0||Number(r.observedAt)>8_640_000_000_000_000)throw new Error('Invalid Claude boundary');
}
/** Fixed slots bound storage even when multiple hooks run concurrently. */
export class ClaudeSessionBoundaryStore{
 private readonly directory:string;
 private readonly maintenanceLock:string;
 constructor(root:string,private readonly workspaceId:string,private readonly capacity=LIMIT){
  if(!HASH.test(workspaceId)||!Number.isSafeInteger(capacity)||capacity<1||capacity>LIMIT)throw new Error('Invalid workspace identity or boundary capacity');
  this.directory=path.join(root,'claude-session-boundaries-v1');
  this.maintenanceLock=path.join(root,'.claude-boundary-maintenance.lock');
 }
 async append(value:ClaudeSessionBoundary,authorized:()=>Promise<boolean>):Promise<void>{
  validateClaudeSessionBoundary(value,this.workspaceId);
  if(!await authorized())return;
  await fs.mkdir(path.dirname(this.directory),{recursive:true,mode:0o700});
  let locked=false;
  for(let attempt=0;attempt<40;attempt++){
   if(attempt>0&&!await authorized())return;
   try{await fs.mkdir(this.maintenanceLock,{mode:0o700});locked=true;break;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    await new Promise(resolve=>setTimeout(resolve,25));}
  }
  if(!locked)throw new Error('Claude boundary maintenance is busy or abandoned');
  const identity=await fs.lstat(this.maintenanceLock);
  try{await this.appendLocked(value,authorized);}
  finally{
   const current=await fs.lstat(this.maintenanceLock).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino)
    await fs.rmdir(this.maintenanceLock).catch(()=>undefined);
  }
 }
 private async appendLocked(value:ClaudeSessionBoundary,authorized:()=>Promise<boolean>):Promise<void>{
  validateClaudeSessionBoundary(value,this.workspaceId);
  if(!await authorized())return;
  await fs.mkdir(this.directory,{recursive:true,mode:0o700});
  const info=await fs.lstat(this.directory);
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(this.directory),this.directory))throw new Error('Unsafe boundary directory');
  const start=randomInt(this.capacity),bytes=Buffer.from(JSON.stringify(value));
  const temporary=path.join(path.dirname(this.directory),'.claude-boundary-'+randomUUID()+'.tmp');
  const handle=await fs.open(temporary,'wx',0o600);
  try{
   try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
   if(!await authorized())return;
   const current=await fs.lstat(this.directory);
   if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==info.dev||current.ino!==info.ino||
    !same(await fs.realpath(this.directory),this.directory))throw new Error('Boundary directory changed');
   const occupied=new Set<number>();
   const slots=await fs.opendir(this.directory);
   for await(const slot of slots){
    const match=/^(0|[1-9][0-9]{0,3})\.json$/.exec(slot.name);
    if(!match||!slot.isFile()||Number(match[1])>=this.capacity)throw new Error('Unexpected boundary entry');
    occupied.add(Number(match[1]));
   }
   for(let i=0;i<this.capacity;i++){
    const index=(start+i)%this.capacity;
    if(occupied.has(index))continue;
    if(!await authorized())return;
    try{await fs.link(temporary,path.join(this.directory,String(index)+'.json'));return;}
    catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
   }
   // Replacement never frees a slot. Older writers can only link into empty
   // slots, so they cannot overwrite the selected record while this lock is held.
   await this.replaceOldest(temporary,info,authorized);
  }finally{await fs.unlink(temporary).catch(()=>undefined);}
 }
 private async replaceOldest(temporary:string,directory:Awaited<ReturnType<typeof fs.lstat>>,
  authorized:()=>Promise<boolean>):Promise<void>{
  const lockInfo=await fs.lstat(this.maintenanceLock);
  {
   const checkDirectory=async()=>{
    const current=await fs.lstat(this.directory),lock=await fs.lstat(this.maintenanceLock);
    if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==directory.dev||current.ino!==directory.ino||
     !same(await fs.realpath(this.directory),this.directory)||!lock.isDirectory()||lock.isSymbolicLink()||
     lock.dev!==lockInfo.dev||lock.ino!==lockInfo.ino)throw new Error('Boundary maintenance location changed');
   };
   await checkDirectory();
   // Use modification time as a bounded approximation of publication age.
   // Batch metadata reads to avoid thousands of sequential filesystem calls.
   let oldest:{file:string;stat:Awaited<ReturnType<typeof fs.lstat>>}|undefined;
   for(let first=0;first<this.capacity;first+=32){
    const batch=await Promise.all(Array.from({length:Math.min(32,this.capacity-first)},async(_,offset)=>{
     const file=path.join(this.directory,String(first+offset)+'.json'),stat=await fs.lstat(file);
     if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024)throw new Error('Invalid boundary file');
     return {file,stat};
    }));
    for(const item of batch)if(!oldest||item.stat.mtimeMs<oldest.stat.mtimeMs||
     item.stat.mtimeMs===oldest.stat.mtimeMs&&item.file<oldest.file)oldest=item;
   }
   if(!oldest)throw new Error('Claude boundary storage is empty');
   const verified=await this.readSlot(oldest.file);
   if(verified.stat.dev!==oldest.stat.dev||verified.stat.ino!==oldest.stat.ino||
    verified.stat.mtimeMs!==oldest.stat.mtimeMs)throw new Error('Boundary record changed');
   if(!await authorized())return;
   await checkDirectory();
   const current=await fs.lstat(oldest.file);
   if(!current.isFile()||current.isSymbolicLink()||current.dev!==oldest.stat.dev||current.ino!==oldest.stat.ino||
    current.size!==oldest.stat.size||current.mtimeMs!==oldest.stat.mtimeMs||current.ctimeMs!==oldest.stat.ctimeMs)
     throw new Error('Boundary record changed');
   if(!await authorized())return;
   await fs.rename(temporary,oldest.file);
  }
 }
 private async readSlot(file:string):Promise<{row:ClaudeSessionBoundary;stat:Awaited<ReturnType<typeof fs.lstat>>}>{
   const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>1024)throw new Error('Invalid boundary file');
    const bytes=Buffer.alloc(stat.size);let offset=0;
    while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Boundary file changed');offset+=read.bytesRead;}
    const after=await handle.stat();if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs)throw new Error('Boundary file changed');
    const row:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));validateClaudeSessionBoundary(row,this.workspaceId);
    return {row,stat};
   }finally{await handle.close();}
 }
 async entries():Promise<ClaudeSessionBoundary[]>{
  let info;
  try{info=await fs.lstat(this.directory);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(this.directory),this.directory))throw new Error('Unsafe boundary directory');
  const result:ClaudeSessionBoundary[]=[];
  const entries=await fs.opendir(this.directory);
  for await(const item of entries){
   if(!/^(?:0|[1-9]\d{0,3})\.json$/.test(item.name)||Number(item.name.slice(0,-5))>=this.capacity||!item.isFile())
    throw new Error('Unexpected boundary entry');
   result.push((await this.readSlot(path.join(this.directory,item.name))).row);
  }
  return result.sort((a,b)=>b.observedAt-a.observedAt||a.observationId.localeCompare(b.observationId));
 }
}
