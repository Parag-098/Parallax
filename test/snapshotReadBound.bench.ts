import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { performance } from 'perf_hooks';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';

const snapshotBytes=256*1024*1024;
const sessionId='snapshot-read-bound-benchmark';
const workspaceId='snapshot-read-bound-benchmark';
const emptyFiles:Record<string,string>={};
const fingerprint=hashContent(JSON.stringify(emptyFiles));
const gc=(globalThis as typeof globalThis&{gc?:()=>void}).gc;

async function writePaddedSnapshot(root:string):Promise<void>{
 const file=path.join(root,`snapshot-${sessionId}-0.json`),snapshot={schemaVersion:1,sessionId,sequence:0,timestamp:1,files:emptyFiles,fingerprint};
 const header=Buffer.from(JSON.stringify(snapshot),'utf8');
 assert.ok(header.byteLength<snapshotBytes);
 const padding=Buffer.alloc(1024*1024,0x20),handle=await fs.open(file,'wx');
 try{
  let position=0;
  const writeFully=async(buffer:Buffer,length=buffer.byteLength):Promise<void>=>{
   let written=0;while(written<length){const result=await handle.write(buffer,written,length-written,position+written);if(!result.bytesWritten)throw new Error('Snapshot fixture write made no progress');written+=result.bytesWritten;}position+=length;
  };
  await writeFully(header);
  while(position<snapshotBytes){const amount=Math.min(padding.byteLength,snapshotBytes-position);await writeFully(padding,amount);}
  assert.strictEqual(position,snapshotBytes);
 }finally{await handle.close();}
}

async function run():Promise<void>{
 assert.ok(gc,'Run this benchmark with Node --expose-gc');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-snapshot-read-bound-bench-'));
 try{
  await writePaddedSnapshot(root);
  const file=path.join(root,`snapshot-${sessionId}-0.json`),stat=await fs.stat(file);
  assert.strictEqual(stat.size,snapshotBytes,'fixture must exercise the inclusive 256 MiB bound');
  const store=new HistoryStore(root,workspaceId);
  await store.sessionsPage(1);
  gc();
  const baseline=process.memoryUsage();let peak=baseline;
  const sample=()=>{const current=process.memoryUsage();peak={rss:Math.max(peak.rss,current.rss),heapTotal:Math.max(peak.heapTotal,current.heapTotal),heapUsed:Math.max(peak.heapUsed,current.heapUsed),external:Math.max(peak.external,current.external),arrayBuffers:Math.max(peak.arrayBuffers,current.arrayBuffers)};};
  const sampler=setInterval(sample,5),started=performance.now();let candidates=0;
  try{
   for await(const snapshot of store.snapshotCandidates(sessionId,0,snapshotBytes,1)){
    assert.deepStrictEqual(snapshot.files,emptyFiles);
    assert.strictEqual(snapshot.fingerprint,fingerprint);
    candidates++;
   }
  }finally{clearInterval(sampler);sample();}
  const elapsedMs=performance.now()-started;
  assert.strictEqual(candidates,1,'the valid maximum-size snapshot must be accepted');
  const delta=(key:keyof NodeJS.MemoryUsage):number=>Math.max(0,peak[key]-baseline[key]);
  process.stdout.write(`${JSON.stringify({fixture:'valid schema-v1 snapshot with empty manifest and trailing JSON whitespace',limitBytes:snapshotBytes,actualBytes:stat.size,candidates,readAndValidationMs:Number(elapsedMs.toFixed(2)),sampledWorkingSetDeltaBytes:{rss:delta('rss'),heapTotal:delta('heapTotal'),heapUsed:delta('heapUsed'),external:delta('external'),arrayBuffers:delta('arrayBuffers')},samplingIntervalMs:5,note:'Synchronous decode/parse can exceed timer-sampled peaks; this fixture measures the bounded read path, not key-heavy manifest memory.',node:process.version,platform:process.platform,arch:process.arch})}\n`);
 }finally{await fs.rm(root,{recursive:true,force:true});}
}

void run().catch(error=>{process.stderr.write(`${String(error)}\n`);process.exitCode=1;});
