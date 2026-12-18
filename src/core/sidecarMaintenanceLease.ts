import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants } from 'fs';
import { randomUUID } from 'crypto';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
type DirectoryIdentity={dev:string;ino:string};
export interface SidecarDirectoryGuard {
 mkdir(directory:string,identity:DirectoryIdentity,name:string):Promise<DirectoryIdentity>;
 pin(directory:string,identity:DirectoryIdentity):Promise<{dispose():Promise<void>}>;
}
/** Coordinate with the current verification and memory writer locks. Never reclaim another writer's lock. */
export async function withExclusiveSidecarMaintenance<T>(root:string,checkHistory:()=>Promise<void>,
 action:(check:()=>Promise<void>)=>Promise<T>,guard:SidecarDirectoryGuard):Promise<T>{
 const rootInfo=await fs.lstat(root,{bigint:true});assertStableStorageIdentity(rootInfo);
 const rootIdentity={dev:rootInfo.dev.toString(),ino:rootInfo.ino.toString()};
 const checkRoot=async()=>{
  await checkHistory();const current=await fs.lstat(root,{bigint:true});
  if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,rootInfo)||
   !same(await fs.realpath(root),root))throw new Error('Sidecar maintenance root changed');
 };
 await checkRoot();
 const dirs:Array<{name:string;info:{dev:bigint;ino:bigint};created:boolean}>=[];
 const pins:Array<{dispose():Promise<void>}>=[];
 let verificationHandle:Awaited<ReturnType<typeof fs.open>>|undefined;
 let verificationIdentity:{dev:bigint;ino:bigint}|undefined;
 let memoryIdentity:{dev:bigint;ino:bigint}|undefined;
 let genericIdentity:{dev:bigint;ino:bigint}|undefined;
 let clineIdentity:{dev:bigint;ino:bigint}|undefined;
 const extraLocks:Array<{file:string;identity:{dev:bigint;ino:bigint}}>=[];
 const blackBoxFiles:Array<{file:string;identity:{dev:bigint;ino:bigint}}>=[];
 const verificationLock=path.join(root,'verification','verification-v1.jsonl.lock');
 const memoryLock=path.join(root,'memory-v1','.write-lock');
 const genericLock=path.join(root,'generic-agent-reports-v1','.write-lock');
 const clineLock=path.join(root,'cline-task-boundaries-v1','.write-lock');
 try{
  for(const name of ['verification','memory-v1','generic-agent-reports-v1','cline-task-boundaries-v1','copilot-session-boundaries-v1','cursor-session-boundaries-v1','causal-results-v1','manual-agent-tasks-v1','black-box']){
   await checkRoot();const directory=path.join(root,name);let created=false;
   let createdIdentity:DirectoryIdentity|undefined;
   try{await fs.lstat(directory,{bigint:true});}
   catch(error){
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
    createdIdentity=await guard.mkdir(root,rootIdentity,name);created=true;
   }
   const info=await fs.lstat(directory,{bigint:true});assertStableStorageIdentity(info);
   if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(directory),directory))throw new Error('Unsafe sidecar directory');
   if(createdIdentity&&(info.dev.toString()!==createdIdentity.dev||info.ino.toString()!==createdIdentity.ino))
    throw new Error('Created sidecar directory changed');
   // Only remove directories created by this operation, and only if still empty.
   dirs.push({name:directory,info,created});
   pins.push(await guard.pin(directory,{dev:info.dev.toString(),ino:info.ino.toString()}));
  }
  await checkRoot();
  try{verificationHandle=await fs.open(verificationLock,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
   (process.platform==='win32'?0:constants.O_NOFOLLOW??0),0o600);}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Verification writer is active or its lock is abandoned');throw error;}
  verificationIdentity=await verificationHandle.stat({bigint:true});assertStableStorageIdentity(verificationIdentity);
  await verificationHandle.writeFile(JSON.stringify({token:randomUUID(),pid:process.pid,host:os.hostname(),heartbeat:Date.now()}));
  await verificationHandle.sync();
  try{await fs.mkdir(memoryLock,{mode:0o700});}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Memory writer is active or its lock is abandoned');throw error;}
  memoryIdentity=await fs.lstat(memoryLock,{bigint:true});assertStableStorageIdentity(memoryIdentity);
  try{await fs.mkdir(genericLock,{mode:0o700});}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Generic report writer is active or its lock is abandoned');throw error;}
  genericIdentity=await fs.lstat(genericLock,{bigint:true});assertStableStorageIdentity(genericIdentity);
  try{await fs.mkdir(clineLock,{mode:0o700});}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Cline boundary writer is active or its lock is abandoned');throw error;}
  clineIdentity=await fs.lstat(clineLock,{bigint:true});assertStableStorageIdentity(clineIdentity);
  for(const name of ['copilot-session-boundaries-v1','cursor-session-boundaries-v1','causal-results-v1','manual-agent-tasks-v1']){
   const file=path.join(root,name,'.write-lock');
   try{await fs.mkdir(file,{mode:0o700});}
   catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Agent boundary writer is active or its lock is abandoned');throw error;}
   const identity=await fs.lstat(file,{bigint:true});assertStableStorageIdentity(identity);extraLocks.push({file,identity});
  }
  const blackBox=path.join(root,'black-box');
  for(const name of ['agent-observations-v1.jsonl','task-events-v1.jsonl','terminal-events-v1.jsonl','diagnostic-observations-v1.jsonl','debug-observations-v1.jsonl','codex-tool-observations-v1.jsonl']){
   const file=path.join(blackBox,name+'.lock');
   let handle:Awaited<ReturnType<typeof fs.open>>;
   try{handle=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
    (process.platform==='win32'?0:constants.O_NOFOLLOW??0),0o600);}
   catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Black Box writer is active or its lock is abandoned');throw error;}
   try{
    const identity=await handle.stat({bigint:true});assertStableStorageIdentity(identity);
    blackBoxFiles.push({file,identity});
    await handle.writeFile(JSON.stringify({token:randomUUID(),pid:process.pid,host:os.hostname(),heartbeat:Date.now()}));
    await handle.sync();
   }finally{await handle.close();}
  }
  const claudeLock=path.join(blackBox,'.claude-boundary-maintenance.lock');
  try{await fs.mkdir(claudeLock,{mode:0o700});}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Claude boundary writer is active or its lock is abandoned');throw error;}
  const claudeIdentity=await fs.lstat(claudeLock,{bigint:true});assertStableStorageIdentity(claudeIdentity);
  extraLocks.push({file:claudeLock,identity:claudeIdentity});
  const check=async()=>{
   await checkRoot();
   for(const dir of dirs){
    const current=await fs.lstat(dir.name,{bigint:true});
    if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,dir.info)||
     !same(await fs.realpath(dir.name),dir.name))throw new Error('Sidecar directory changed');
   }
   const v=await fs.lstat(verificationLock,{bigint:true}),m=await fs.lstat(memoryLock,{bigint:true}),
    g=await fs.lstat(genericLock,{bigint:true}),c=await fs.lstat(clineLock,{bigint:true});
   if(!v.isFile()||v.isSymbolicLink()||v.nlink!==1n||!sameStableStorageIdentity(v,verificationIdentity!)||
    !m.isDirectory()||m.isSymbolicLink()||!sameStableStorageIdentity(m,memoryIdentity!)||
    !g.isDirectory()||g.isSymbolicLink()||!sameStableStorageIdentity(g,genericIdentity!)||
    !c.isDirectory()||c.isSymbolicLink()||!sameStableStorageIdentity(c,clineIdentity!))throw new Error('Sidecar maintenance lock changed');
   for(const lock of extraLocks){const current=await fs.lstat(lock.file,{bigint:true});
    if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,lock.identity))throw new Error('Agent boundary maintenance lock changed');}
   for(const lock of blackBoxFiles){const current=await fs.lstat(lock.file,{bigint:true});
    if(!current.isFile()||current.isSymbolicLink()||current.nlink!==1n||!sameStableStorageIdentity(current,lock.identity))
     throw new Error('Black Box maintenance lock changed');}
  };
  await check();const result=await action(check);await check();return result;
 }finally{
  // Never remove a replacement lock. A crash leaves a lock for manual recovery.
  for(const lock of extraLocks.reverse()){const current=await fs.lstat(lock.file,{bigint:true}).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,lock.identity))await fs.rmdir(lock.file).catch(()=>undefined);}
  for(const lock of blackBoxFiles.reverse()){const current=await fs.lstat(lock.file,{bigint:true}).catch(()=>undefined);
   if(current?.isFile()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,lock.identity))await fs.unlink(lock.file).catch(()=>undefined);}
  if(clineIdentity){const current=await fs.lstat(clineLock,{bigint:true}).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,clineIdentity))await fs.rmdir(clineLock).catch(()=>undefined);}
  if(genericIdentity){const current=await fs.lstat(genericLock,{bigint:true}).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,genericIdentity))await fs.rmdir(genericLock).catch(()=>undefined);}
  if(memoryIdentity){const current=await fs.lstat(memoryLock,{bigint:true}).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,memoryIdentity))await fs.rmdir(memoryLock).catch(()=>undefined);}
  await verificationHandle?.close().catch(()=>undefined);
  if(verificationIdentity){const current=await fs.lstat(verificationLock,{bigint:true}).catch(()=>undefined);
   if(current?.isFile()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,verificationIdentity))await fs.unlink(verificationLock).catch(()=>undefined);}
  for(const pin of pins.reverse())await pin.dispose().catch(()=>undefined);
  for(const dir of dirs.reverse())if(dir.created){
   const current=await fs.lstat(dir.name,{bigint:true}).catch(()=>undefined);
   if(current?.isDirectory()&&!current.isSymbolicLink()&&sameStableStorageIdentity(current,dir.info))
    await fs.rmdir(dir.name).catch(()=>undefined);
  }
 }
}
