import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { performance } from 'perf_hooks';
import { HISTORICAL_CONTENT_RESULT_LIMIT, HISTORICAL_CONTENT_SEQUENCE_LIMIT, HistoricalContentSearchPage, searchHistoricalContent } from '../src/core/historicalContentSearch';
import { HistoryStore } from '../src/core/store';

const eventCount=HISTORICAL_CONTENT_SEQUENCE_LIMIT;
const workspaceId='historical-content-search-benchmark';
const sessionId=randomUUID();
const gc=(globalThis as typeof globalThis&{gc?:()=>void}).gc;
const benchmarkHost=globalThis as typeof globalThis&{__parallaxHistoricalContentSearchPage?:HistoricalContentSearchPage};

async function run():Promise<void>{
 const temporaryRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-historical-content-search-bench-'));
 try{
  const store=new HistoryStore(temporaryRoot,workspaceId),startedAt=Date.now(),content='function reconcile() { return "needle in historical text"; }\n',contentHash=await store.storeContent(content),session={id:sessionId,workspaceId,startedAt},lines:string[]=[],indexLines:string[]=[];let offset=0;
  for(let sequence=1;sequence<=eventCount;sequence++){
   const kinds=['create','modify','save'] as const,kind=kinds[sequence%kinds.length]!,line=JSON.stringify({schemaVersion:1,id:`bench-${sequence}`,workspaceId,sessionId,sequence,timestamp:sequence,kind,path:`src/file-${sequence%64}.ts`,contentHash});
   if(sequence%64===0)indexLines.push(`${sequence} ${offset}`);
   lines.push(line);offset+=Buffer.byteLength(line,'utf8')+1;
  }
  await Promise.all([
   fs.writeFile(path.join(temporaryRoot,`session-${sessionId}.json`),JSON.stringify(session)),
   fs.writeFile(path.join(temporaryRoot,`events-${sessionId}.jsonl`),`${lines.join('\n')}\n`),
   fs.writeFile(path.join(temporaryRoot,`events-${sessionId}.idx`),`${indexLines.join('\n')}\n`),
  ]);
  lines.length=0;indexLines.length=0;await store.sessionsPage(1000);
  assert.ok(gc,'Run this benchmark with Node --expose-gc');const timings:number[]=[],heapDeltas:number[]=[],heapBeforeSamples:number[]=[],heapAfterSamples:number[]=[];let observedResults=0,observedSlots=0,observedBlobs=0,retainedChars=0;
  for(let run=0;run<6;run++){
   if(run>0){delete benchmarkHost.__parallaxHistoricalContentSearchPage;gc();const before=process.memoryUsage().heapUsed,start=performance.now(),page=await searchHistoricalContent(store,'"needle in historical text"');timings.push(performance.now()-start);benchmarkHost.__parallaxHistoricalContentSearchPage=page;gc();const retained=benchmarkHost.__parallaxHistoricalContentSearchPage;assert.ok(retained);retainedChars=retained.results.reduce((sum,result)=>sum+result.path.length+result.snippet.length,0);const after=process.memoryUsage().heapUsed;heapBeforeSamples.push(before);heapAfterSamples.push(after);heapDeltas.push(Math.max(0,after-before));observedResults=retained.results.length;observedSlots=retained.scannedSequenceSlots;observedBlobs=retained.blobsRead;}
   else await searchHistoricalContent(store,'"needle in historical text"');
  }
  assert.strictEqual(observedSlots,eventCount,'benchmark query must scan the configured sequence bound');
  assert.strictEqual(observedResults,HISTORICAL_CONTENT_RESULT_LIMIT,'benchmark query should exercise the retained-result cap');
  assert.strictEqual(observedBlobs,1,'repeated content hashes should be read only once per search');
  timings.sort((a,b)=>a-b);heapDeltas.sort((a,b)=>a-b);
  const percentile=(values:number[],percent:number):number=>values[Math.min(values.length-1,Math.ceil(values.length*percent)-1)]??0;
  const latencyP95=percentile(timings,0.95),heapP95=percentile(heapDeltas,0.95);assert.ok(latencyP95<=500,`warm 25,000-slot content query p95 exceeded 500ms: ${latencyP95.toFixed(2)}ms`);assert.ok(heapP95<=8*1024*1024,`retained result heap p95 exceeded 8 MiB: ${Math.round(heapP95)} bytes`);
  process.stdout.write(`${JSON.stringify({fixture:'local JSONL + sparse index; one session; 25,000 mixed create/modify/save events; one repeated verified text blob',runs:timings.length,warmupRuns:1,sequenceSlots:observedSlots,retainedResults:observedResults,blobsVerifiedPerQuery:observedBlobs,retainedResultTextCharacters:retainedChars,latencyMs:{median:Number(percentile(timings,0.5).toFixed(2)),p95:Number(percentile(timings,0.95).toFixed(2)),max:Number(Math.max(...timings).toFixed(2))},heapUsedBytes:{medianBefore:Math.round(percentile(heapBeforeSamples,0.5)),medianAfter:Math.round(percentile(heapAfterSamples,0.5))},retainedHeapDeltaBytes:{median:Math.round(percentile(heapDeltas,0.5)),p95:Math.round(percentile(heapDeltas,0.95)),max:Math.round(Math.max(...heapDeltas))},node:process.version,platform:process.platform,arch:process.arch})}\n`);
 }finally{await fs.rm(temporaryRoot,{recursive:true,force:true});}
}

void run().catch(error=>{process.stderr.write(`${String(error)}\n`);process.exitCode=1;});
