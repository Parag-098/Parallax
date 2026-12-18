import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

export const LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER='.parallax-lkw-preview.json';
export const MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES=1024;

export interface LastKnownWorkingStatePreviewMarker {
 schemaVersion:1;
 kind:'last-known-working-state-preview';
 workspaceId:string;
 runId:string;
 fingerprint:string;
 token:string;
}

/** Accept only a direct child directory created by the bounded endpoint materializer. */
export function isManagedLastKnownWorkingStatePreviewRoot(root:string,temporaryDirectory=os.tmpdir()):boolean{
 if(typeof root!=='string'||root.length===0||root.includes('\0'))return false;
 const resolvedRoot=path.resolve(root),resolvedTemporaryDirectory=path.resolve(temporaryDirectory),name=path.basename(resolvedRoot),parent=path.dirname(resolvedRoot),sameParent=process.platform==='win32'?parent.toLowerCase()===resolvedTemporaryDirectory.toLowerCase():parent===resolvedTemporaryDirectory;
 return sameParent&&name.startsWith('parallax-causal-')&&name.length>'parallax-causal-'.length;
}

/** Parse only the exact marker written by Parallax; extra fields are rejected. */
export function parseLastKnownWorkingStatePreviewMarker(value:unknown):LastKnownWorkingStatePreviewMarker|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return;
 const marker=value as Record<string,unknown>;
 if(Object.keys(marker).sort().join(',')!=='fingerprint,kind,runId,schemaVersion,token,workspaceId')return;
 if(marker.schemaVersion!==1||marker.kind!=='last-known-working-state-preview')return;
 if(typeof marker.workspaceId!=='string'||!/^[a-f0-9]{64}$/.test(marker.workspaceId))return;
 if(typeof marker.runId!=='string'||!/^[0-9a-f-]{36}$/i.test(marker.runId))return;
 if(typeof marker.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(marker.fingerprint))return;
 if(typeof marker.token!=='string'||!/^[0-9a-f-]{36}$/i.test(marker.token))return;
 return marker as unknown as LastKnownWorkingStatePreviewMarker;
}

export function isLastKnownWorkingStatePreviewWorkspace(root:string,markerValue:unknown,temporaryDirectory=os.tmpdir()):boolean{
 return isManagedLastKnownWorkingStatePreviewRoot(root,temporaryDirectory)&&!!parseLastKnownWorkingStatePreviewMarker(markerValue);
}

/** Read a preview marker only from a managed direct temp child, with bounded non-symlink access. */
export async function readLastKnownWorkingStatePreviewMarker(root:string,temporaryDirectory=os.tmpdir()):Promise<LastKnownWorkingStatePreviewMarker|undefined>{
 if(!isManagedLastKnownWorkingStatePreviewRoot(root,temporaryDirectory))return;
 let rootStat:Awaited<ReturnType<typeof fs.lstat>>,realRoot:string,realTemporary:string;
 try{
  rootStat=await fs.lstat(root);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())return;
  [realRoot,realTemporary]=await Promise.all([fs.realpath(root),fs.realpath(temporaryDirectory)]);
 }catch{return;}
 const samePath=(left:string,right:string)=>process.platform==='win32'?left.toLowerCase()===right.toLowerCase():left===right;
 if(!samePath(path.dirname(realRoot),realTemporary))return;
 const markerPath=path.join(root,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER);
 let pathStat:Awaited<ReturnType<typeof fs.lstat>>;
 try{pathStat=await fs.lstat(markerPath);}catch{return;}
 if(!pathStat.isFile()||pathStat.isSymbolicLink()||pathStat.size>MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES)return;
 const noFollow=typeof fsConstants.O_NOFOLLOW==='number'?fsConstants.O_NOFOLLOW:0;
 let handle:Awaited<ReturnType<typeof fs.open>>|undefined;
 try{
  handle=await fs.open(markerPath,fsConstants.O_RDONLY|noFollow);
  const openedStat=await handle.stat();
  if(!openedStat.isFile()||openedStat.size>MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES||openedStat.dev!==pathStat.dev||openedStat.ino!==pathStat.ino)return;
  const buffer=Buffer.alloc(MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES+1),{bytesRead}=await handle.read(buffer,0,buffer.length,0);
  if(bytesRead>MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES)return;
  const [afterMarkerStat,afterRoot]=await Promise.all([fs.lstat(markerPath),fs.realpath(root)]);
  if(!afterMarkerStat.isFile()||afterMarkerStat.isSymbolicLink()||afterMarkerStat.dev!==openedStat.dev||afterMarkerStat.ino!==openedStat.ino||!samePath(path.dirname(afterRoot),realTemporary))return;
  return parseLastKnownWorkingStatePreviewMarker(JSON.parse(buffer.subarray(0,bytesRead).toString('utf8')) as unknown);
 }catch{return;}finally{await handle?.close().catch(()=>undefined);}
}

