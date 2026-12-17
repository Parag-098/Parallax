import * as fs from 'fs/promises';
import * as path from 'path';
import { WindowsWorkspaceRestore } from './windowsWorkspaceRestore';

type Entry={controller?:WindowsWorkspaceRestore;tail:Promise<void>;pending:number;closed?:boolean;timer?:NodeJS.Timeout};
const controllers=new Map<string,Entry>();
const MAX_CONTROLLERS=8,IDLE_MS=5000;

/** Reuse the local controller for sequential file reads and writes in a workspace. */
export async function withWindowsWorkspaceRestore<T>(root:string,action:(controller:WindowsWorkspaceRestore)=>Promise<T>):Promise<T>{
 const canonical=path.win32.resolve(root),real=await fs.realpath(root);
 if(canonical.toLowerCase()!==real.toLowerCase())throw new Error('Canonical workspace directory required');
 const key=canonical.toLowerCase();let entry=controllers.get(key);
 if(!entry){
  if(controllers.size>=MAX_CONTROLLERS){
   for(const [oldKey,old] of controllers)if(!old.pending){if(old.timer)clearTimeout(old.timer);old.controller?.dispose();controllers.delete(oldKey);break;}
  }
  // A transient controller keeps the cache bounded when all entries are busy.
  if(controllers.size>=MAX_CONTROLLERS){const controller=await WindowsWorkspaceRestore.open(canonical);
   try{return await action(controller);}finally{controller.dispose();}}
  entry={tail:Promise.resolve(),pending:0};controllers.set(key,entry);
 }
 const current=entry;if(current.timer)clearTimeout(current.timer);current.pending++;
 const result=current.tail.then(async()=>{
  if(current.closed)throw new Error('Workspace restore controller is closed');
  try{current.controller??=await WindowsWorkspaceRestore.open(canonical);return await action(current.controller);}
  catch(error){current.controller?.dispose();current.controller=undefined;throw error;}
 });
 current.tail=result.then(()=>undefined,()=>undefined);
 try{return await result;}finally{
  current.pending--;
  if(!current.pending&&!current.closed){current.timer=setTimeout(()=>{
   if(current.pending||controllers.get(key)!==current)return;
   current.controller?.dispose();controllers.delete(key);
  },IDLE_MS);current.timer.unref();}
 }
}

/** Release idle and active controllers during extension shutdown. */
export function disposeWindowsWorkspaceRestores():void{
 for(const entry of controllers.values()){entry.closed=true;if(entry.timer)clearTimeout(entry.timer);entry.controller?.dispose();}
 controllers.clear();
}
