import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from './content';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { inspectLinuxRestoreArtifactCleanup, LinuxRestoreRecoveryError, readLinuxRestoreBackup, readRestoreFileLinuxAnchored, removeLinuxRestoreArtifact, removeLinuxRestoreBackup, restoreFileLinuxAnchored } from './restoreLinuxAnchored';
import { withWindowsWorkspaceRestore } from './windowsWorkspaceRestorePool';

export function restoreTemporaryPath(relativePath:string,transactionId:string):string{
 assertSafeRestorePath(relativePath);if(!/^[0-9a-f-]{36}$/.test(transactionId))throw new Error('Invalid restore transaction ID');
 const parent=path.posix.dirname(relativePath),name=`.${hashContent(relativePath).slice(0,20)}.${transactionId}.parallax-tmp`;
 return parent==='.'?name:`${parent}/${name}`;
}
/** The backup directory is derived from the journaled staging path. */
export function restoreBackupDirectoryPath(relativePath:string,transactionId:string):string{
 return restoreTemporaryPath(relativePath,transactionId)+'.original';
}
export function restoreBackupPath(relativePath:string,transactionId:string):string{
 return restoreBackupDirectoryPath(relativePath,transactionId)+'/file';
}

/** Apply only through a pinned local directory and a no-clobber publication. */
export async function restoreFile(rootPath:string,relativePath:string,expectedCurrentHash:string|undefined,
 historicalContent:string|undefined,transactionId:string=randomUUID(),allowedBackupHashes?:readonly (string|undefined)[]):Promise<void>{
 assertSafeRestorePath(relativePath);
 try{
  if(process.platform==='linux')return await restoreFileLinuxAnchored(rootPath,relativePath,expectedCurrentHash,
   historicalContent,transactionId,allowedBackupHashes?{allowedBackupHashes}:undefined);
  if(process.platform==='win32')return await withWindowsWorkspaceRestore(rootPath,controller=>controller.apply(
   relativePath,restoreTemporaryPath(relativePath,transactionId),expectedCurrentHash,historicalContent,
   allowedBackupHashes?{allowedBackupHashes}:undefined));
  throw new Error('Safe workspace restore requires Linux or local Windows NTFS');
 }catch(error){
  if(error instanceof LinuxRestoreRecoveryError||error instanceof Error&&/recovery required|controller stopped/i.test(error.message))
   throw new RestoreRollbackIncompleteError([relativePath],String(error));
  throw error;
 }
}

/** Read a bounded text file through the same no-follow workspace traversal used for writes. */
export async function readRestoreCurrentFile(rootPath:string,relativePath:string):Promise<string|undefined>{
 assertSafeRestorePath(relativePath);
 if(process.platform==='linux')return readRestoreFileLinuxAnchored(rootPath,relativePath);
 if(process.platform==='win32')return withWindowsWorkspaceRestore(rootPath,controller=>controller.read(relativePath));
 throw new Error('Safe workspace restore requires Linux or local Windows NTFS');
}

export interface RestoreArtifacts {
 temporaryContent?:string;backupExists?:boolean;backupContent?:string;backupNewContent?:string;
 cleanupExists?:boolean;cleanupContent?:string;
}
/** Inspect all journal-derived artifacts before presenting a recovery preview. */
export async function inspectRestoreArtifacts(rootPath:string,relativePath:string,transactionId:string):Promise<RestoreArtifacts>{
 const temporary=restoreTemporaryPath(relativePath,transactionId),temporaryContent=await readRestoreCurrentFile(rootPath,temporary);
 let backup:{original?:string;newContent?:string}|undefined,cleanup:{content?:string}|undefined;
 if(process.platform==='linux'){
  backup=await readLinuxRestoreBackup(rootPath,relativePath,transactionId);
  cleanup=await inspectLinuxRestoreArtifactCleanup(rootPath,temporary);
 }else if(process.platform==='win32'){
  backup=await withWindowsWorkspaceRestore(rootPath,controller=>controller.inspectBackup(temporary));
 }
 return {temporaryContent,backupExists:!!backup,backupContent:backup?.original,backupNewContent:backup?.newContent,
  cleanupExists:!!cleanup,cleanupContent:cleanup?.content};
}

/** Remove only explicitly reviewed endpoint artifacts. */
export async function removeRestoreTemporaryFile(rootPath:string,relativePath:string,transactionId:string,
 allowedHashes:readonly (string|undefined)[]):Promise<void>{
 const temporary=restoreTemporaryPath(relativePath,transactionId);
 if(process.platform==='linux')return removeLinuxRestoreArtifact(rootPath,temporary,allowedHashes);
 if(process.platform==='win32'){
  const content=await readRestoreCurrentFile(rootPath,temporary);if(content===undefined)return;
  const hash=hashContent(content);if(!allowedHashes.includes(hash))throw new Error('Restore temporary file changed after recovery preview');
  return withWindowsWorkspaceRestore(rootPath,controller=>controller.removeArtifact(temporary,hash));
 }
 throw new Error('Safe workspace restore requires Linux or local Windows NTFS');
}
export async function removeRestoreBackupFile(rootPath:string,relativePath:string,transactionId:string,
 allowedHashes:readonly (string|undefined)[]):Promise<void>{
 if(process.platform==='linux')return removeLinuxRestoreBackup(rootPath,relativePath,transactionId,allowedHashes);
 if(process.platform==='win32')return withWindowsWorkspaceRestore(rootPath,controller=>controller.removeBackup(
  restoreTemporaryPath(relativePath,transactionId),allowedHashes.filter((hash):hash is string=>hash!==undefined)));
 throw new Error('Safe workspace restore requires Linux or local Windows NTFS');
}