/**
 * Recognize a generated root inside a marked multi-root preview. Passing the
 * workspace file additionally requires the exact generated workspace path.
 * A child remains recognized if the workspace file was renamed or removed.
 */
export async function readLastKnownWorkingStatePreviewChildMarker(root:string,temporaryDirectory=os.tmpdir(),
 workspaceFile?:string):Promise<LastKnownWorkingStatePreviewMarker|undefined>{
 if(typeof root!=='string'||!path.isAbsolute(root)||root.includes('\0'))return;
 const child=path.resolve(root),parent=path.dirname(child),name=path.basename(child);
 if(!/^root-[a-f0-9]{12}$/.test(name)||!isManagedLastKnownWorkingStatePreviewRoot(parent,temporaryDirectory))return;
 const samePath=(left:string,right:string)=>process.platform==='win32'?left.toLowerCase()===right.toLowerCase():left===right;
 const expectedWorkspace=path.join(parent,'Parallax.code-workspace');
 if(workspaceFile!==undefined&&(typeof workspaceFile!=='string'||!path.isAbsolute(workspaceFile)||
  !samePath(path.resolve(workspaceFile),expectedWorkspace)))return;
 try{
  const [parentBefore,childBefore,workspaceBefore,realParent,realChild,realTemporary]=await Promise.all([
   fs.lstat(parent,{bigint:true}),fs.lstat(child,{bigint:true}),workspaceFile===undefined?undefined:fs.lstat(expectedWorkspace,{bigint:true}),
   fs.realpath(parent),fs.realpath(child),fs.realpath(temporaryDirectory)
  ]);
  if(!parentBefore.isDirectory()||parentBefore.isSymbolicLink()||!childBefore.isDirectory()||childBefore.isSymbolicLink()||
   workspaceBefore&&(!workspaceBefore.isFile()||workspaceBefore.isSymbolicLink())||!samePath(path.dirname(realParent),realTemporary)||
   !samePath(realChild,path.join(realParent,name)))return;
  assertStableStorageIdentity(parentBefore);assertStableStorageIdentity(childBefore);if(workspaceBefore)assertStableStorageIdentity(workspaceBefore);
  const marker=await readLastKnownWorkingStatePreviewMarker(parent,temporaryDirectory);
  if(!marker)return;
  const [parentAfter,childAfter,workspaceAfter]=await Promise.all([
   fs.lstat(parent,{bigint:true}),fs.lstat(child,{bigint:true}),workspaceFile===undefined?undefined:fs.lstat(expectedWorkspace,{bigint:true})
  ]);
  if(!parentAfter.isDirectory()||parentAfter.isSymbolicLink()||!childAfter.isDirectory()||childAfter.isSymbolicLink()||
   workspaceAfter&&(!workspaceAfter.isFile()||workspaceAfter.isSymbolicLink())||!sameStableStorageIdentity(parentBefore,parentAfter)||
   !sameStableStorageIdentity(childBefore,childAfter)||workspaceBefore&&(!workspaceAfter||!sameStableStorageIdentity(workspaceBefore,workspaceAfter)))return;
  return marker;
 }catch{return;}
}

export function workspaceRecordingEnabled(configuredEnabled:boolean,isHistoricalPreview:boolean):boolean{
 return configuredEnabled&&!isHistoricalPreview;
}
