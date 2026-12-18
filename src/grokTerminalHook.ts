import * as path from 'path';
import { hookRootMatches, readBoundedJson, readBoundedStdin, readEnabledControl } from './agentHook';
import { MAX_AGENT_HOOK_INPUT_BYTES } from './core/agentActivity';
import { GrokTerminalBoundaryStore, parseGrokTerminalBoundary } from './core/cursorSessionBoundaries';

interface Config {schemaVersion:1;adapter:'grok-terminal';workspaceId:string;rootPathHash:string}
async function readConfig(file:string):Promise<Config|undefined>{
 if(path.basename(file)!=='grok-terminal-hook-config-v1.json'||path.basename(path.dirname(file))!=='black-box')return undefined;
 const value=await readBoundedJson(file,4096);
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
 const r=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','rootPathHash'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||r.schemaVersion!==1||
  r.adapter!=='grok-terminal'||typeof r.workspaceId!=='string'||!/^[a-f0-9]{64}$/.test(r.workspaceId)||
  typeof r.rootPathHash!=='string'||!/^[a-f0-9]{64}$/.test(r.rootPathHash))return undefined;
 return r as unknown as Config;
}
/** Never act on provider commands or persist raw payloads. */
export async function runGrokTerminalHook(argv:readonly string[],stdin:NodeJS.ReadableStream,stdout:NodeJS.WritableStream):Promise<void>{
 try{
  const file=argv.length===2&&argv[0]==='--config'&&argv[1]&&argv[1].length<=4096?path.resolve(argv[1]):undefined;
  const config=file?await readConfig(file):undefined;
  const bytes=await readBoundedStdin(stdin,MAX_AGENT_HOOK_INPUT_BYTES);
  if(file&&config&&bytes){
   const input:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   const root=input&&typeof input==='object'&&!Array.isArray(input)?(input as Record<string,unknown>).workspaceRoot:undefined;
   const authorized=async()=>{
    const current=await readConfig(file);
    return !!current&&current.workspaceId===config.workspaceId&&current.rootPathHash===config.rootPathHash&&
     !!await readEnabledControl(path.dirname(file),config.workspaceId);
   };
   if(typeof root==='string'&&await hookRootMatches(config.rootPathHash,{cwd:root})&&await authorized())
    await new GrokTerminalBoundaryStore(path.dirname(path.dirname(file)),config.workspaceId)
     .append(parseGrokTerminalBoundary(input,config.workspaceId),authorized);
  }
 }catch{/* Preserve the provider's behavior on malformed input or storage failure. */}
 stdout.write('{}\n');
}
if(require.main===module)void runGrokTerminalHook(process.argv.slice(2),process.stdin,process.stdout);
