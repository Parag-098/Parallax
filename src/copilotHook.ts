import * as path from 'path';
import { hookRootMatches, readBoundedJson, readBoundedStdin, readEnabledControl } from './agentHook';
import { MAX_AGENT_HOOK_INPUT_BYTES } from './core/agentActivity';
import { CopilotSessionBoundaryStore, parseCopilotSessionBoundary } from './core/copilotSessionBoundaries';

interface Config {schemaVersion:1;adapter:'copilot-cli';workspaceId:string;rootPathHash:string}
async function readConfig(file:string):Promise<Config|undefined> {
 if(path.basename(file)!=='copilot-hook-config-v1.json'||path.basename(path.dirname(file))!=='black-box')return undefined;
 const value=await readBoundedJson(file,4096);
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
 const row=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','rootPathHash'];
 if(Object.keys(row).length!==keys.length||Object.keys(row).some(k=>!keys.includes(k))||
  row.schemaVersion!==1||row.adapter!=='copilot-cli'||typeof row.workspaceId!=='string'||!/^[a-f0-9]{64}$/.test(row.workspaceId)||
  typeof row.rootPathHash!=='string'||!/^[a-f0-9]{64}$/.test(row.rootPathHash))return undefined;
 return row as unknown as Config;
}
/** Always return a neutral response, with no prompt or context retained. */
export async function runCopilotHook(argv:readonly string[],stdin:NodeJS.ReadableStream,stdout:NodeJS.WritableStream):Promise<void> {
 try{
  const file=argv.length===4&&argv[0]==='--config'&&!!argv[1]&&argv[1].length<=4096&&argv[2]==='--kind'&&
   (argv[3]==='started'||argv[3]==='ended')?path.resolve(argv[1]):undefined;
  const kind=argv[3]==='started'?'started':'ended',config=file?await readConfig(file):undefined;
  const bytes=await readBoundedStdin(stdin,MAX_AGENT_HOOK_INPUT_BYTES);
  if(file&&config&&bytes){
   const input:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   const authorized=async()=>{
    const current=await readConfig(file);
    return !!current&&current.workspaceId===config.workspaceId&&current.rootPathHash===config.rootPathHash&&
     !!await readEnabledControl(path.dirname(file),config.workspaceId);
   };
   if(await hookRootMatches(config.rootPathHash,input)&&await authorized())
    await new CopilotSessionBoundaryStore(path.dirname(path.dirname(file)),config.workspaceId).append(
     parseCopilotSessionBoundary(input,config.workspaceId,kind),authorized);
  }
 }catch{/* Hook failures leave Copilot behavior unchanged. */}
 stdout.write('{}\n');
}
if(require.main===module)void runCopilotHook(process.argv.slice(2),process.stdin,process.stdout);
