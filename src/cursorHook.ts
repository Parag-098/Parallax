import * as path from 'path';
import { hookRootMatches, readBoundedJson, readBoundedStdin, readEnabledControl } from './agentHook';
import { MAX_AGENT_HOOK_INPUT_BYTES } from './core/agentActivity';
import { CursorSessionBoundaryStore, parseCursorSessionBoundary } from './core/cursorSessionBoundaries';

interface Config {schemaVersion:1;adapter:'cursor';workspaceId:string;rootPathHash:string}
async function readConfig(file:string):Promise<Config|undefined>{
 if(path.basename(file)!=='cursor-hook-config-v1.json')return undefined;
 const value=await readBoundedJson(file,4096);
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
 const r=value as Record<string,unknown>,keys=['schemaVersion','adapter','workspaceId','rootPathHash'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||
  r.schemaVersion!==1||r.adapter!=='cursor'||typeof r.workspaceId!=='string'||!/^[a-f0-9]{64}$/.test(r.workspaceId)||
  typeof r.rootPathHash!=='string'||!/^[a-f0-9]{64}$/.test(r.rootPathHash))return undefined;
 return r as unknown as Config;
}
/** Neutral on every failure and never persist the raw hook payload. */
export async function runCursorHook(argv:readonly string[],stdin:NodeJS.ReadableStream,stdout:NodeJS.WritableStream):Promise<void>{
 try{
  const file=argv.length===2&&argv[0]==='--config'&&argv[1]&&argv[1].length<=4096?path.resolve(argv[1]):undefined;
  const config=file?await readConfig(file):undefined;
  const bytes=await readBoundedStdin(stdin,MAX_AGENT_HOOK_INPUT_BYTES);
  if(file&&path.basename(path.dirname(file))==='black-box'&&config&&bytes){
   const input:unknown=JSON.parse(bytes.toString('utf8'));
   const authorized=async()=>{
    const current=await readConfig(file);
    return !!current&&current.workspaceId===config.workspaceId&&current.rootPathHash===config.rootPathHash&&
     !!await readEnabledControl(path.dirname(file),config.workspaceId);
   };
   const roots=input&&typeof input==='object'&&!Array.isArray(input)?(input as Record<string,unknown>).workspace_roots:undefined;
   if(Array.isArray(roots)&&roots.length===1&&await hookRootMatches(config.rootPathHash,{cwd:roots[0]})&&await authorized())
    await new CursorSessionBoundaryStore(path.dirname(path.dirname(file)),config.workspaceId).append(parseCursorSessionBoundary(input,config.workspaceId),authorized);
  }
 }catch{/* Hook failure must remain neutral to Cursor. */}
 stdout.write('{}\n');
}
if(require.main===module)void runCursorHook(process.argv.slice(2),process.stdin,process.stdout);
