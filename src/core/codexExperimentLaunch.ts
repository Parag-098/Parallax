import * as fs from 'fs/promises';
import * as path from 'path';
import { constants } from 'fs';
import { containsLikelySecret } from './secretDetection';

/** Build argv for the documented Codex CLI exec interface. Never use a shell. */
export async function prepareCodexExperimentLaunch(executable:string,workspace:string,prompt:string,
 platform:NodeJS.Platform=process.platform):Promise<{executable:string;args:string[];identity:string}>{
 if(!path.isAbsolute(executable)||!path.isAbsolute(workspace)||
  !/^(?:codex|codex\.exe)$/i.test(path.basename(executable))||
  typeof prompt!=='string'||!prompt.trim()||prompt.length>2000||/[\0\r\n]/.test(prompt)||containsLikelySecret(prompt))
  throw new Error('Select an absolute Codex executable and a single-line prompt of at most 2,000 characters');
 const binary=await fs.realpath(executable),root=await fs.realpath(workspace);
 if(!/^(?:codex|codex\.exe)$/i.test(path.basename(binary))||
  platform==='win32'&&!binary.toLowerCase().endsWith('.exe'))throw new Error('Select the native Codex executable');
 const [binInfo,rootInfo]=await Promise.all([fs.lstat(binary,{bigint:true}),fs.lstat(root,{bigint:true})]);
 const same=(a:string,b:string)=>platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 if(!same(root,path.resolve(workspace)))throw new Error('Experiment directory changed');
 if(!binInfo.isFile()||binInfo.isSymbolicLink()||!rootInfo.isDirectory()||rootInfo.isSymbolicLink())
  throw new Error('Invalid Codex executable or experiment directory');
 await fs.access(binary,constants.X_OK);
 const identity=[binInfo.dev,binInfo.ino,binInfo.size,binInfo.mtimeNs,binInfo.ctimeNs,
  rootInfo.dev,rootInfo.ino].map(String).join(':');
 return {executable:binary,identity,args:['exec','--sandbox','workspace-write','--ephemeral',
  '--skip-git-repo-check','--cd',root,'--',prompt.trim()]};
}
