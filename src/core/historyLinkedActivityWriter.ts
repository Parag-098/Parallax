import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { sameStableStorageIdentity } from './storageIdentity';
import { assertHistoryImportComplete } from './store';

/** Called with the sidecar writer lock held, including immediately before publication. */
export async function assertHistoryActivityWritable(root:string|undefined,workspaceId:string,sessionId?:string):Promise<void>{
 if(!root)return;
 // Check every history-operation fence while holding the caller's writer lock.
 await assertHistoryImportComplete(root);
 if(!sessionId)return;
 if(!/^[\w-]{1,128}$/.test(sessionId))throw new Error('Activity session is unavailable');
 const file=path.join(root,'session-'+sessionId+'.json');
 let before;
 try{before=await fs.lstat(file,{bigint:true});}
 catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('Activity session was deleted; capture in the current session');throw error;}
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>4096n)throw new Error('Activity session is unavailable');
 const handle=await fs.open(file,constants.O_RDONLY|(process.platform==='win32'?0:(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0)));
 try{
  const opened=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
  const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  if(!opened.isFile()||opened.nlink!==1n||opened.size>4096n||!located.isFile()||located.isSymbolicLink()||
   !sameStableStorageIdentity(before,opened)||!sameStableStorageIdentity(opened,located)||!same(await fs.realpath(file),file))
   throw new Error('Activity session is unavailable');
  const bytes=Buffer.alloc(Number(opened.size));let offset=0;
  while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Activity session changed');offset+=read.bytesRead;}
  const after=await handle.stat({bigint:true}),value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(after.size!==opened.size||after.mtimeNs!==opened.mtimeNs||after.ctimeNs!==opened.ctimeNs||!value||typeof value!=='object'||
   (value as {id?:unknown}).id!==sessionId||(value as {workspaceId?:unknown}).workspaceId!==workspaceId)
   throw new Error('Activity session is unavailable');
 }finally{await handle.close();}
}
