import * as assert from 'assert';
import * as fs from 'fs/promises';
import { performance } from 'perf_hooks';
import * as vscode from 'vscode';
import { HistoricalFileReader } from '../../src/core/historicalFileReader';
import { reconstructAt } from '../../src/core/reconstruct';
import { HistoryStore } from '../../src/core/store';
import { entryCount, manifestKey, sessionId, snapshotBytes, workspaceId } from '../snapshotManifestBound.bench';

const delay=(ms:number):Promise<void>=>new Promise(resolve=>setTimeout(resolve,ms));

export async function run():Promise<void>{
 const root=process.env.PARALLAX_SNAPSHOT_BENCH_ROOT,resultFile=process.env.PARALLAX_SNAPSHOT_BENCH_RESULT,mode=process.env.PARALLAX_SNAPSHOT_BENCH_MODE,id=process.env.PARALLAX_SNAPSHOT_EXTENSION_ID;
 assert.ok(root&&resultFile&&id&&(mode==='direct'||mode==='worker'),'Snapshot benchmark environment is required');
 const extension=vscode.extensions.getExtension(id);assert.ok(extension,'The built development extension must be available');
 await extension.activate();
 assert.strictEqual(vscode.workspace.getConfiguration('parallax').get<boolean>('recordingEnabled'),false);
 await fs.writeFile(`${resultFile}.pid.tmp`,String(process.pid),{flag:'wx'});
 await fs.rename(`${resultFile}.pid.tmp`,`${resultFile}.pid`);
 const deadline=Date.now()+60_000;
 while(true){
  try{await fs.access(`${resultFile}.start`);break;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  if(Date.now()>deadline)throw new Error('Timed out waiting for the external memory monitor');
  await delay(20);
 }
 const store=new HistoryStore(root,workspaceId,true),reader=new HistoricalFileReader();
 let last=performance.now(),maxHeartbeatGapMs=0;
 const heartbeat=setInterval(()=>{const now=performance.now();maxHeartbeatGapMs=Math.max(maxHeartbeatGapMs,now-last);last=now;},10);
 try{
  await delay(80);last=performance.now();maxHeartbeatGapMs=0;
  const baselineRss=process.memoryUsage().rss,baselinePeakKiB=process.resourceUsage().maxRSS,started=performance.now();
  const content=mode==='direct'?await reconstructAt(store,sessionId,0,manifestKey(0)):await reader.read(store,sessionId,0,manifestKey(0));
  const elapsedMs=performance.now()-started;
  assert.strictEqual(content,'snapshot benchmark content');
  await delay(60);
  const result={mode,vscode:vscode.version,node:process.version,platform:process.platform,arch:process.arch,
   snapshotBytes,entryCount,elapsedMs:Number(elapsedMs.toFixed(2)),maxHeartbeatGapMs:Number(maxHeartbeatGapMs.toFixed(2)),
   baselineRss,baselinePeakKiB,finalRss:process.memoryUsage().rss,processPeakKiB:process.resourceUsage().maxRSS};
  await fs.writeFile(resultFile,JSON.stringify(result),{flag:'wx'});
 }finally{clearInterval(heartbeat);reader.dispose();}
}
