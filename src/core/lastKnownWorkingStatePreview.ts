import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';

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

export function workspaceRecordingEnabled(configuredEnabled:boolean,isHistoricalPreview:boolean):boolean{
 return configuredEnabled&&!isHistoricalPreview;
}
