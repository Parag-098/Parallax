import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { decodeUtf8Text, hashContent, isSupportedText } from './content';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';

const MAX_RESTORE_BYTES=10*1024*1024;
/** Read a regular file without allocating beyond the supported text limit. */
async function readBoundedRestoreBytes(target:string):Promise<Buffer>{
 const prior=await fs.lstat(target);
 if(!prior.isFile()||prior.isSymbolicLink()||prior.size>MAX_RESTORE_BYTES)throw new Error('Restore file is unsupported or exceeds its size limit');
 const handle=await fs.open(target,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.dev!==prior.dev||stat.ino!==prior.ino||stat.size>MAX_RESTORE_BYTES)throw new Error('Restore file changed');
  const bytes=Buffer.alloc(stat.size);let offset=0;
  while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Restore file changed');offset+=read.bytesRead;}
  const after=await handle.stat();
  if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead||after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs)
   throw new Error('Restore file changed');
  return bytes;
 }finally{await handle.close();}
}

async function readRestoreTargetHash(target:string):Promise<string|undefined>{
 let stat;
 try{stat=await fs.lstat(target);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
 if(stat.isSymbolicLink()||!stat.isFile())throw new Error('Refusing to replace a symlink or non-file');
 const bytes=await readBoundedRestoreBytes(target);
 if(!isSupportedText(bytes))throw new Error('Refusing to replace an unsupported or binary file');
 return hashContent(decodeUtf8Text(bytes));
}

function inside(root:string,target:string):boolean{const relative=path.relative(root,target);return relative===''||(!relative.startsWith(`..${path.sep}`)&&relative!=='..'&&!path.isAbsolute(relative));}
async function assertSafeExistingAncestor(root:string,parent:string):Promise<void>{let cursor=parent;while(true){try{const real=await fs.realpath(cursor);if(!inside(root,real))throw new Error('Restore path resolves outside the workspace');const stat=await fs.stat(real);if(!stat.isDirectory())throw new Error('Restore parent is not a directory');return;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;const next=path.dirname(cursor);if(next===cursor)throw new Error('Could not find a safe restore parent');cursor=next;}}}
export function restoreTemporaryPath(relativePath:string,transactionId:string):string{assertSafeRestorePath(relativePath);if(!/^[0-9a-f-]{36}$/.test(transactionId))throw new Error('Invalid restore transaction ID');const parent=path.posix.dirname(relativePath),name=`.${hashContent(relativePath).slice(0,20)}.${transactionId}.parallax-tmp`;return parent==='.'?name:`${parent}/${name}`;}
export async function restoreFile(rootPath:string,relativePath:string,expectedCurrentHash:string|undefined,historicalContent:string|undefined,transactionId?:string):Promise<void>{
 assertSafeRestorePath(relativePath);
 const root=await fs.realpath(rootPath);const target=path.resolve(root,...relativePath.split('/'));if(!inside(root,target))throw new Error('Restore path escapes the workspace');
 const currentHash=await readRestoreTargetHash(target);
 if(currentHash!==expectedCurrentHash)throw new Error('Workspace file changed after the restore preview; refresh and try again');
 await assertSafeExistingAncestor(root,path.dirname(target));await fs.mkdir(path.dirname(target),{recursive:true});const parent=await fs.realpath(path.dirname(target));if(!inside(root,parent))throw new Error('Restore parent resolves outside the workspace');
 try{const stat=await fs.lstat(target);if(stat.isSymbolicLink()||!stat.isFile())throw new Error('Refusing to replace a symlink or non-file');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 if(historicalContent===undefined){if(currentHash===undefined)return;if(await readRestoreTargetHash(target)!==expectedCurrentHash)throw new Error('Workspace file changed during restore');const parentNow=await fs.realpath(path.dirname(target));if(parentNow!==parent||!inside(root,parentNow))throw new Error('Restore directory changed during operation');if(transactionId){await fs.unlink(target);return;}const backup=`${target}.${randomUUID()}.parallax-backup`;await fs.rename(target,backup);try{await fs.unlink(backup);}catch(error){try{await fs.rename(backup,target);}catch(rollbackError){throw new RestoreRollbackIncompleteError([relativePath],`Restore deletion failed; the original file remains at recovery path ${backup}: ${String(rollbackError)}; original error: ${String(error)}`);}throw error;}return;}
 const temporary=transactionId?path.resolve(root,...restoreTemporaryPath(relativePath,transactionId).split('/')):path.join(parent,`.${path.basename(target)}.${randomUUID()}.parallax-tmp`);if(path.dirname(temporary)!==parent)throw new Error('Restore temporary path is outside its target directory');const temporaryHandle=await fs.open(temporary,'wx',0o600);try{await temporaryHandle.writeFile(historicalContent,'utf8');await temporaryHandle.sync();await temporaryHandle.close();}catch(error){await temporaryHandle.close().catch(()=>undefined);await fs.unlink(temporary).catch(()=>undefined);throw error;}try{const parentNow=await fs.realpath(path.dirname(target));if(parentNow!==parent||!inside(root,parentNow))throw new Error('Restore directory changed during operation');const latest=await readRestoreTargetHash(target);if(latest!==expectedCurrentHash)throw new Error('Workspace file changed during restore');const parentAtCommit=await fs.realpath(path.dirname(target));if(parentAtCommit!==parent||!inside(root,parentAtCommit))throw new Error('Restore directory changed during operation');if(expectedCurrentHash===undefined){await fs.link(temporary,target);try{await fs.unlink(temporary);}catch(error){throw new RestoreRollbackIncompleteError([relativePath],`Restore published the file but staging cleanup failed: ${String(error)}`);}}else await fs.rename(temporary,target);}catch(error){await fs.unlink(temporary).catch(()=>undefined);throw error;}
}

export async function readRestoreCurrentFile(rootPath:string,relativePath:string):Promise<string|undefined>{
 assertSafeRestorePath(relativePath);const root=await fs.realpath(rootPath),target=path.resolve(root,...relativePath.split('/'));if(!inside(root,target))throw new Error('Restore path escapes the workspace');await assertSafeExistingAncestor(root,path.dirname(target));
 try{const stat=await fs.lstat(target);if(stat.isSymbolicLink()||!stat.isFile())throw new Error('Refusing to inspect a restore symlink or non-file');const bytes=await readBoundedRestoreBytes(target);if(!isSupportedText(bytes))throw new Error('Refusing to inspect an unsupported or binary restore file');return decodeUtf8Text(bytes);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
}

/** Remove a deterministic transaction staging file only when it still contains an endpoint value. */
export async function removeRestoreTemporaryFile(rootPath:string,relativePath:string,transactionId:string,allowedHashes:readonly (string|undefined)[]):Promise<void>{
 const temporaryPath=restoreTemporaryPath(relativePath,transactionId),root=await fs.realpath(rootPath),target=path.resolve(root,...temporaryPath.split('/'));if(!inside(root,target))throw new Error('Restore temporary path escapes the workspace');await assertSafeExistingAncestor(root,path.dirname(target));
 let bytes:Buffer;try{const stat=await fs.lstat(target);if(stat.isSymbolicLink()||!stat.isFile())throw new Error('Refusing to remove a restore temporary symlink or non-file');bytes=await readBoundedRestoreBytes(target);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
 if(!isSupportedText(bytes))throw new Error('Refusing to remove an unsupported restore temporary file');const content=decodeUtf8Text(bytes),actualHash=hashContent(content);if(!allowedHashes.includes(actualHash))throw new Error('Restore temporary file changed after recovery preview');
 const parent=await fs.realpath(path.dirname(target));if(!inside(root,parent)||parent!==path.dirname(target))throw new Error('Restore temporary directory changed during recovery');
 const current=await fs.lstat(target);if(current.isSymbolicLink()||!current.isFile())throw new Error('Restore temporary file changed after recovery preview');const latest=await readBoundedRestoreBytes(target);if(!isSupportedText(latest)||hashContent(decodeUtf8Text(latest))!==actualHash)throw new Error('Restore temporary file changed after recovery preview');await fs.unlink(target);
}

export interface WorkspaceRestoreEntry { path: string; expectedCurrentHash?: string; historicalContent?: string; }
export interface WorkspaceRestoreResult { applied: string[]; }
export interface WorkspaceRestoreOptions { isCancelled?: () => boolean; transactionId?:string; onProgress?:(completed:number,total:number)=>void; }
export interface RestoreExecutionContext { historyStore:object|undefined; session:object|undefined; journalStore:object|undefined; generation:number; rootSignature:string; }
export function restoreExecutionContextMatches(expected:RestoreExecutionContext,current:RestoreExecutionContext):boolean{return expected.historyStore===current.historyStore&&expected.session===current.session&&expected.journalStore===current.journalStore&&expected.generation===current.generation&&expected.rootSignature===current.rootSignature;}
export interface WorkspaceRestoreGroup { rootPath:string; entries:WorkspaceRestoreEntry[]; beforeContents:(string|undefined)[]; }
export interface InterruptedRestoreFile { rootPath:string; path:string; beforeHash:string|undefined; targetHash:string|undefined; currentContent:string|undefined; beforeContent:string|undefined; targetContent:string|undefined; temporaryContent?:string; }
export interface InterruptedRestorePlan { groups:WorkspaceRestoreGroup[]; conflicts:{rootPath:string;path:string}[]; }
export type InterruptedRestoreDirection='complete'|'rollback';

export class RestoreRollbackIncompleteError extends Error {
 constructor(readonly affectedPaths:string[],message:string){super(message);this.name='RestoreRollbackIncompleteError';}
}

export class MultiRootRestoreRollbackError extends Error {
 constructor(readonly failures:{rootPath:string;affectedPaths:string[]}[],originalError:unknown){super(`Restore failed and rollback was incomplete: ${failures.map(item=>`${item.rootPath} [${item.affectedPaths.join(', ')}]`).join('; ')}; original error: ${String(originalError)}`);this.name='MultiRootRestoreRollbackError';}
}

export class RestoreCancelledError extends Error {
 constructor(){super('Workspace restore cancelled');this.name='RestoreCancelledError';}
}

function throwIfCancelled(options:WorkspaceRestoreOptions):void{if(options.isCancelled?.())throw new RestoreCancelledError();}

/** Plan explicit restart recovery only when each file still matches its journaled endpoint. */
export function planInterruptedWorkspaceRestore(files:InterruptedRestoreFile[],direction:InterruptedRestoreDirection):InterruptedRestorePlan{
 const conflicts:{rootPath:string;path:string}[]=[],groups=new Map<string,WorkspaceRestoreGroup>();
 for(const file of files){assertSafeRestorePath(file.path);const currentHash=file.currentContent===undefined?undefined:hashContent(file.currentContent),temporaryHash=file.temporaryContent===undefined?undefined:hashContent(file.temporaryContent);if(currentHash!==file.beforeHash&&currentHash!==file.targetHash||temporaryHash!==undefined&&temporaryHash!==file.beforeHash&&temporaryHash!==file.targetHash){conflicts.push({rootPath:file.rootPath,path:file.path});continue;}const desiredHash=direction==='rollback'?file.beforeHash:file.targetHash,desiredContent=direction==='rollback'?file.beforeContent:file.targetContent;if(currentHash===desiredHash)continue;if(desiredHash===undefined?desiredContent!==undefined:desiredContent===undefined||hashContent(desiredContent)!==desiredHash)throw new Error(`Restore recovery content does not match the journal at ${file.path}`);const group=groups.get(file.rootPath)??{rootPath:file.rootPath,entries:[],beforeContents:[]};group.entries.push({path:file.path,expectedCurrentHash:currentHash,historicalContent:desiredContent});group.beforeContents.push(file.currentContent);groups.set(file.rootPath,group);}
 return conflicts.length?{groups:[],conflicts}:{groups:[...groups.values()],conflicts};
}

/** Apply a reviewed complete file plan. All conflicts are checked before the first write;
 * if a later filesystem operation fails, already-applied files are rolled back. */
export async function restoreWorkspace(rootPath:string,entries:WorkspaceRestoreEntry[],options:WorkspaceRestoreOptions={}):Promise<WorkspaceRestoreResult>{
 const root=await fs.realpath(rootPath),unique=new Set<string>();
 if(entries.length>10000)throw new Error('Workspace restore exceeds the 10,000-file safety limit');
 const before=new Map<string,string|undefined>();
 for(const entry of entries){
  throwIfCancelled(options);
  const key=restorePathKey(entry.path);if(unique.has(key))throw new Error(`Duplicate restore path: ${entry.path}`);unique.add(key);
  const current=await readRestoreCurrentFile(root,entry.path);
  const currentHash=current===undefined?undefined:hashContent(current);if(currentHash!==entry.expectedCurrentHash)throw new Error(`Restore conflict at ${entry.path}`);before.set(entry.path,current);
 }
 throwIfCancelled(options);
 const applied:string[]=[];
 try{for(const entry of entries){throwIfCancelled(options);await restoreFile(root,entry.path,entry.expectedCurrentHash,entry.historicalContent,options.transactionId);applied.push(entry.path);options.onProgress?.(applied.length,entries.length);}throwIfCancelled(options);return{applied};}
 catch(error){const rollbackErrors:{path:string;error:unknown}[]=[];for(const name of applied.reverse()){const entry=entries.find(e=>e.path===name)!;try{const resulting=entry.historicalContent===undefined?undefined:hashContent(entry.historicalContent);await restoreFile(root,name,resulting,before.get(name),options.transactionId);}catch(rollbackError){rollbackErrors.push({path:name,error:rollbackError});}}
  const incompletePaths=[...(error instanceof RestoreRollbackIncompleteError?error.affectedPaths:[]),...rollbackErrors.map(item=>item.path)];if(incompletePaths.length){const uniquePaths=[...new Set(incompletePaths)];throw new RestoreRollbackIncompleteError(uniquePaths,`Workspace restore failed and rollback was incomplete (${rollbackErrors.map(item=>`${item.path}: ${String(item.error)}`).join('; ')}${error instanceof RestoreRollbackIncompleteError?`; ${String(error)}`:''}); original error: ${String(error)}`);}throw error;
 }
}

/** Apply restore groups and attempt compensation for every completed root after any failure. */
export async function restoreWorkspaceGroups(groups:WorkspaceRestoreGroup[],options:WorkspaceRestoreOptions={}):Promise<void>{
 throwIfCancelled(options);
 for(const group of groups){if(group.entries.length!==group.beforeContents.length)throw new Error('Restore group does not have one pre-restore state per path');for(let index=0;index<group.entries.length;index++){const before=group.beforeContents[index],beforeHash=before===undefined?undefined:hashContent(before);if(beforeHash!==group.entries[index]!.expectedCurrentHash)throw new Error(`Restore group pre-state does not match the reviewed plan at ${group.entries[index]!.path}`);}}
 const applied:WorkspaceRestoreGroup[]=[];let current:WorkspaceRestoreGroup|undefined,completed=0;
 const total=groups.reduce((sum,group)=>sum+group.entries.length,0);
 try{for(const group of groups){current=group;const offset=completed;await restoreWorkspace(group.rootPath,group.entries,{...options,onProgress:count=>options.onProgress?.(offset+count,total)});completed+=group.entries.length;applied.push(group);}}
 catch(error){const failures:{rootPath:string;affectedPaths:string[]}[]=[];if(current&&error instanceof RestoreRollbackIncompleteError)failures.push({rootPath:current.rootPath,affectedPaths:error.affectedPaths});
  for(const group of applied.reverse()){const inverse=group.entries.map((entry,index)=>({path:entry.path,expectedCurrentHash:entry.historicalContent===undefined?undefined:hashContent(entry.historicalContent),historicalContent:group.beforeContents[index]}));try{await restoreWorkspace(group.rootPath,inverse,{transactionId:options.transactionId});}catch(rollback){failures.push({rootPath:group.rootPath,affectedPaths:rollback instanceof RestoreRollbackIncompleteError?rollback.affectedPaths:group.entries.map(entry=>entry.path)});}}
  if(failures.length)throw new MultiRootRestoreRollbackError(failures,error);throw error;
 }
}

/** Persist both recovery endpoints before the caller changes a workspace file. */
export async function prepareRecoveryContents(store:{storeContent:(text:string)=>Promise<string>},
 current:string|undefined,target:string|undefined):Promise<{backupHash?:string;targetHash?:string}>{
 const backupHash=current===undefined?undefined:await store.storeContent(current);
 const targetHash=target===undefined?undefined:await store.storeContent(target);
 return {backupHash,targetHash};
}
