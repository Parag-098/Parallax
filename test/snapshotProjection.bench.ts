import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { performance } from 'perf_hooks';
import { HistoryStore } from '../src/core/store';
import { contentHash, entryCount, manifestKey, sessionId, snapshotBytes, workspaceId, writePaddedManifestSnapshot } from './snapshotManifestBound.bench';

const execute=promisify(execFile);
async function measure(root:string,mode:string):Promise<void>{
 const store=new HistoryStore(root,workspaceId),start=performance.now(),wanted=manifestKey(entryCount-1);
 let count=0;
 if(mode==='stream'||mode==='stream-renames'){
  const selected=mode==='stream'?[wanted]:[wanted,manifestKey(0)];
  for await(const candidate of store.projectedSnapshotCandidates(sessionId,0,wanted,async()=>new Set(selected),snapshotBytes,1)){
   assert.strictEqual(candidate.files.get(wanted),contentHash);assert.strictEqual(candidate.files.size,selected.length);count++;
  }
 }else if(mode==='legacy'){
  for await(const candidate of store.snapshotCandidates(sessionId,0,snapshotBytes,1)){
   assert.strictEqual(candidate.files[wanted],contentHash);count++;
  }
 }else throw new Error('Invalid benchmark mode');
 assert.strictEqual(count,1);
 process.stdout.write(JSON.stringify({mode,elapsedMs:Number((performance.now()-start).toFixed(2)),peakRssBytes:process.resourceUsage().maxRSS*1024,node:process.version,platform:process.platform}));
}
async function run():Promise<void>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-projection-bench-'));
 try{
  const {paddingBytes}=await writePaddedManifestSnapshot(root),results:unknown[]=[];
  for(const mode of ['legacy','stream','stream-renames']){
   const {stdout}=await execute(process.execPath,['--max-old-space-size=3072',__filename,'child',root,mode],{maxBuffer:1024*1024,timeout:600000});
   results.push(JSON.parse(stdout));
  }
  process.stdout.write(JSON.stringify({fixtureBytes:snapshotBytes,entries:entryCount,paddingBytes,results,note:'Fresh child process peak RSS includes Node startup. Single local run per mode.'})+'\n');
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
if(require.main===module){
 const task=process.argv[2]==='child'?measure(process.argv[3]!,process.argv[4]!):run();
 void task.catch(error=>{process.stderr.write(String(error)+'\n');process.exitCode=1;});
}
