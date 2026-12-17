import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { createHash, randomUUID, randomInt } from 'crypto';

const HASH=/^[a-f0-9]{64}$/;
const LIMIT=2000;
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export type ClineBoundaryKind='task-started'|'task-resumed'|'task-cancelled'|'task-completed';
export interface ClineTaskBoundary {
 schemaVersion:1; adapter:'cline'; workspaceId:string; observationId:string;
 taskKey:string; kind:ClineBoundaryKind; observedAt:number;
}
const kinds:Record<string,ClineBoundaryKind>={
 TaskStart:'task-started',TaskResume:'task-resumed',TaskCancel:'task-cancelled',TaskComplete:'task-completed',
};
export function parseClineTaskBoundary(input:unknown,workspaceId:string,observedAt=Date.now()):ClineTaskBoundary {
 if(!HASH.test(workspaceId)||!input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid Cline boundary');
 const r=input as Record<string,unknown>;
 if(typeof r.hookName!=='string'||!Object.prototype.hasOwnProperty.call(kinds,r.hookName)||typeof r.taskId!=='string'||
   !/^[a-zA-Z0-9_-]{1,256}$/.test(r.taskId))throw new Error('Invalid Cline boundary');
 const section=r[r.hookName[0]!.toLowerCase()+r.hookName.slice(1)];
 if(!section||typeof section!=='object'||Array.isArray(section))throw new Error('Invalid Cline boundary');
 const metadata=(section as Record<string,unknown>).taskMetadata;
 if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||
  (metadata as Record<string,unknown>).taskId!==r.taskId)throw new Error('Invalid Cline boundary');
 const row:ClineTaskBoundary={schemaVersion:1,adapter:'cline',workspaceId,observationId:randomUUID(),
  taskKey:createHash('sha256').update(JSON.stringify(['cline-task-v1',workspaceId,r.taskId])).digest('hex'),
  kind:kinds[r.hookName]!,observedAt};
 validateClineTaskBoundary(row,workspaceId);return row;
}
export function validateClineTaskBoundary(value:unknown,workspaceId:string):asserts value is ClineTaskBoundary {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid Cline boundary');
 const r=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','observationId','taskKey','kind','observedAt'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||r.schemaVersion!==1||
  r.adapter!=='cline'||r.workspaceId!==workspaceId||typeof r.observationId!=='string'||
  !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(r.observationId)||
  typeof r.taskKey!=='string'||!HASH.test(r.taskKey)||!Object.values(kinds).includes(r.kind as ClineBoundaryKind)||
  !Number.isSafeInteger(r.observedAt)||Number(r.observedAt)<0||Number(r.observedAt)>8_640_000_000_000_000)
  throw new Error('Invalid Cline boundary');
}
/** Bounded fixed slots, serialized with the maintenance writer lock. */
export class ClineTaskBoundaryStore {
 private readonly directory:string;
 constructor(root:string,private readonly workspaceId:string,private readonly capacity=LIMIT){
  if(!path.isAbsolute(root)||!HASH.test(workspaceId)||!Number.isSafeInteger(capacity)||capacity<1||capacity>LIMIT)
   throw new Error('Invalid Cline boundary store');
  this.directory=path.join(root,'cline-task-boundaries-v1');
 }
 private async directoryInfo(create=false){
  if(create)await fs.mkdir(this.directory,{mode:0o700}).catch(e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});
  let info;
  try{info=await fs.lstat(this.directory);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(this.directory),this.directory))throw new Error('Unsafe Cline boundary directory');
  return info;
 }
 private async read(name:string):Promise<ClineTaskBoundary>{
  const file=path.join(this.directory,name),before=await fs.lstat(file);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>1024)throw new Error('Invalid Cline boundary slot');
  const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try{
   const stat=await handle.stat();
   if(!stat.isFile()||stat.dev!==before.dev||stat.ino!==before.ino||stat.size!==before.size)throw new Error('Cline boundary changed');
   const bytes=Buffer.alloc(stat.size);let offset=0;
   while(offset<bytes.length){const result=await handle.read(bytes,offset,bytes.length-offset,offset);if(!result.bytesRead)throw new Error('Cline boundary changed');offset+=result.bytesRead;}
   const after=await handle.stat();
   if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs)throw new Error('Cline boundary changed');
   const row:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));validateClineTaskBoundary(row,this.workspaceId);return row;
  }finally{await handle.close();}
 }
 private async names():Promise<string[]>{
  const names:string[]=[];
  for await(const entry of await fs.opendir(this.directory)){
   if(entry.name==='.write-lock'&&entry.isDirectory())continue;
   if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(entry.name)||Number(entry.name.slice(0,-5))>=this.capacity||!entry.isFile())
    throw new Error('Unexpected Cline boundary entry');
   names.push(entry.name);
  }
  return names;
 }
 async append(row:ClineTaskBoundary,authorized:()=>Promise<boolean>):Promise<void>{
  validateClineTaskBoundary(row,this.workspaceId);if(!await authorized())return;
  const dir=await this.directoryInfo(true);if(!dir)throw new Error('Cline boundary directory unavailable');
  const lock=path.join(this.directory,'.write-lock');let acquired=false;
  for(let i=0;i<40;i++){
   if(!await authorized())return;
   try{await fs.mkdir(lock,{mode:0o700});acquired=true;break;}
   catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;await new Promise(resolve=>setTimeout(resolve,25));}
  }
  if(!acquired)throw new Error('Cline boundary writer is busy or abandoned');
  const lockInfo=await fs.lstat(lock);
  const check=async()=>{
   const current=await this.directoryInfo(),l=await fs.lstat(lock);
   if(!current||current.dev!==dir.dev||current.ino!==dir.ino||!l.isDirectory()||l.isSymbolicLink()||
    l.dev!==lockInfo.dev||l.ino!==lockInfo.ino)throw new Error('Cline boundary lock changed');
   return await authorized();
  };
  const tmp=path.join(path.dirname(this.directory),'.cline-boundary-'+randomUUID()+'.tmp');
  try{
   const handle=await fs.open(tmp,'wx',0o600);
   try{await handle.writeFile(JSON.stringify(row));await handle.sync();}finally{await handle.close();}
   const names=await this.names(),occupied=new Set(names),start=randomInt(this.capacity);
   for(let i=0;i<this.capacity;i++){
    const name=String((start+i)%this.capacity)+'.json';
    if(occupied.has(name))continue;
    if(!await check())return;
    await fs.link(tmp,path.join(this.directory,name));return;
   }
   let oldest:{name:string;time:number;id:string}|undefined;
   for(const name of names){
    const previous=await this.read(name);
    if(!oldest||previous.observedAt<oldest.time||previous.observedAt===oldest.time&&name<oldest.name)
     oldest={name,time:previous.observedAt,id:previous.observationId};
   }
   if(!oldest)throw new Error('Invalid Cline boundary slots');
   if((await this.read(oldest.name)).observationId!==oldest.id)throw new Error('Cline boundary changed');
   if(!await check())return;
   await fs.rename(tmp,path.join(this.directory,oldest.name));
  }finally{
   await fs.unlink(tmp).catch(()=>undefined);
   const current=await fs.lstat(lock).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&current.dev===lockInfo.dev&&current.ino===lockInfo.ino)
    await fs.rmdir(lock).catch(()=>undefined);
  }
 }
 async entries():Promise<ClineTaskBoundary[]>{
  if(!await this.directoryInfo())return [];
  const names=await this.names(),rows:ClineTaskBoundary[]=[];
  for(let i=0;i<names.length;i+=32)rows.push(...await Promise.all(names.slice(i,i+32).map(name=>this.read(name))));
  return rows.sort((a,b)=>b.observedAt-a.observedAt||a.observationId.localeCompare(b.observationId));
 }
}
