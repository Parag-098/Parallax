import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { HistorySearchCancelledError, pageHistorySearchResults, parseHistorySearchQuery, searchHistory } from '../src/core/historySearch';

describe('local metadata history search',()=>{
 it('parses quoted terms, filters, ISO dates, and rejects invalid query input',()=>{
  const query=parseHistorySearchQuery('path:"src/my file.ts" type:modify after:2026-02-01 before:2026-02-02 "login flow"');
  assert.deepStrictEqual(query.clauses.map(clause=>clause.field),['path','kind','after','before','text']);
  assert.strictEqual(query.clauses[0]!.value,'src/my file.ts');assert.strictEqual(query.clauses[1]!.value,'modify');
  assert.strictEqual(query.clauses[3]!.timestamp!-query.clauses[2]!.timestamp!,2*86_400_000-1);
  assert.throws(()=>parseHistorySearchQuery('unknown:value'),/Unknown search filter/);
  assert.throws(()=>parseHistorySearchQuery('kind:invented'),/Unknown event type/);
  assert.throws(()=>parseHistorySearchQuery('after:2026-02-30'),/Invalid ISO date/);
  assert.throws(()=>parseHistorySearchQuery('after:2026-02-30T10:00:00Z'),/Invalid ISO timestamp/);
  assert.strictEqual(parseHistorySearchQuery('path:"src\\file.ts"').clauses[0]!.value,'src\\file.ts');
  assert.throws(()=>parseHistorySearchQuery('"unfinished'),/Close the quoted/);
  assert.throws(()=>parseHistorySearchQuery('after:2026-03-02 before:2026-03-01'),/must not be later/);
 });

 it('filters recorded paths, kinds, and dates while suppressing excluded paths and source contents',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),secret='search-must-not-index-this-source';
   const hash=await store.storeContent(secret),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await store.append({...base,id:'rename',sequence:1,timestamp:Date.UTC(2026,1,2),kind:'rename',oldPath:'src/old.ts',path:'src/new.ts'},100);
   await store.append({...base,id:'secret',sequence:2,timestamp:Date.UTC(2026,1,3),kind:'modify',path:'src/private.ts',contentHash:hash},100);
   await store.append({...base,id:'excluded',sequence:3,timestamp:Date.UTC(2026,1,4),kind:'modify',path:'.env.local'},100);
   const rename=await searchHistory(store,'path:old.ts kind:rename',{maxSequenceSlots:20});assert.deepStrictEqual(rename.results.map(result=>result.sequence),[1]);
   const date=await searchHistory(store,'kind:modify after:2026-02-03 before:2026-02-03',{maxSequenceSlots:20,excludePatterns:['**/.env*']});assert.deepStrictEqual(date.results.map(result=>result.sequence),[2]);
   assert.deepStrictEqual((await searchHistory(store,'kind:modify',{maxSequenceSlots:20,excludePatterns:['**/.env*']})).results.filter(result=>result.type==='event').map(result=>result.sequence),[2]);
   assert.strictEqual((await searchHistory(store,secret,{maxSequenceSlots:20})).results.length,0);
   assert.strictEqual((await searchHistory(store,hash,{maxSequenceSlots:20})).results.length,0);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('finds checkpoint and session metadata and returns exact historical positions',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-meta-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await store.append({...base,id:'one',sequence:1,timestamp:10,kind:'session-start'},100);
   await store.append({...base,id:'two',sequence:2,timestamp:20,kind:'modify',path:'src/fix.ts'},100);
   await store.checkpoint(session.id,'before parser fix',2);
   const checkpoint=await searchHistory(store,'checkpoint:"parser fix"',{maxSequenceSlots:20});assert.strictEqual(checkpoint.results[0]?.type,'checkpoint');assert.strictEqual(checkpoint.results[0]?.sequence,2);assert.strictEqual(checkpoint.results[0]?.sessionId,session.id);
   const sessionResult=await searchHistory(store,`session:${session.id.slice(0,8)}`,{maxSequenceSlots:20});assert.strictEqual(sessionResult.results.find(result=>result.type==='session')?.sequence,2);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('searches complete legacy metadata while the catalog is backfilling',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-catalog-backfill-'));
  try{
   const store=new HistoryStore(root,'workspace');for(let index=0;index<40;index++){const id=`legacy-${String(index).padStart(3,'0')}`;await fs.writeFile(path.join(root,`session-${id}.json`),JSON.stringify({id,workspaceId:'workspace',startedAt:Date.UTC(2026,0,index+1)}));}
   const page=await searchHistory(store,'session:legacy-000',{maxSequenceSlots:10});
   assert.strictEqual(page.catalogIncomplete,false);assert.strictEqual(page.truncated,false);
   assert.ok(page.results.some(result=>result.type==='session'&&result.sessionId==='legacy-000'));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('searches legacy sequence-zero events without requesting a negative event range',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-zero-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   await store.append({schemaVersion:1,id:'legacy-zero',workspaceId:'workspace',sessionId:session.id,sequence:0,timestamp:10,kind:'create',path:'legacy.ts'},100);
   const page=await searchHistory(store,'path:legacy.ts',{maxSequenceSlots:10});assert.strictEqual(page.results.find(result=>result.type==='event')?.sequence,0);assert.strictEqual(page.scannedEvents,1);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('orders results deterministically and caps sequence scanning and returned results',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-bounds-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   for(let sequence=1;sequence<=20;sequence++)await store.append({...base,id:`event-${sequence}`,sequence,timestamp:500,kind:'modify',path:`src/${sequence}.ts`},100);
   const page=await searchHistory(store,'kind:modify',{maxSequenceSlots:10,maxResults:5,batchSize:4});
   assert.deepStrictEqual(page.results.map(result=>result.sequence),[20,19,18,17,16]);
   assert.strictEqual(page.scannedSequenceSlots,10);assert.strictEqual(page.scannedEvents,10);assert.strictEqual(page.truncated,true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('does not open older event streams after exhausting the scan budget',async()=>{
  const reads:string[]=[],sessions=[{id:'new',workspaceId:'workspace',startedAt:2},{id:'old',workspaceId:'workspace',startedAt:1}];
  const event=(sequence:number)=>({schemaVersion:1 as const,id:`e${sequence}`,workspaceId:'workspace',sessionId:'new',sequence,timestamp:sequence,kind:'modify' as const,path:'src/a.ts'});
  const store={workspaceId:'workspace',sessionCatalogWindow:async()=>({items:sessions,complete:true,hasMore:false}),
   checkpointCatalogWindow:async()=>{throw new Error('path searches cannot match checkpoints');},
   firstEvent:async(id:string)=>{reads.push(id);return event(1);},eventPage:async()=>[event(3)],
   eventsBetween:async()=>[event(1),event(2),event(3)]} as unknown as HistoryStore;
  const page=await searchHistory(store,'path:src/a.ts',{maxSequenceSlots:3});
  assert.deepEqual(reads,['new']);assert.equal(page.scannedSequenceSlots,3);assert.equal(page.truncated,true);
 });

 it('does not open event streams for checkpoint-only searches',async()=>{
  const session={id:'session',workspaceId:'workspace',startedAt:1};
  const checkpoint={id:'cp',workspaceId:'workspace',sessionId:'session',sequence:2,timestamp:2,name:'snapshot'};
  const store={workspaceId:'workspace',sessionCatalogWindow:async()=>({items:[session],complete:true,hasMore:false}),
   checkpointCatalogWindow:async()=>({items:[checkpoint],complete:true,hasMore:false}),
   firstEvent:async()=>{throw new Error('checkpoint searches cannot match events');}} as unknown as HistoryStore;
  const page=await searchHistory(store,'checkpoint:snapshot',{maxSequenceSlots:1});
  assert.deepEqual(page.results.map(result=>result.type),['checkpoint']);assert.equal(page.scannedSequenceSlots,0);
 });

 it('keeps the globally newest matching results under the bounded retention cap',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-top-results-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id},timestamps=Array.from({length:20},(_,index)=>(index*13)%17);
   for(let sequence=1;sequence<=timestamps.length;sequence++)await store.append({...base,id:`top-${sequence}`,sequence,timestamp:timestamps[sequence-1]!,kind:'modify',path:'src/top.ts'},100);
   const expected=timestamps.map((timestamp,index)=>({sequence:index+1,timestamp})).sort((a,b)=>b.timestamp-a.timestamp||b.sequence-a.sequence).slice(0,4).map(item=>item.sequence);
   const page=await searchHistory(store,'path:src/top.ts',{maxSequenceSlots:20,maxResults:4});assert.deepStrictEqual(page.results.map(result=>result.sequence),expected);assert.strictEqual(page.truncated,true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('retains more than one display page and slices results without rescanning',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-pages-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   for(let sequence=1;sequence<=250;sequence++)await store.append({...base,id:`page-${sequence}`,sequence,timestamp:sequence,kind:'modify',path:'src/page.ts'},300);
   const result=await searchHistory(store,'path:src/page.ts',{maxSequenceSlots:300});assert.strictEqual(result.results.length,250);assert.strictEqual(result.truncated,false);
   const first=pageHistorySearchResults(result.results),second=pageHistorySearchResults(result.results,first.nextOffset);assert.strictEqual(first.results.length,200);assert.strictEqual(first.nextOffset,200);assert.strictEqual(second.results.length,50);assert.strictEqual(second.nextOffset,undefined);
   assert.deepStrictEqual([...first.results,...second.results],result.results);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('cancels between event-page reads without returning partial results',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-cancel-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   for(let sequence=1;sequence<=20;sequence++)await store.append({...base,id:`cancel-${sequence}`,sequence,timestamp:sequence,kind:'modify',path:'src/cancel.ts'},100);
   const original=store.eventsBetween.bind(store);let reads=0;store.eventsBetween=async(...args)=>{reads++;return original(...args);};let cancelled=false;
   await assert.rejects(searchHistory(store,'path:src/cancel.ts',{maxSequenceSlots:20,batchSize:4,isCancelled:()=>cancelled,onProgress:()=>{cancelled=true;}}),HistorySearchCancelledError);
   assert.strictEqual(reads,1);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('rebuilds a corrupt sparse event index in memory while searching',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-index-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   for(let sequence=1;sequence<=130;sequence++)await store.append({...base,id:`event-${sequence}`,sequence,timestamp:sequence,kind:'modify',path:'src/index.ts'},200);
   const index=path.join(root,`events-${session.id}.idx`);await fs.writeFile(index,'not a sparse index');
   const page=await searchHistory(store,'path:src/index.ts',{maxSequenceSlots:130,batchSize:32});assert.strictEqual(page.results.filter(result=>result.type==='event').length,130);
   assert.equal(await fs.readFile(index,'utf8'),'not a sparse index','search must not publish a rebuilt index');
   await fs.unlink(index);
   const missing=await searchHistory(store,'path:src/index.ts',{maxSequenceSlots:130,batchSize:32});
   assert.equal(missing.results.filter(result=>result.type==='event').length,130);
   await assert.rejects(fs.access(index),{code:'ENOENT'});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
