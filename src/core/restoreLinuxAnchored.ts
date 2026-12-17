import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { decodeUtf8Text, hashContent, isSupportedText } from './content';
import { assertSafeRestorePath } from './pathSafety';

const MAX_BYTES=10*1024*1024;
const DIRECTORY=constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW;
const HASH=/^[a-f0-9]{64}$/;
type Handle=Awaited<ReturnType<typeof fs.open>>;
type Identity={dev:bigint;ino:bigint};
const same=(a:Identity,b:Identity)=>a.dev===b.dev&&a.ino===b.ino;
const missing=(e:unknown)=>(e as NodeJS.ErrnoException).code==='ENOENT';
const fdPath=(handle:Handle)=>'/proc/self/fd/'+handle.fd;
async function syncDirectory(base:string):Promise<void>{
 const handle=await fs.open(base,constants.O_RDONLY|constants.O_DIRECTORY);
 try{await handle.sync();}catch(error){
  if(!['EINVAL','ENOTSUP'].includes((error as NodeJS.ErrnoException).code??''))throw error;
 }finally{await handle.close();}
}
async function checkPrivateStage(stage:Handle,located:string):Promise<void>{
 const info=await stage.stat({bigint:true}),current=await fs.lstat(located,{bigint:true});
 if(!info.isDirectory()||!current.isDirectory()||!same(info,current)||
  info.uid!==BigInt(process.getuid!())||(info.mode&0o077n)!==0n)
  throw new Error('Unsafe restore staging directory');
}

/** A retained staging directory requires explicit recovery. Its contents are never discarded. */
export class LinuxRestoreRecoveryError extends Error {
 constructor(readonly relativePath:string,readonly recoveryPath:string,message:string){
  super(message+'; recovery directory: '+recoveryPath);this.name='LinuxRestoreRecoveryError';
 }
}

/** The directory contains the original and/or new file until the operation is committed. */
export function linuxRestoreStagePath(relativePath:string,transactionId:string):string{
 assertSafeRestorePath(relativePath);
 if(!/^[0-9a-f-]{36}$/.test(transactionId))throw new Error('Invalid restore transaction ID');
 const parent=path.posix.dirname(relativePath);
 const name='.'+hashContent(relativePath).slice(0,20)+'.'+transactionId+'.parallax-tmp.original';
 return parent==='.'?name:parent+'/'+name;
}

/**
 * Open every component without following links. Mutations use only the final
 * directory handle. The checks also detect directories moved during the work.
 * A same-user process can still move a pinned directory immediately after a
 * check. Linux does not provide a conditional rename against an open inode.
 */
async function withParent<T>(rootPath:string,relativePath:string,create:boolean,
 action:(base:string,check:()=>Promise<void>)=>Promise<T>):Promise<T|undefined>{
 if(process.platform!=='linux')throw new Error('Linux anchored restore requires Linux');
 assertSafeRestorePath(relativePath);
 if(!path.isAbsolute(rootPath)||path.resolve(rootPath)!==rootPath||await fs.realpath(rootPath)!==rootPath)
  throw new Error('Restore workspace root must be canonical');
 const root=rootPath,relativeParts=relativePath.split('/'),parents=relativeParts.slice(0,-1);
 if(parents.length>128)throw new Error('Restore path exceeds directory depth limit');
 const handles:Handle[]=[];
 try{
  let current=await fs.open('/',DIRECTORY);handles.push(current);
  let expected='/';
  for(const part of [...root.split('/').filter(Boolean),...parents]){
   const child=path.join(fdPath(current),part);expected=path.join(expected,part);
   let next:Handle;
   try{next=await fs.open(child,DIRECTORY);}
   catch(error){
    const code=(error as NodeJS.ErrnoException).code;
    if(code==='ELOOP'||code==='ENOTDIR'){
     const info=await fs.lstat(child).catch(()=>undefined);
     if(info?.isSymbolicLink())throw new Error('Refusing a symlink or outside restore directory');
    }
    if(!missing(error))throw error;
    if(expected===root||!expected.startsWith(root==='/'?'/':root+'/'))throw error;
    if(!create)return undefined;
    // Root must already exist. Never create a missing workspace root.
    if(!expected.startsWith(root==='/'?'/':root+'/')||expected===root)throw error;
    if(await fs.realpath(fdPath(current))!==path.dirname(expected))throw new Error('Restore directory changed');
    try{await fs.mkdir(child,{mode:0o755});await syncDirectory(fdPath(current));}
    catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    next=await fs.open(child,DIRECTORY);
   }
   handles.push(next);current=next;
   if(await fs.realpath(fdPath(current))!==expected)throw new Error('Restore directory changed');
  }
  const finalPath=path.join(root,...parents);
  const check=async()=>{
   if(await fs.realpath(fdPath(current))!==finalPath)throw new Error('Restore directory changed');
   const actual=await fs.stat(finalPath,{bigint:true}),pinned=await current.stat({bigint:true});
   if(!same(actual,pinned))throw new Error('Restore directory changed');
  };
  await check();const result=await action(fdPath(current),check);await check();return result;
 }finally{for(const handle of handles.reverse())await handle.close().catch(()=>undefined);}
}

