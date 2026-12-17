import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { containsLikelySecret } from './secretDetection';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

export interface ManualTaskPoint {sessionId:string;sequence:number;checkpointId:string;}
export interface ManualAgentTask {
 schemaVersion:1;id:string;workspaceId:string;agent:string;description:string;startedAt:number;start:ManualTaskPoint;
}
export interface ManualTaskEnd {schemaVersion:1;id:string;workspaceId:string;endedAt:number;outcome:'completed'|'failed'|'interrupted';end:ManualTaskPoint;}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ID=/^[\w-]{1,128}$/;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fields=(v:Record<string,unknown>,names:string[])=>Object.keys(v).length===names.length&&Object.keys(v).every(k=>names.includes(k));
const timestamp=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=8_640_000_000_000_000;
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export function validManualTaskLabel(v:unknown,max:number):v is string{
 return typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)&&!containsLikelySecret(v);
}
function validPoint(v:unknown):v is ManualTaskPoint{
 return obj(v)&&fields(v,['sessionId','sequence','checkpointId'])&&typeof v.sessionId==='string'&&ID.test(v.sessionId)&&
  Number.isSafeInteger(v.sequence)&&Number(v.sequence)>=2&&typeof v.checkpointId==='string'&&UUID.test(v.checkpointId);
}
function validate(v:unknown,workspaceId:string,end:boolean):asserts v is ManualAgentTask|ManualTaskEnd{
 if(!obj(v)||v.schemaVersion!==1||v.workspaceId!==workspaceId||typeof v.id!=='string'||!UUID.test(v.id))throw new Error('Invalid manual task');
 if(end){
  if(!fields(v,['schemaVersion','id','workspaceId','endedAt','outcome','end'])||!timestamp(v.endedAt)||
   typeof v.outcome!=='string'||!['completed','failed','interrupted'].includes(v.outcome)||!validPoint(v.end))throw new Error('Invalid manual task end');
 }else if(!fields(v,['schemaVersion','id','workspaceId','agent','description','startedAt','start'])||
  !validManualTaskLabel(v.agent,64)||!validManualTaskLabel(v.description,256)||!timestamp(v.startedAt)||!validPoint(v.start))
  throw new Error('Invalid manual task start');
}
/** Validate an immutable manual-task record before copying or interpreting it. */
export function validateManualTaskRecord(value:unknown,workspaceId:string,end:boolean):asserts value is ManualAgentTask|ManualTaskEnd{
 validate(value,workspaceId,end);
}

