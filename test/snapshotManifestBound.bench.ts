import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import { performance } from 'perf_hooks';
import { HistoryStore } from '../src/core/store';

export const snapshotBytes=256*1024*1024;
export const entryCount=925_000;
export const targetKeyLength=220;
export const sessionId='snapshot-manifest-bound-benchmark';
export const workspaceId='snapshot-manifest-bound-benchmark';
export const contentHash=createHash('sha256').update('snapshot benchmark content').digest('hex');
const encodedHash=JSON.stringify(contentHash);
const gc=(globalThis as typeof globalThis&{gc?:()=>void}).gc;

export function manifestKey(index:number):string{
 const prefix=`src/generated-${String(index).padStart(8,'0')}/`;
 return `${prefix}${'x'.repeat(targetKeyLength-prefix.length)}`;
}

export async function writePaddedManifestSnapshot(root:string):Promise<{fingerprint:string;paddingBytes:number}>{
 const file=path.join(root,`snapshot-${sessionId}-0.json`),prefix=Buffer.from(`{"schemaVersion":1,"sessionId":${JSON.stringify(sessionId)},"sequence":0,"timestamp":1,"files":{`,'utf8');
 const hash=createHash('sha256');hash.update('{');
 const handle=await fs.open(file,'wx');let position=0;
 const writeFully=async(buffer:Buffer):Promise<void>=>{
  let written=0;while(written<buffer.byteLength){const result=await handle.write(buffer,written,buffer.byteLength-written,position+written);if(!result.bytesWritten)throw new Error('Snapshot fixture write made no progress');written+=result.bytesWritten;}position+=buffer.byteLength;
 };
 try{
  await writeFully(prefix);
  let batch:string[]=[];
  const flush=async():Promise<void>=>{if(!batch.length)return;await writeFully(Buffer.from(batch.join(''),'utf8'));batch=[];};
  for(let index=0;index<entryCount;index++){
   if(index){hash.update(',');batch.push(',');}
   const encodedKey=JSON.stringify(manifestKey(index));hash.update(encodedKey);hash.update(':');hash.update(encodedHash);
   batch.push(`${encodedKey}:${encodedHash}`);
   if(batch.length>=2048)await flush();
  }
  await flush();hash.update('}');
  const fingerprint=hash.digest('hex');
  await writeFully(Buffer.from(`},"fingerprint":${JSON.stringify(fingerprint)}}`,'utf8'));
  if(position>snapshotBytes)throw new Error(`Generated manifest exceeds its file bound (${position} > ${snapshotBytes})`);
  const paddingBytes=snapshotBytes-position;
  const padding=Buffer.alloc(Math.min(1024*1024,snapshotBytes-position),0x20);
  while(position<snapshotBytes){const amount=Math.min(padding.byteLength,snapshotBytes-position);await writeFully(padding.subarray(0,amount));}
  return{fingerprint,paddingBytes};
 }finally{await handle.close();}
}

async function run():Promise<void>{
 assert.ok(gc,'Run this benchmark with Node --expose-gc');
 assert.ok(manifestKey(0).localeCompare(manifestKey(1))<0,'generated keys must follow schema-v1 locale order');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-snapshot-manifest-bound-bench-'));
 try{
  const {fingerprint,paddingBytes}=await writePaddedManifestSnapshot(root),file=path.join(root,`snapshot-${sessionId}-0.json`),stat=await fs.stat(file);
  assert.strictEqual(stat.size,snapshotBytes,'fixture must exercise the inclusive 256 MiB bound');
  const store=new HistoryStore(root,workspaceId);await store.sessionsPage(1);gc();
  const baseline=process.memoryUsage();let peak=baseline;
  const sample=()=>{const current=process.memoryUsage();peak={rss:Math.max(peak.rss,current.rss),heapTotal:Math.max(peak.heapTotal,current.heapTotal),heapUsed:Math.max(peak.heapUsed,current.heapUsed),external:Math.max(peak.external,current.external),arrayBuffers:Math.max(peak.arrayBuffers,current.arrayBuffers)};};
  const sampler=setInterval(sample,5),started=performance.now();let candidates=0;
  try{
   for await(const snapshot of store.snapshotCandidates(sessionId,0,snapshotBytes,1)){
    assert.strictEqual(snapshot.fingerprint,fingerprint);
    assert.strictEqual(snapshot.files[manifestKey(0)],contentHash);
    assert.strictEqual(snapshot.files[manifestKey(entryCount-1)],contentHash);
    candidates++;
   }
  }finally{clearInterval(sampler);sample();}
  const elapsedMs=performance.now()-started;assert.strictEqual(candidates,1,'the valid maximum-size large-manifest snapshot must be accepted');
  const delta=(key:keyof NodeJS.MemoryUsage):number=>Math.max(0,peak[key]-baseline[key]);
  process.stdout.write(`${JSON.stringify({fixture:'valid schema-v1 snapshot at the inclusive read bound with a generated large path manifest',limitBytes:snapshotBytes,actualBytes:stat.size,manifestEntries:entryCount,pathKeyLength:targetKeyLength,trailingPaddingBytes:paddingBytes,candidates,readAndValidationMs:Number(elapsedMs.toFixed(2)),sampledWorkingSetDeltaBytes:{rss:delta('rss'),heapTotal:delta('heapTotal'),heapUsed:delta('heapUsed'),external:delta('external'),arrayBuffers:delta('arrayBuffers')},samplingIntervalMs:5,note:'Synchronous JSON parse and manifest validation can exceed timer-sampled peaks; results are local and have no enforced target.',node:process.version,platform:process.platform,arch:process.arch})}\n`);
 }finally{await fs.rm(root,{recursive:true,force:true});}
}

if(require.main===module)void run().catch(error=>{process.stderr.write(`${String(error)}\n`);process.exitCode=1;});
