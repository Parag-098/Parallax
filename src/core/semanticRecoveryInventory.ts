import * as fs from 'fs/promises';
import * as path from 'path';
import { hashContent } from './content';
import { isExcluded, isExcludedDirectory } from './excludes';
import { containsLikelySecret } from './secretDetection';
import { readWorkspaceSelectiveCurrent } from './workspaceSelectiveRecovery';
import { HISTORICAL_TS_CONFIG_FILE as CONFIG, HISTORICAL_PACKAGE_JSON as PACKAGE } from './historicalTsResolution';

const SOURCE=/\.(?:ts|tsx|js|jsx)$/i;

/** Verify the complete eligible source inventory before a semantic recovery.
 * Only selected files may differ from the recorded endpoint. */
export async function verifySemanticRecoveryInventory(root:string,recorded:Record<string,string>,
 patterns:string[],mutable:ReadonlySet<string>,cancelled:()=>boolean=()=>false):Promise<Record<string,string>>{
 const base=await fs.realpath(root),result:Record<string,string>=Object.create(null) as Record<string,string>;
 let entries=0,files=0,bytes=0;
 const fail=()=>new Error('Semantic recovery requires a complete, unchanged source inventory; refresh the preview.');
 if(Object.keys(recorded).some(name=>name.split('/').some(part=>/^(?:node_modules|bower_components|jspm_packages)$/i.test(part))))throw fail();
 const walk=async(directory:string,relative:string):Promise<void>=>{
  if(cancelled()||await fs.realpath(directory)!==directory)throw fail();
  const children=await fs.readdir(directory,{withFileTypes:true});
  for(const child of children){
   if(cancelled()||++entries>50000)throw fail();
   const name=relative?relative+'/'+child.name:child.name;
   if(/^(?:node_modules|bower_components|jspm_packages)$/i.test(child.name))continue;
   if(isExcluded(name,patterns)||child.isDirectory()&&isExcludedDirectory(name,patterns))continue;
   // Symlinks may hide source files or redirect traversal outside the root.
   if(child.isSymbolicLink())throw fail();
   if(child.isDirectory()){await walk(path.join(directory,child.name),name);continue;}
   if(/\.(?:mts|cts|mjs|cjs)$/i.test(name))throw fail();
   if(!SOURCE.test(name)&&!CONFIG.test(name)&&!PACKAGE.test(name))continue;
   if(!child.isFile()||++files>75||!Object.hasOwn(recorded,name))throw fail();
   const text=await readWorkspaceSelectiveCurrent(base,name);
   if(text===undefined||containsLikelySecret(text)||(bytes+=Buffer.byteLength(text))>1024*1024)throw fail();
   if(!mutable.has(name)&&hashContent(text)!==hashContent(recorded[name]!))throw fail();
   result[name]=text;
  }
  if(await fs.realpath(directory)!==directory)throw fail();
 };
 await walk(base,'');
 if(Object.keys(result).length!==Object.keys(recorded).length||[...mutable].some(name=>!Object.hasOwn(result,name)))throw fail();
 return result;
}
