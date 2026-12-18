import * as path from 'path';
import { assertSafeRestorePath } from './pathSafety';

interface WatchUri {scheme:string;authority:string;path:string;fsPath:string;}

/** Directory notifications for the workspace root do not identify a file. */
export function isVerificationRootNotification(root:WatchUri,file:WatchUri,platform:NodeJS.Platform=process.platform):boolean{
 if(root.scheme!==file.scheme||root.authority!==file.authority)return false;
 return platform==='win32'&&root.scheme==='file'
  ?path.win32.relative(root.fsPath,file.fsPath)==='':path.posix.relative(root.path,file.path)==='';
}

/** Return a validated workspace-relative path for a delivered VS Code URI. */
export function verificationWatchRelativePath(root:WatchUri,file:WatchUri,platform:NodeJS.Platform=process.platform):string{
 if(root.scheme!==file.scheme||root.authority!==file.authority)throw new Error('Unrelated verification URI');
 // Windows filesystem paths are case-insensitive, including the drive letter.
 // URI paths may use different casing for the same workspace.
 const relative=platform==='win32'&&root.scheme==='file'
  ?path.win32.relative(root.fsPath,file.fsPath).replace(/\\/g,'/')
  :path.posix.relative(root.path,file.path);
 assertSafeRestorePath(relative,platform==='win32'?'win32':platform==='darwin'?'darwin':'posix');
 return relative;
}
