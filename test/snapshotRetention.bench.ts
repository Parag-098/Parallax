import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { performance } from 'perf_hooks';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';

const snapshotCount=1000;
const checkpointCount=10000;
const anchorCount=11;
const sessionId='snapshot-retention-benchmark-session';
const workspaceId='snapshot-retention-benchmark';
const emptyFiles:Record<string,string>={};
const fingerprint=hashContent(JSON.stringify(emptyFiles));
const gc=(globalThis as typeof globalThis&{gc?:()=>void}).gc;

async function writeSnapshots(root:string,first:number,last:number):Promise<void>{
 for(let batchStart=first;batchStart<=last;batchStart+=100){
  const batch=Array.from({length:Math.min(100,last-batchStart+1)},(_,offset)=>{
   const sequence=batchStart+offset,name=`snapshot-${sessionId}-${sequence}.json`;
   return fs.writeFile(path.join(root,name),JSON.stringify({schemaVersion:1,sessionId,sequence,timestamp:sequence,files:emptyFiles,fingerprint}));
  });
  await Promise.all(batch);
 }
}

async function writeCheckpoints(root:string):Promise<void>{
 for(let batchStart=0;batchStart<checkpointCount;batchStart+=100){
  const batch=Array.from({length:Math.min(100,checkpointCount-batchStart)},(_,offset)=>{
   const index=batchStart+offset,id=`retention-checkpoint-${String(index).padStart(5,'0')}`;
   const checkpoint={id,sessionId,workspaceId,timestamp:index,sequence:index%anchorCount,name:`checkpoint ${index}`};
   return fs.writeFile(path.join(root,`checkpoint-${id}.json`),JSON.stringify(checkpoint));
  });
  await Promise.all(batch);
 }
}

async function assertRetention(root:string):Promise<void>{
 const exists=async(sequence:number):Promise<boolean>=>fs.access(path.join(root,`snapshot-${sessionId}-${sequence}.json`)).then(()=>true,()=>false);
 for(let sequence=0;sequence<anchorCount;sequence++)assert.strictEqual(await exists(sequence),true,`checkpoint anchor ${sequence} remains`);
 for(let sequence=snapshotCount-19;sequence<=snapshotCount;sequence++)assert.strictEqual(await exists(sequence),true,`newest snapshot ${sequence} remains`);
 assert.strictEqual(await exists(anchorCount),false,'unreferenced stale snapshots are pruned');
 assert.strictEqual(await exists(snapshotCount-20),false,'unreferenced stale snapshots are pruned');
}

async function run():Promise<void>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-snapshot-retention-bench-'));
 try{
  assert.ok(gc,'Run this benchmark with Node --expose-gc');
  await writeSnapshots(root,0,snapshotCount-1);
  await writeCheckpoints(root);
  const store=new HistoryStore(root,workspaceId);
  await store.snapshot(sessionId,snapshotCount,{});
  await assertRetention(root);
  const elapsedMs:number[]=[],peakHeapDeltas:number[]=[],peakRssDeltas:number[]=[];
  for(let run=0;run<3;run++){
   await writeSnapshots(root,anchorCount,snapshotCount-20);
   gc();
   const baseline=process.memoryUsage();let peakHeap=baseline.heapUsed,peakRss=baseline.rss;
   const sample=()=>{const current=process.memoryUsage();peakHeap=Math.max(peakHeap,current.heapUsed);peakRss=Math.max(peakRss,current.rss);};
   const sampler=setInterval(sample,5),start=performance.now();
   try{await store.snapshot(sessionId,snapshotCount,{});}finally{clearInterval(sampler);sample();}
   elapsedMs.push(performance.now()-start);peakHeapDeltas.push(Math.max(0,peakHeap-baseline.heapUsed));peakRssDeltas.push(Math.max(0,peakRss-baseline.rss));
   await assertRetention(root);
  }
  const percentile=(values:number[],percent:number):number=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*percent)-1)]??0;};
  process.stdout.write(`${JSON.stringify({fixture:`${checkpointCount} checkpoint JSON records; ${snapshotCount+1} snapshots before pruning; ${anchorCount} extant checkpoint anchors`,runs:elapsedMs.length,retentionMs:{median:Number(percentile(elapsedMs,0.5).toFixed(2)),p95:Number(percentile(elapsedMs,0.95).toFixed(2)),samples:elapsedMs.map(value=>Number(value.toFixed(2)))},sampledWorkingSetDeltaBytes:{heapP95:Math.round(percentile(peakHeapDeltas,0.95)),rssP95:Math.round(percentile(peakRssDeltas,0.95)),heapSamples:peakHeapDeltas.map(Math.round),rssSamples:peakRssDeltas.map(Math.round)},node:process.version,platform:process.platform,arch:process.arch})}\n`);
 }finally{await fs.rm(root,{recursive:true,force:true});}
}

void run().catch(error=>{process.stderr.write(`${String(error)}\n`);process.exitCode=1;});
