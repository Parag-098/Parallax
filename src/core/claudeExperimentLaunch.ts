import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { containsLikelySecret } from './secretDetection';

/** Prepare the documented interactive Claude Code CLI invocation without executing it. */
export async function prepareClaudeExperimentLaunch(executable:string,workspace:string,prompt:string,
 platform:NodeJS.Platform=process.platform):Promise<{executable:string;args:string[];identity:string}>{
 if(!path.isAbsolute(executable)||!path.isAbsolute(workspace)||
  !/^(?:claude|claude\.exe)$/i.test(path.basename(executable))||
  typeof prompt!=='string'||!prompt.trim()||prompt.length>2000||/[\0\r\n]/.test(prompt)||containsLikelySecret(prompt))
  throw new Error('Select an absolute Claude Code executable and a single-line prompt of at most 2,000 characters');
 const binary=await fs.realpath(executable),root=await fs.realpath(workspace);
 // The native installer may link `claude` to a version-named executable.
 const nativeName=platform==='win32'?/^claude\.exe$/i.test(path.basename(binary)):
  /^(?:claude|\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/i.test(path.basename(binary));
 const same=(a:string,b:string)=>platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 if(!nativeName||!same(root,path.resolve(workspace)))throw new Error('Select the native Claude Code executable and an unaliased experiment directory');
 const [binInfo,rootInfo]=await Promise.all([fs.lstat(binary,{bigint:true}),fs.lstat(root,{bigint:true})]);
 if(!binInfo.isFile()||binInfo.isSymbolicLink()||!rootInfo.isDirectory()||rootInfo.isSymbolicLink())
  throw new Error('Invalid Claude Code executable or experiment directory');
 await fs.access(binary,constants.X_OK);
 const identity=[binInfo.dev,binInfo.ino,binInfo.size,binInfo.mtimeNs,binInfo.ctimeNs,
  rootInfo.dev,rootInfo.ino].map(String).join(':');
 return {executable:binary,identity,args:['--permission-mode','default','--no-chrome','--',prompt.trim()]};
}
