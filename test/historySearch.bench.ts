import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { performance } from 'perf_hooks';
import { DEFAULT_HISTORY_SEARCH_RESULT_LIMIT, DEFAULT_HISTORY_SEARCH_SEQUENCE_LIMIT, HistorySearchPage, searchHistory } from '../src/core/historySearch';
import { HistoryStore } from '../src/core/store';

const eventCount=DEFAULT_HISTORY_SEARCH_SEQUENCE_LIMIT;
const workspaceId='history-search-benchmark';
const sessionId=randomUUID();
const gc=(globalThis as typeof globalThis&{gc?:()=>void}).gc;
const benchmarkHost=globalThis as typeof globalThis&{__parallaxSearchBenchmarkPage?:HistorySearchPage};

async function run():Promise<void>{
 const temporaryRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-history-search-bench-'));
 try{
 const startedAt=Date.now(),session={id:sessionId,workspaceId,startedAt},lines:string[]=[],indexLines:string[]=[];let offset=0;
 for(let sequence=1;sequence<=eventCount;sequence++){
  const line=JSON.stringify({schemaVersion:1,id:`bench-${sequence}`,workspaceId,sessionId,sequence,timestamp:sequence,kind:'modify',path:'src/history-search-benchmark.ts'});
  if(sequence%64===0)indexLines.push(`${sequence} ${offset}`);
  lines.push(line);offset+=Buffer.byteLength(line,'utf8')+1;
 }
 await Promise.all([
  fs.writeFile(path.join(temporaryRoot,`session-${sessionId}.json`),JSON.stringify(session)),
  fs.writeFile(path.join(temporaryRoot,`events-${sessionId}.jsonl`),`${lines.join('\n')}\n`),
  fs.writeFile(path.join(temporaryRoot,`events-${sessionId}.idx`),`${indexLines.join('\n')}\n`),
 ]);
 lines.length=0;indexLines.length=0;
 const store=new HistoryStore(temporaryRoot,workspaceId);
 await store.sessionsPage(1000);
 assert.ok(gc,'Run this benchmark with Node --expose-gc');const timings:number[]=[],heapDeltas:number[]=[],heapBeforeSamples:number[]=[],heapAfterSamples:number[]=[];let observedResults=0,observedSlots=0,retainedChars=0;
 for(let run=0;run<6;run++){
  if(run>0){delete benchmarkHost.__parallaxSearchBenchmarkPage;gc();const before=process.memoryUsage().heapUsed,start=performance.now(),page=await searchHistory(store,'path:history-search-benchmark.ts');timings.push(performance.now()-start);benchmarkHost.__parallaxSearchBenchmarkPage=page;gc();const retained=benchmarkHost.__parallaxSearchBenchmarkPage;assert.ok(retained);retainedChars=retained.results.reduce((sum,result)=>sum+result.title.length+result.detail.length,0);const after=process.memoryUsage().heapUsed;heapBeforeSamples.push(before);heapAfterSamples.push(after);heapDeltas.push(Math.max(0,after-before));observedResults=retained.results.length;observedSlots=retained.scannedSequenceSlots;}
  else await searchHistory(store,'path:history-search-benchmark.ts');
 }
 assert.strictEqual(observedSlots,eventCount,'benchmark query must scan the configured sequence bound');
 assert.strictEqual(observedResults,DEFAULT_HISTORY_SEARCH_RESULT_LIMIT,'benchmark query should exercise the retained-result cap');
 timings.sort((a,b)=>a-b);heapDeltas.sort((a,b)=>a-b);
 const percentile=(values:number[],percent:number):number=>values[Math.min(values.length-1,Math.ceil(values.length*percent)-1)]??0;
 const latencyP95=percentile(timings,0.95),heapP95=percentile(heapDeltas,0.95);assert.ok(latencyP95<=500,`warm 25,000-slot query p95 exceeded 500ms: ${latencyP95.toFixed(2)}ms`);assert.ok(heapP95<=8*1024*1024,`retained result heap p95 exceeded 8 MiB: ${Math.round(heapP95)} bytes`);
 process.stdout.write(`${JSON.stringify({fixture:'local JSONL + sparse index; one session; all 25,000 events match',runs:timings.length,warmupRuns:1,sequenceSlots:observedSlots,retainedResults:observedResults,retainedResultTextCharacters:retainedChars,latencyMs:{median:Number(percentile(timings,0.5).toFixed(2)),p95:Number(percentile(timings,0.95).toFixed(2)),max:Number(Math.max(...timings).toFixed(2))},heapUsedBytes:{medianBefore:Math.round(percentile(heapBeforeSamples,0.5)),medianAfter:Math.round(percentile(heapAfterSamples,0.5))},retainedHeapDeltaBytes:{median:Math.round(percentile(heapDeltas,0.5)),p95:Math.round(percentile(heapDeltas,0.95)),max:Math.round(Math.max(...heapDeltas))},node:process.version,platform:process.platform,arch:process.arch})}\n`);
 }finally{await fs.rm(temporaryRoot,{recursive:true,force:true});}
}

void run().catch(error=>{process.stderr.write(`${String(error)}\n`);process.exitCode=1;});
