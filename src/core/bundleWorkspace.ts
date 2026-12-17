import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { hashContent } from './content';
import { InspectionConfig } from './localInspection';
import { restorePathKey } from './pathSafety';
import { inspectBundle } from './reproductionBundle';

type Policy=Pick<InspectionConfig,'patterns'|'rootPrefixes'>;
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const inside=(root:string,target:string)=>{const relative=path.relative(root,target);return !relative||
 (!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`));};
const marker='.parallax-import-incomplete.json';

/** Preview materialization into a new directory. Existing workspaces are never overwritten. */
export async function previewBundleWorkspace(bytes:Buffer,policy:Policy,output:string,protectedStore:string){
 const summary=inspectBundle(bytes,policy);
 if(!path.isAbsolute(output)||!same(path.resolve(output),output)||!path.isAbsolute(protectedStore))throw new Error('Invalid import destination');
 const storeInfo=await fs.lstat(protectedStore);
 if(!storeInfo.isDirectory()||storeInfo.isSymbolicLink())throw new Error('Invalid protected history directory');
 const protectedRoot=await fs.realpath(protectedStore),parent=path.dirname(output),parentInfo=await fs.lstat(parent);
 const realParent=await fs.realpath(parent);
 if(!parentInfo.isDirectory()||parentInfo.isSymbolicLink()||!same(realParent,parent)||inside(protectedRoot,output))
  throw new Error('Unsafe import destination');
 try{await fs.lstat(output);throw new Error('Import destination already exists');}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 for(const platform of ['win32','darwin'] as const){
  const names=new Set<string>();
  for(const entry of summary.entries){
   const name=restorePathKey(entry.path,platform);
   if(name===marker||name.startsWith(marker+'/')||names.has(name)||[...names].some(n=>n.startsWith(name+'/')||name.startsWith(n+'/')))
    throw new Error('Import requires one non-conflicting version per path');
   names.add(name);
  }
 }
 const confirmation=hashContent(JSON.stringify(['bundle-workspace-v1',summary.digest,output,protectedRoot,parentInfo.dev,parentInfo.ino]));
 return {...summary,output,confirmation,limitations:['Use a private parent directory. Concurrent replacement of directories by another local process can race with pathname-based writes.']};
}

/** Create only new files under an exclusively created destination after matching the preview. */
export async function createBundleWorkspace(bytes:Buffer,policy:Policy,output:string,protectedStore:string,confirmation:string){
 const preview=await previewBundleWorkspace(bytes,policy,output,protectedStore);
 if(!/^[a-f0-9]{64}$/.test(confirmation)||confirmation!==preview.confirmation)throw new Error('Import confirmation does not match');
 const bundle=JSON.parse(bytes.toString('utf8')) as {entries:{path:string;base64:string}[]};
 await fs.mkdir(output,{mode:0o700});
 const rootIdentity=await fs.lstat(output);
 const checkDirectory=async(directory:string)=>{
  const root=await fs.lstat(output),stat=await fs.lstat(directory);
  if(!root.isDirectory()||root.isSymbolicLink()||root.dev!==rootIdentity.dev||root.ino!==rootIdentity.ino||
   !stat.isDirectory()||stat.isSymbolicLink()||!same(await fs.realpath(directory),directory))throw new Error('Import directory changed');
 };
 const createFile=async(directory:string,name:string,content:Buffer)=>{
  await checkDirectory(directory);
  const file=path.join(directory,name),handle=await fs.open(file,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW??0),0o600);
  try{
   const opened=await handle.stat(),located=await fs.lstat(file);
   await checkDirectory(directory);
   if(!opened.isFile()||!located.isFile()||located.isSymbolicLink()||opened.dev!==located.dev||opened.ino!==located.ino||
    opened.nlink!==1||!same(await fs.realpath(file),file))throw new Error('Import file changed');
   if(process.platform==='linux'&&!same(await fs.realpath(`/proc/self/fd/${handle.fd}`),file))throw new Error('Import file moved');
   await handle.writeFile(content);await handle.sync();
  }finally{await handle.close();}
 };
 await checkDirectory(output);
 const incomplete=path.join(output,marker);
 await createFile(output,marker,Buffer.from(JSON.stringify({schemaVersion:1,bundleDigest:preview.digest})));
 const markerIdentity=await fs.lstat(incomplete);
 // On failure the marker and partial directory remain for inspection. No existing files are removed.
 for(const entry of bundle.entries){
  const parts=entry.path.split('/');let directory=output;
  for(const part of parts.slice(0,-1)){
   await checkDirectory(directory);
   directory=path.join(directory,part);
   await fs.mkdir(directory,{mode:0o700}).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
   const stat=await fs.lstat(directory);
   if(!stat.isDirectory()||stat.isSymbolicLink()||!same(await fs.realpath(directory),directory))throw new Error('Import directory changed');
  }
  await checkDirectory(directory);
  await createFile(directory,parts.at(-1)!,Buffer.from(entry.base64,'base64'));
 }
 await checkDirectory(output);
 const currentMarker=await fs.lstat(incomplete);
 if(!currentMarker.isFile()||currentMarker.isSymbolicLink()||currentMarker.dev!==markerIdentity.dev||currentMarker.ino!==markerIdentity.ino)
  throw new Error('Import marker changed');
 await fs.unlink(incomplete);
 return preview;
}