type FileState={identity:Identity;hash:string;content:string};
async function inspect(file:string):Promise<FileState|undefined>{
 let handle:Handle;
 try{handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}
 catch(error){
  if(missing(error))return undefined;
  if((error as NodeJS.ErrnoException).code==='ELOOP')throw new Error('Refusing a restore symlink');
  throw error;
 }
 try{
  const before=await handle.stat({bigint:true});
  if(!before.isFile()||before.size>BigInt(MAX_BYTES))throw new Error('Restore file is unsupported or exceeds its size limit');
  const bytes=Buffer.alloc(Number(before.size));let offset=0;
  while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);
   if(!read.bytesRead)throw new Error('Restore file changed');offset+=read.bytesRead;}
  const after=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
  if(!same(before,located)||!located.isFile()||before.size!==after.size||before.mtimeNs!==after.mtimeNs||
   before.ctimeNs!==after.ctimeNs||(await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead)
   throw new Error('Restore file changed');
  if(!isSupportedText(bytes))throw new Error('Refusing to restore an unsupported or binary file');
  const content=decodeUtf8Text(bytes);
  return {identity:before,hash:hashContent(content),content};
 }finally{await handle.close();}
}

export async function readRestoreFileLinuxAnchored(rootPath:string,relativePath:string):Promise<string|undefined>{
 return withParent(rootPath,relativePath,false,async(base,check)=>{
  const state=await inspect(path.join(base,path.posix.basename(relativePath)));await check();return state?.content;
 });
}

