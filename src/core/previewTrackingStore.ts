import * as fs from 'fs/promises';
import { constants, BigIntStats } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

export interface PreviewTrackingState { schemaVersion:1; revision:string; value:unknown|null }
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const samePath=(a:string,b:string)=>process.platform==='win32'?path.relative(a,b)==='':a===b;

/** Coordinates preview tracking across extension hosts using short, exclusive writes. */
export class PreviewTrackingStore {
 private file:string;
 private lock:string;
 private initialized?:Promise<void>;
 constructor(private root:string){
  if(!path.isAbsolute(root))throw new Error('Invalid preview tracking directory');
  this.file=path.join(root,'lkw-preview-v1.json');this.lock=path.join(root,'lkw-preview-v1.lock');
 }
 private initialize():Promise<void>{
  return this.initialized??=(async()=>{
   await fs.mkdir(this.root,{recursive:true,mode:0o700});
   const original=await fs.stat(this.root,{bigint:true}),canonical=await fs.realpath(this.root),resolved=await fs.lstat(canonical,{bigint:true});
   assertStableStorageIdentity(original);
   if(!resolved.isDirectory()||resolved.isSymbolicLink()||!sameStableStorageIdentity(original,resolved))throw new Error('Invalid preview tracking directory');
   this.root=canonical;this.file=path.join(canonical,'lkw-preview-v1.json');this.lock=path.join(canonical,'lkw-preview-v1.lock');
  })();
 }
 private async locked<T>(action:(check:()=>Promise<void>)=>Promise<T>):Promise<T>{
  await this.initialize();
  const parent=await fs.lstat(this.root,{bigint:true});assertStableStorageIdentity(parent);
  const checkParent=async()=>{
   const current=await fs.lstat(this.root,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(parent,current)||
    !samePath(await fs.realpath(this.root),path.resolve(this.root)))throw new Error('Preview tracking directory changed');
  };
  await checkParent();
  let acquired=false;
  for(let attempt=0;attempt<20;attempt++){
   await checkParent();
   try{await fs.mkdir(this.lock,{mode:0o700});acquired=true;break;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  if(!acquired)throw new Error(`Preview tracking is busy or its lock was abandoned at ${this.lock}`);
  const lock=await fs.lstat(this.lock,{bigint:true});assertStableStorageIdentity(lock);
  const check=async()=>{
   await checkParent();const current=await fs.lstat(this.lock,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(lock,current))throw new Error('Preview tracking lock changed');
  };
  try{await check();return await action(check);}
  finally{await check();await fs.rmdir(this.lock);}
 }
 private async readFile():Promise<PreviewTrackingState|undefined>{
  let before:BigIntStats;
  try{before=await fs.lstat(this.file,{bigint:true});}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  assertStableStorageIdentity(before);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>16384n)throw new Error('Invalid preview tracking file');
  const handle=await fs.open(this.file,constants.O_RDONLY|(process.platform==='win32'?0:constants.O_NOFOLLOW??0));
  try{
   const info=await handle.stat({bigint:true});
   if(!info.isFile()||info.nlink!==1n||!sameStableStorageIdentity(before,info)||info.size>16384n)throw new Error('Preview tracking file changed');
   const bytes=Buffer.alloc(Number(info.size));let offset=0;
   while(offset<bytes.length){const result=await handle.read(bytes,offset,bytes.length-offset,offset);if(!result.bytesRead)throw new Error('Preview tracking file changed');offset+=result.bytesRead;}
   const after=await handle.stat({bigint:true}),located=await fs.lstat(this.file,{bigint:true});
   if(after.size!==info.size||after.mtimeNs!==info.mtimeNs||after.ctimeNs!==info.ctimeNs||
    !located.isFile()||located.isSymbolicLink()||!sameStableStorageIdentity(info,located))throw new Error('Preview tracking file changed');
   const state=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as PreviewTrackingState;
   if(!state||state.schemaVersion!==1||typeof state.revision!=='string'||!UUID.test(state.revision)||!('value' in state)||
    Object.keys(state).some(key=>!['schemaVersion','revision','value'].includes(key)))throw new Error('Invalid preview tracking state');
   return state;
  }finally{await handle.close();}
 }
 private async publish(value:unknown,check:()=>Promise<void>):Promise<PreviewTrackingState>{
  const state:PreviewTrackingState={schemaVersion:1,revision:randomUUID(),value:value??null};
  const bytes=Buffer.from(JSON.stringify(state),'utf8');if(bytes.length>16384)throw new Error('Preview tracking state exceeds its limit');
  const temporary=path.join(this.root,`lkw-preview-${randomUUID()}.tmp`);
  await check();
  const handle=await fs.open(temporary,'wx',0o600);
  try{
   try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
   await check();await fs.rename(temporary,this.file);return state;
  }
  finally{await fs.unlink(temporary).catch(()=>undefined);}
 }
 async read(legacy:unknown):Promise<PreviewTrackingState>{
  return this.locked(async check=>{const state=await this.readFile();return state??await this.publish(legacy,check);});
 }
 async compareAndSet(revision:string,value:unknown):Promise<PreviewTrackingState>{
  return this.locked(async check=>{
   const current=await this.readFile();
   if(!current||current.revision!==revision)throw new Error('Preview tracking changed in another window. Retry the operation.');
   return this.publish(value,check);
  });
 }
}