/** Explicit user-reported boundaries. Immutable records never alter the history stream. */
export class ManualAgentTaskStore {
 private readonly dir:string;
 constructor(root:string,private readonly workspaceId:string){
  if(!path.isAbsolute(root)||!/^[a-f0-9]{64}$/.test(workspaceId))throw new Error('Invalid manual task storage');
  this.dir=path.join(root,'manual-agent-tasks-v1');
 }
 private async directory(create:boolean):Promise<boolean>{
  if(create){
   const root=path.dirname(this.dir),identity=await fs.lstat(root,{bigint:true});assertStableStorageIdentity(identity);
   const check=async()=>{const current=await fs.lstat(root,{bigint:true});
    if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,identity)||!same(await fs.realpath(root),root))
     throw new Error('Manual task storage root changed');};
   await check();
   const handle=process.platform==='linux'?await fs.open(root,constants.O_RDONLY|constants.O_DIRECTORY|(constants.O_NOFOLLOW??0)):undefined;
   try{
    if(handle&&!sameStableStorageIdentity(await handle.stat({bigint:true}),identity))throw new Error('Manual task storage root changed');
    const directory=handle?path.join('/proc/self/fd/'+handle.fd,path.basename(this.dir)):this.dir;
    await check();await fs.mkdir(directory,{mode:0o700}).catch(e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});await check();
   }finally{await handle?.close();}
  }
  try{const stat=await fs.lstat(this.dir);if(!stat.isDirectory()||stat.isSymbolicLink()||
   (process.platform==='win32'?(await fs.realpath(this.dir)).toLowerCase()!==this.dir.toLowerCase():await fs.realpath(this.dir)!==this.dir))throw new Error('Invalid manual task directory');return true;}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}
 }
 /** Shared with closed-store maintenance. An abandoned lock is never stolen. */
 private async locked<T>(action:(base:string,check:()=>Promise<void>)=>Promise<T>):Promise<T>{
  if(!await this.directory(true))throw new Error('Manual task storage unavailable');
  const parent=await fs.lstat(this.dir,{bigint:true});assertStableStorageIdentity(parent);
  const checkParent=async()=>{const current=await fs.lstat(this.dir,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,parent)||!same(await fs.realpath(this.dir),this.dir))
    throw new Error('Manual task directory changed');};
  const handle=process.platform==='linux'?await fs.open(this.dir,constants.O_RDONLY|constants.O_DIRECTORY|(constants.O_NOFOLLOW??0)):undefined;
  try{
   if(handle&&!sameStableStorageIdentity(await handle.stat({bigint:true}),parent))throw new Error('Manual task directory changed');
   const base=handle?'/proc/self/fd/'+handle.fd:this.dir,lock=path.join(base,'.write-lock');let acquired=false;
   for(let attempt=0;attempt<20;attempt++){
    await checkParent();
    try{await fs.mkdir(lock,{mode:0o700});acquired=true;break;}
    catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await new Promise(resolve=>setTimeout(resolve,50));}
   }
   if(!acquired)throw new Error('Manual task storage is busy or has an abandoned lock');
   const identity=await fs.lstat(lock,{bigint:true});assertStableStorageIdentity(identity);
   const check=async()=>{await checkParent();const current=await fs.lstat(lock,{bigint:true});
    if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,identity))throw new Error('Manual task writer lock changed');};
   try{await check();await this.recoverLinkedTemps(base,check);const result=await action(base,check);await check();return result;}
   finally{
    const current=await fs.lstat(lock,{bigint:true}).catch(()=>undefined);
    if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,identity))
     await fs.rmdir(lock).catch(()=>undefined);
   }
  }finally{await handle?.close();}
 }
 /** A crash after link() can leave exactly one extra temporary hard link. */
 private async matchingTemp(base:string,stat:{dev:number;ino:number;nlink:number}):Promise<string|undefined>{
  if(stat.nlink!==2)return undefined;
  let match:string|undefined,count=0;
  for await(const entry of await fs.opendir(base)){
   if(++count>1500)throw new Error('Manual task storage exceeds its limit');
   if(!entry.name.endsWith('.tmp')||!UUID.test(entry.name.slice(0,-4)))continue;
   const file=path.join(base,entry.name),current=await fs.lstat(file).catch(()=>undefined);
   if(current?.isFile()&&!current.isSymbolicLink()&&current.nlink===2&&current.dev===stat.dev&&current.ino===stat.ino){
    if(match)throw new Error('Ambiguous manual task temporary link');match=file;
   }
  }
  return match;
 }
 private async recoverLinkedTemps(base:string,check:()=>Promise<void>):Promise<void>{
  let count=0;
  for await(const entry of await fs.opendir(base)){
   if(++count>1500)throw new Error('Manual task storage exceeds its limit');
   if(!entry.name.endsWith('.tmp')||!UUID.test(entry.name.slice(0,-4)))continue;
   const temp=path.join(base,entry.name),stat=await fs.lstat(temp);
   if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==2)continue;
   if(stat.size>4096)throw new Error('Invalid manual task links');
   const handle=await fs.open(temp,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
   let value:unknown;
   try{
    const opened=await handle.stat();if(!opened.isFile()||opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size!==stat.size)
     throw new Error('Manual task links changed');
    const bytes=Buffer.alloc(stat.size);let offset=0;
    while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Manual task links changed');offset+=read.bytesRead;}
    if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Manual task links changed');
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   }finally{await handle.close();}
   const end=obj(value)&&Object.hasOwn(value,'endedAt');validate(value,this.workspaceId,end);
   const file=path.join(base,`${value.id}.${end?'end':'start'}.json`),target=await fs.lstat(file);
   if(!target.isFile()||target.isSymbolicLink()||target.nlink!==2||target.dev!==stat.dev||target.ino!==stat.ino||
    await this.matchingTemp(base,target)!==temp)throw new Error('Manual task links changed');
   await this.read(value.id,end,base);
   const current=await fs.lstat(temp);
   if(!current.isFile()||current.isSymbolicLink()||current.nlink!==2||current.dev!==stat.dev||current.ino!==stat.ino)
    throw new Error('Manual task links changed');
   await check();await fs.unlink(temp);
  }
 }
 private async read(id:string,end:boolean,base=this.dir):Promise<ManualAgentTask|ManualTaskEnd>{
  if(!UUID.test(id))throw new Error('Invalid manual task ID');
  const file=path.join(base,`${id}.${end?'end':'start'}.json`),stat=await fs.lstat(file);
  const validLinks=async(info:typeof stat)=>{
   if(info.nlink===1)return true;
   if(info.nlink!==2)return false;
   if(await this.matchingTemp(base,info))return true;
   const current=await fs.lstat(file);return current.isFile()&&!current.isSymbolicLink()&&current.nlink===1&&current.dev===info.dev&&current.ino===info.ino;
  };
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096||!await validLinks(stat))throw new Error('Invalid manual task file');
  const handle=await fs.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try{
   const info=await handle.stat();if(!info.isFile()||info.dev!==stat.dev||info.ino!==stat.ino||info.size>4096||!await validLinks(info))throw new Error('Invalid manual task file');
   const bytes=Buffer.alloc(info.size);let offset=0;
   while(offset<bytes.length){const r=await handle.read(bytes,offset,bytes.length-offset,offset);if(!r.bytesRead)throw new Error('Manual task changed');offset+=r.bytesRead;}
   const after=await handle.stat();
   if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead||after.size!==info.size||after.mtimeMs!==info.mtimeMs||
    after.ctimeMs!==info.ctimeMs&&!(info.nlink===2&&after.nlink===1))throw new Error('Manual task changed');
   const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));validate(value,this.workspaceId,end);
   if(value.id!==id)throw new Error('Manual task identity mismatch');return value;
  }finally{await handle.close();}
 }
 private async publish(value:ManualAgentTask|ManualTaskEnd,end:boolean,base:string,check:()=>Promise<void>):Promise<void>{
  validate(value,this.workspaceId,end);await check();
  const temp=path.join(base,`${randomUUID()}.tmp`),target=path.join(base,`${value.id}.${end?'end':'start'}.json`);
  // Hard-link publication never overwrites a boundary, including one written
  // by an older host. A leftover matching temporary link is recoverable.
  const handle=await fs.open(temp,'wx',0o600);
  const identity=await handle.stat({bigint:true});assertStableStorageIdentity(identity);
  try{
   await check();await handle.writeFile(JSON.stringify(value),'utf8');await handle.sync();await check();await fs.link(temp,target);
   const published=await fs.lstat(target,{bigint:true}),opened=await handle.stat({bigint:true});
   if(!published.isFile()||published.isSymbolicLink()||!sameStableStorageIdentity(published,identity)||
    !sameStableStorageIdentity(opened,identity)||JSON.stringify(await this.read(value.id,end,base))!==JSON.stringify(value))
    throw new Error('Manual task publication changed; inspect the stored boundary');
   await check();
  }
  finally{
   await handle.close().catch(()=>undefined);
   const current=await fs.lstat(temp,{bigint:true}).catch(()=>undefined);
   if(current?.isFile()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,identity))await fs.unlink(temp).catch(()=>undefined);
  }
 }
 async start(agent:string,description:string,point:ManualTaskPoint):Promise<ManualAgentTask>{
  return this.locked(async(base,check)=>{
   if((await this.listAt(base)).length>=500)throw new Error('Manual task storage exceeds its limit');
   const task:ManualAgentTask={schemaVersion:1,id:randomUUID(),workspaceId:this.workspaceId,agent:agent.trim(),description:description.trim(),startedAt:Date.now(),start:point};
   await this.publish(task,false,base,check);return task;
  });
 }
 async finish(id:string,outcome:ManualTaskEnd['outcome'],point:ManualTaskPoint):Promise<ManualTaskEnd>{
  return this.locked(async(base,check)=>{
   const task=await this.read(id,false,base) as ManualAgentTask;
   if(point.sessionId===task.start.sessionId&&point.sequence<task.start.sequence)throw new Error('Invalid task endpoint');
   const end:ManualTaskEnd={schemaVersion:1,id,workspaceId:this.workspaceId,endedAt:Date.now(),outcome,end:point};
   if(end.endedAt<task.startedAt)throw new Error('Invalid task time');
   await this.publish(end,true,base,check);return end;
  });
 }
 async list():Promise<{task:ManualAgentTask;end?:ManualTaskEnd}[]>{
  if(!await this.directory(false))return[];
  const parent=await fs.lstat(this.dir,{bigint:true});assertStableStorageIdentity(parent);
  const check=async()=>{const current=await fs.lstat(this.dir,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,parent)||!same(await fs.realpath(this.dir),this.dir))
    throw new Error('Manual task directory changed');};
  const handle=process.platform==='linux'?await fs.open(this.dir,constants.O_RDONLY|constants.O_DIRECTORY|(constants.O_NOFOLLOW??0)):undefined;
  try{
   if(handle&&!sameStableStorageIdentity(await handle.stat({bigint:true}),parent))throw new Error('Manual task directory changed');
   await check();const rows=await this.listAt(handle?'/proc/self/fd/'+handle.fd:this.dir);await check();return rows;
  }finally{await handle?.close();}
 }
 private async listAt(base:string):Promise<{task:ManualAgentTask;end?:ManualTaskEnd}[]>{
  const rows:{task:ManualAgentTask;end?:ManualTaskEnd}[]=[];let entries=0;
  for await(const entry of await fs.opendir(base)){
   if(++entries>1500)throw new Error('Manual task storage exceeds its limit');
   const match=/^(.+)\.start\.json$/.exec(entry.name);if(!match||!UUID.test(match[1]!))continue;
   const task=await this.read(match[1]!,false,base) as ManualAgentTask;
   let end:ManualTaskEnd|undefined;
   try{end=await this.read(task.id,true,base) as ManualTaskEnd;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
   if(end&&(end.endedAt<task.startedAt||end.end.sessionId===task.start.sessionId&&end.end.sequence<task.start.sequence))throw new Error('Invalid manual task interval');
   rows.push({task,...(end?{end}:{})});if(rows.length>500)throw new Error('Manual task storage exceeds its limit');
  }
  return rows.sort((a,b)=>b.task.startedAt-a.task.startedAt||a.task.id.localeCompare(b.task.id));
 }
}
