import * as path from 'path';
import { hookRootMatches, readBoundedJson, readBoundedStdin, readEnabledControl } from './agentHook';
import { MAX_AGENT_HOOK_INPUT_BYTES } from './core/agentActivity';
import { ClaudeSessionBoundaryStore, parseClaudeSessionBoundary } from './core/claudeSessionBoundaries';

interface Config {schemaVersion:1;adapter:'claude-code';workspaceId:string;rootPathHash:string}
async function readConfig(file:string):Promise<Config|undefined>{
 if(path.basename(file)!=='claude-hook-config-v1.json')return undefined;
 const value=await readBoundedJson(file,4096);
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
 const r=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','rootPathHash'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||
  r.schemaVersion!==1||r.adapter!=='claude-code'||typeof r.workspaceId!=='string'||!/^[a-f0-9]{64}$/.test(r.workspaceId)||
  typeof r.rootPathHash!=='string'||!/^[a-f0-9]{64}$/.test(r.rootPathHash))return undefined;
 return r as unknown as Config;
}
/** Neutral on every failure and never persist the raw hook payload. */
export async function runClaudeHook(argv:readonly string[],stdin:NodeJS.ReadableStream,stdout:NodeJS.WritableStream):Promise<void>{
 try{
  const file=argv.length===2&&argv[0]==='--config'&&argv[1]&&argv[1].length<=4096?path.resolve(argv[1]):undefined;
  const config=file?await readConfig(file):undefined;
  const bytes=await readBoundedStdin(stdin,MAX_AGENT_HOOK_INPUT_BYTES);
  if(file&&config&&bytes){
   const input:unknown=JSON.parse(bytes.toString('utf8'));
   const authorized=async()=>{
    const current=await readConfig(file);
    return !!current&&current.workspaceId===config.workspaceId&&current.rootPathHash===config.rootPathHash&&
     !!await readEnabledControl(path.dirname(file),config.workspaceId);
   };
   if(await hookRootMatches(config.rootPathHash,input)&&await authorized())
    await new ClaudeSessionBoundaryStore(path.dirname(file),config.workspaceId).append(parseClaudeSessionBoundary(input,config.workspaceId),authorized);
  }
 }catch{/* Hook failure must remain neutral to Claude Code. */}
 stdout.write('{}\n');
}
if(require.main===module)void runClaudeHook(process.argv.slice(2),process.stdin,process.stdout);