export interface WorkspaceRestoreEntry { path: string; expectedCurrentHash?: string; historicalContent?: string; }
export interface WorkspaceRestoreResult { applied: string[]; }
export interface WorkspaceRestoreOptions { isCancelled?: () => boolean; canRollback?:()=>boolean; transactionId?:string; onProgress?:(completed:number,total:number)=>void; }
export interface RestoreExecutionContext { historyStore:object|undefined; session:object|undefined; journalStore:object|undefined; generation:number; rootSignature:string; }
export function restoreExecutionContextMatches(expected:RestoreExecutionContext,current:RestoreExecutionContext):boolean{return expected.historyStore===current.historyStore&&expected.session===current.session&&expected.journalStore===current.journalStore&&expected.generation===current.generation&&expected.rootSignature===current.rootSignature;}
export interface WorkspaceRestoreGroup { rootPath:string; entries:WorkspaceRestoreEntry[]; beforeContents:(string|undefined)[]; }
export interface InterruptedRestoreFile extends RestoreArtifacts { rootPath:string; path:string; beforeHash:string|undefined; targetHash:string|undefined; currentContent:string|undefined; beforeContent:string|undefined; targetContent:string|undefined; }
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
 for(const file of files){assertSafeRestorePath(file.path);const currentHash=file.currentContent===undefined?undefined:hashContent(file.currentContent),temporaryHash=file.temporaryContent===undefined?undefined:hashContent(file.temporaryContent),backupHash=file.backupContent===undefined?undefined:hashContent(file.backupContent);
  const endpoint=(hash:string|undefined)=>hash===file.beforeHash||hash===file.targetHash;
  // A staged original can leave the destination absent between the two renames.
  const stagedGap=currentHash===undefined&&backupHash!==undefined&&endpoint(backupHash);
  const otherArtifacts=[file.backupNewContent,file.cleanupContent].filter((value):value is string=>value!==undefined).map(hashContent);
  if(!endpoint(currentHash)&&!stagedGap||temporaryHash!==undefined&&!endpoint(temporaryHash)||backupHash!==undefined&&!endpoint(backupHash)||
   otherArtifacts.some(hash=>!endpoint(hash))||file.cleanupExists&&temporaryHash!==undefined&&file.cleanupContent!==undefined){
   conflicts.push({rootPath:file.rootPath,path:file.path});continue;}
  const desiredHash=direction==='rollback'?file.beforeHash:file.targetHash,desiredContent=direction==='rollback'?file.beforeContent:file.targetContent;
  if(currentHash===desiredHash)continue;if(desiredHash===undefined?desiredContent!==undefined:desiredContent===undefined||hashContent(desiredContent)!==desiredHash)throw new Error(`Restore recovery content does not match the journal at ${file.path}`);
  const group=groups.get(file.rootPath)??{rootPath:file.rootPath,entries:[],beforeContents:[]};group.entries.push({path:file.path,expectedCurrentHash:currentHash,historicalContent:desiredContent});group.beforeContents.push(file.currentContent);groups.set(file.rootPath,group);}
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
 catch(error){const rollbackErrors:{path:string;error:unknown}[]=[];for(const name of applied.reverse()){const entry=entries.find(e=>e.path===name)!;try{if(options.canRollback&&!options.canRollback())throw new Error('Workspace context changed; rollback was deferred');const resulting=entry.historicalContent===undefined?undefined:hashContent(entry.historicalContent);await restoreFile(root,name,resulting,before.get(name),options.transactionId);}catch(rollbackError){rollbackErrors.push({path:name,error:rollbackError});}}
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
  for(const group of applied.reverse()){const inverse=group.entries.map((entry,index)=>({path:entry.path,expectedCurrentHash:entry.historicalContent===undefined?undefined:hashContent(entry.historicalContent),historicalContent:group.beforeContents[index]}));try{if(options.canRollback&&!options.canRollback())throw new Error('Workspace context changed; rollback was deferred');await restoreWorkspace(group.rootPath,inverse,{transactionId:options.transactionId,canRollback:options.canRollback});}catch(rollback){failures.push({rootPath:group.rootPath,affectedPaths:rollback instanceof RestoreRollbackIncompleteError?rollback.affectedPaths:group.entries.map(entry=>entry.path)});}}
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
