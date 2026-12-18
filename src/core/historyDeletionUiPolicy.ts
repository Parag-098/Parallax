import * as path from 'path';
import * as fs from 'fs/promises';

/** Backup directories must be local, canonical, and outside every workspace and store. */
export function isHistoryDeletionBackupLocation(candidate:string,protectedRoots:readonly string[],
 platform:NodeJS.Platform=process.platform):boolean{
 const api=platform==='win32'?path.win32:path.posix;
 if(!candidate||!api.isAbsolute(candidate)||api.resolve(candidate)!==candidate||
  platform==='win32'&&!/^[a-z]:\\/i.test(candidate))return false;
 const outside=(relative:string)=>relative==='..'||relative.startsWith('..'+api.sep)||api.isAbsolute(relative);
 return protectedRoots.every(root=>outside(api.relative(root,candidate))&&outside(api.relative(candidate,root)));
}
export function validHistoryDeletionBackupName(name:string):boolean{
 return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)&&!name.endsWith('.')&&
  !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name);
}

/** Recheck canonical locations before each maintenance phase. */
export async function verifyHistoryDeletionLocations(rootPaths:readonly string[],expectedRoots:readonly string[],
 backup?:string,existingBackup=false,realpath:(location:string)=>Promise<string>=fs.realpath):Promise<void>{
 const current=await Promise.all(rootPaths.map(root=>realpath(root)));
 if(current.length!==expectedRoots.length||current.some((root,index)=>path.relative(root,expectedRoots[index]!)!=='')||
  backup&&(!isHistoryDeletionBackupLocation(backup,current)||
   path.relative(await realpath(path.dirname(backup)),path.dirname(backup))!==''||
   existingBackup&&path.relative(await realpath(backup),backup)!=='')){
  throw new Error('Workspace, history storage, or backup location changed; operation stopped');
 }
}