/** No-clobber publication and verified staging. Transaction IDs make recovery discoverable. */
export async function restoreFileLinuxAnchored(rootPath:string,relativePath:string,expectedHash:string|undefined,
 content:string|undefined,transactionId:string=randomUUID(),
 recovery?:{allowedBackupHashes:readonly (string|undefined)[]}):Promise<void>{
 if(expectedHash!==undefined&&!HASH.test(expectedHash))throw new Error('Invalid restore content hash');
 if(content!==undefined&&(!isSupportedText(Buffer.from(content,'utf8'))||decodeUtf8Text(Buffer.from(content,'utf8'))!==content))
  throw new Error('Unsupported restore content');
 const stagePath=linuxRestoreStagePath(relativePath,transactionId);
 let changed=false;
 let visited:boolean|undefined;
 try{visited=await withParent(rootPath,relativePath,content!==undefined,async(base,check)=>{
  const target=path.join(base,path.posix.basename(relativePath)),stage=path.join(base,path.posix.basename(stagePath));
  const temporary=path.join(base,path.posix.basename(stagePath).slice(0,-'.original'.length));
  const initial=await inspect(target);
  if(initial?.hash!==expectedHash)throw new Error('Workspace file changed after the restore preview; refresh and try again');
  // Recovery may publish a reviewed endpoint from an existing stage. Keep
  // every pre-existing entry until the caller explicitly reviews its cleanup.
  if(recovery){
   if(expectedHash!==undefined)throw new Error('Staged recovery requires an absent target');
   let existing:Handle|undefined;
   try{existing=await fs.open(stage,DIRECTORY);}catch(error){if(!missing(error))throw error;}
   if(existing){
    try{
     await checkPrivateStage(existing,stage);
     const stageBase=fdPath(existing),entries=await fs.readdir(stageBase);
     if(entries.some(name=>name!=='file'&&name!=='new'))throw new Error('Unexpected restore backup entry');
     const desired=content===undefined?undefined:hashContent(content);
     let source:string|undefined;
     for(const name of entries){
      const file=path.join(stageBase,name),state=await inspect(file);
      if(!state||!recovery.allowedBackupHashes.includes(state.hash))throw new Error('Restore backup changed after recovery preview');
      if(state.hash===desired)source=file;
     }
     if(desired!==undefined&&!recovery.allowedBackupHashes.includes(desired))throw new Error('Unreviewed restore endpoint');
     await check();
     if(desired!==undefined){
      if(!source){
       if(entries.includes('new'))throw new Error('Reviewed restore endpoint is missing from backup');
       source=path.join(stageBase,'new');
       const output=await fs.open(source,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
       try{await output.writeFile(content!,'utf8');await output.sync();}finally{await output.close();}
       await syncDirectory(stageBase);
       const written=await inspect(source);if(written?.hash!==desired)throw new Error('Restore staging content changed');
      }
      await checkPrivateStage(existing,stage);await check();
      await fs.link(source,target);changed=true;
      await syncDirectory(base);
     }
     return;
    }finally{await existing.close();}
   }
  }
  if(content===undefined&&!initial)return true;
  await check();await fs.mkdir(stage,{mode:0o700});await syncDirectory(base);
  const stageHandle=await fs.open(stage,DIRECTORY),stageBase=fdPath(stageHandle);
 const original=path.join(stageBase,'file'),next=path.join(stageBase,'new');
  let moved=false,createdNew:FileState|undefined,committed=false,retain=false,temporaryCreated=false;
  const finishStage=async()=>{
   if(createdNew){
    try{const current=await inspect(next);
     if(current&&same(current.identity,createdNew.identity)&&current.hash===createdNew.hash){
      await checkPrivateStage(stageHandle,stage);await fs.unlink(next);await syncDirectory(stageBase);
     }else if(current)retain=true;
    }catch{retain=true;}
   }
   const stageIdentity=await stageHandle.stat({bigint:true});await stageHandle.close();
   if(!retain){
    const located=await fs.lstat(stage,{bigint:true}).catch(()=>undefined);
    if(!located||!same(located,stageIdentity))throw new LinuxRestoreRecoveryError(relativePath,stagePath,'Restore staging directory changed');
    try{await fs.rmdir(stage);await syncDirectory(base);}catch{throw new LinuxRestoreRecoveryError(relativePath,stagePath,'Restore staging directory could not be removed');}
   }
   if(retain)throw new LinuxRestoreRecoveryError(relativePath,stagePath,'Restore staging data was retained');
  };
  const recover=async()=>{
   if(!moved)return;
   // A hard link never replaces a concurrently created target. Directories
   // and other non-linkable replacements remain available in the stage.
   try{
    await checkPrivateStage(stageHandle,stage);
    const before=await fs.lstat(original,{bigint:true});
    await fs.link(original,target);
    const linked=await fs.lstat(target,{bigint:true}),current=await fs.lstat(original,{bigint:true});
    if(!same(before,linked)||!same(before,current))throw new Error('Staged original changed');
    await fs.unlink(original);moved=false;changed=false;await syncDirectory(stageBase);await syncDirectory(base);
   }
   catch{retain=true;}
  };
  try{
   await checkPrivateStage(stageHandle,stage);
   const stageInfo=await stageHandle.stat({bigint:true}),stageLocated=await fs.lstat(stage,{bigint:true});
   if(!same(stageInfo,stageLocated)||await fs.realpath(stageBase)!==path.join(await fs.realpath(base),path.posix.basename(stagePath)))
    throw new Error('Restore staging directory changed');
   if((await fs.readdir(stageBase)).length)throw new Error('Restore staging directory is not empty');
   if(content!==undefined){
    const handle=await fs.open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    temporaryCreated=true;
    let created:Identity;
    try{created=await handle.stat({bigint:true});await handle.writeFile(content,'utf8');await handle.sync();}finally{await handle.close();}
    // Move the publication into the private directory before using it. A
    // replaced temporary is retained and never published or removed.
    await checkPrivateStage(stageHandle,stage);
    await fs.rename(temporary,next);temporaryCreated=false;await syncDirectory(stageBase);await syncDirectory(base);
    createdNew=await inspect(next);
    if(!createdNew||!same(createdNew.identity,created)||createdNew.hash!==hashContent(content)){
     createdNew=undefined;retain=true;throw new Error('Restore staging content changed');
    }
   }
   await check();
   if(initial){
    await checkPrivateStage(stageHandle,stage);
    await fs.rename(target,original);moved=true;changed=true;
    await syncDirectory(stageBase);await syncDirectory(base);
    const staged=await inspect(original);
    if(!staged||!same(staged.identity,initial.identity)||staged.hash!==expectedHash)
     throw new Error('Workspace file changed during restore');
   }
   await check();
   if(content!==undefined){
    await checkPrivateStage(stageHandle,stage);await fs.link(next,target);committed=true;changed=true;await syncDirectory(base);
    const published=await inspect(target);
    if(!published||!createdNew||!same(published.identity,createdNew.identity)||published.hash!==createdNew.hash)
     throw new Error('Published restore file changed');
   }
   if(moved){
    const staged=await inspect(original);
    if(!staged||!initial||!same(staged.identity,initial.identity)||staged.hash!==expectedHash)
     throw new Error('Staged original changed during restore');
    await checkPrivateStage(stageHandle,stage);
    await fs.unlink(original);moved=false;await syncDirectory(stageBase);
   }
   committed=true;
  }catch(error){
   if(temporaryCreated)retain=true;
   if(!committed)await recover();
   else if(moved)retain=true;
   if(retain)throw new LinuxRestoreRecoveryError(relativePath,stagePath,'Restore could not safely recover the staged original');
   throw error;
  }finally{await finishStage();}
  return true;
 });}catch(error){
  if(changed&&!(error instanceof LinuxRestoreRecoveryError))
   throw new LinuxRestoreRecoveryError(relativePath,stagePath,'Restore changed the workspace before failing: '+String(error));
  throw error;
 }
 if(visited===undefined&&expectedHash!==undefined)throw new Error('Workspace file changed after the restore preview; refresh and try again');
}

/** Read retained endpoints for journal-based recovery without following links. */
export async function readLinuxRestoreBackup(rootPath:string,relativePath:string,transactionId:string):
 Promise<{original?:string;newContent?:string}|undefined>{
 const stagePath=linuxRestoreStagePath(relativePath,transactionId);
 return withParent(rootPath,stagePath,false,async(base,check)=>{
  let stage:Handle;
  try{stage=await fs.open(path.join(base,path.posix.basename(stagePath)),DIRECTORY);}
  catch(error){if(missing(error))return undefined;throw error;}
  try{
   await checkPrivateStage(stage,path.join(base,path.posix.basename(stagePath)));
   const entries=await fs.readdir(fdPath(stage));
   if(entries.some(name=>name!=='file'&&name!=='new'))throw new Error('Unexpected restore backup entry');
   const original=await inspect(path.join(fdPath(stage),'file')),next=await inspect(path.join(fdPath(stage),'new'));
   await check();return {original:original?.content,newContent:next?.content};
  }finally{await stage.close();}
 });
}

/** Remove a reviewed backup only when every entry is a supported endpoint. */
export async function removeLinuxRestoreBackup(rootPath:string,relativePath:string,transactionId:string,
 allowedHashes:readonly (string|undefined)[]):Promise<void>{
 const stagePath=linuxRestoreStagePath(relativePath,transactionId);
 await withParent(rootPath,stagePath,false,async(base,check)=>{
  const located=path.join(base,path.posix.basename(stagePath));
  let stage:Handle;
  try{stage=await fs.open(located,DIRECTORY);}catch(error){if(missing(error))return;throw error;}
  try{
   const identity=await stage.stat({bigint:true}),stageBase=fdPath(stage);
   await checkPrivateStage(stage,located);
   const entries=await fs.readdir(stageBase);
   if(entries.some(name=>name!=='file'&&name!=='new'))throw new Error('Unexpected restore backup entry');
   const states:Array<{name:string;state:FileState}>=[];
   for(const name of entries){
    const state=await inspect(path.join(stageBase,name));
    if(!state||!allowedHashes.includes(state.hash))throw new Error('Restore backup changed after recovery preview');
    states.push({name,state});
   }
   await check();
   for(const {name,state} of states){
    const file=path.join(stageBase,name),current=await inspect(file);
    if(!current||!same(current.identity,state.identity)||current.hash!==state.hash)
     throw new Error('Restore backup changed after recovery preview');
    await checkPrivateStage(stage,located);await fs.unlink(file);await syncDirectory(stageBase);
   }
   const current=await fs.lstat(located,{bigint:true});
   if(!current.isDirectory()||!same(current,identity))throw new Error('Restore backup directory changed');
   // A same-user process can replace an empty directory after the check.
   await fs.rmdir(located);await syncDirectory(base);
  }finally{await stage.close();}
 });
}

/**
 * Remove a reviewed legacy temporary without unlinking a possibly replaced
 * workspace entry. A crash can leave the deterministic cleanup directory.
 */
export async function removeLinuxRestoreArtifact(rootPath:string,relativePath:string,
 allowedHashes:readonly (string|undefined)[]):Promise<void>{
 assertSafeRestorePath(relativePath);
 const cleanupPath=relativePath+'.cleanup';
 await withParent(rootPath,relativePath,false,async(base,check)=>{
  const target=path.join(base,path.posix.basename(relativePath)),stage=path.join(base,path.posix.basename(cleanupPath));
  const initial=await inspect(target);
  let existing:Handle|undefined;
  try{existing=await fs.open(stage,DIRECTORY);}catch(error){if(!missing(error))throw error;}
  if(!initial&&!existing)return;
  if(initial&&!allowedHashes.includes(initial.hash))throw new Error('Restore temporary file changed after recovery preview');
  if(!existing){await check();await fs.mkdir(stage,{mode:0o700});await syncDirectory(base);
   existing=await fs.open(stage,DIRECTORY);}
  const stageHandle=existing,stageBase=fdPath(stageHandle),file=path.join(stageBase,'file');
  let retain=false;
  const finishCleanup=async()=>{
   const identity=await stageHandle.stat({bigint:true});await stageHandle.close();
   if(!retain){
    const located=await fs.lstat(stage,{bigint:true}).catch(()=>undefined);
    if(!located||!same(located,identity))throw new LinuxRestoreRecoveryError(relativePath,cleanupPath,'Restore cleanup directory changed');
    await fs.rmdir(stage);await syncDirectory(base);
   }
  };
  try{
   await checkPrivateStage(stageHandle,stage);
   const entries=await fs.readdir(stageBase);
   if(entries.some(name=>name!=='file'))throw new Error('Unexpected restore cleanup entry');
   let staged=await inspect(file);
   if(staged&&!allowedHashes.includes(staged.hash))throw new Error('Restore cleanup changed after recovery preview');
   if(initial){
    if(staged)throw new Error('Restore cleanup requires manual recovery');
    await check();await checkPrivateStage(stageHandle,stage);
    await fs.rename(target,file);await syncDirectory(stageBase);await syncDirectory(base);
    staged=await inspect(file);
    if(!staged||!same(staged.identity,initial.identity)||staged.hash!==initial.hash){
     try{await fs.link(file,target);await fs.unlink(file);await syncDirectory(stageBase);await syncDirectory(base);}
     catch{retain=true;}
     throw new Error('Restore temporary file changed during cleanup');
    }
   }
   if(staged){
    const latest=await inspect(file);
    if(!latest||!same(latest.identity,staged.identity)||latest.hash!==staged.hash)
     throw new Error('Restore cleanup changed after recovery preview');
    await checkPrivateStage(stageHandle,stage);await fs.unlink(file);await syncDirectory(stageBase);
   }
  }catch(error){
   retain=true;
   throw new LinuxRestoreRecoveryError(relativePath,cleanupPath,'Restore temporary cleanup requires recovery: '+String(error));
  }finally{await finishCleanup();}
 });
}

/** Inspect a cleanup interrupted after the temporary was moved into staging. */
export async function inspectLinuxRestoreArtifactCleanup(rootPath:string,relativePath:string):
 Promise<{content?:string}|undefined>{
 assertSafeRestorePath(relativePath);
 const cleanupPath=relativePath+'.cleanup';
 return withParent(rootPath,cleanupPath,false,async(base,check)=>{
  const located=path.join(base,path.posix.basename(cleanupPath));
  let stage:Handle;
  try{stage=await fs.open(located,DIRECTORY);}catch(error){if(missing(error))return undefined;throw error;}
  try{
   await checkPrivateStage(stage,located);
   const entries=await fs.readdir(fdPath(stage));
   if(entries.some(name=>name!=='file'))throw new Error('Unexpected restore cleanup entry');
   const state=await inspect(path.join(fdPath(stage),'file'));await check();
   return {content:state?.content};
  }finally{await stage.close();}
 });
}
