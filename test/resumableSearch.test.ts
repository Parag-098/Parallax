import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { HistorySearchCancelledError, HistorySearchCursor, searchHistoryPage } from '../src/core/historySearch';
import { searchHistoricalContentPage } from '../src/core/historicalContentSearch';

describe('resumable historical search',()=>{
 it('restricts textual fallback to an exact visible path and session without reading other content',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-scoped-content-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   const hashes=await Promise.all(['first needle','second needle','other needle','hidden needle'].map(value=>store.storeContent(value)));
   await store.append({...base,id:'start',sequence:1,timestamp:1,kind:'session-start'},100);
   await store.append({...base,id:'baseline',sequence:2,timestamp:2,kind:'workspace-baseline'},100);
   await store.snapshot(session.id,2,{'src/example.rb':hashes[0]!,'src/example.rb.bak':hashes[2]!,'private/hidden.rb':hashes[3]!},true);
   await store.append({...base,id:'modify',sequence:3,timestamp:3,kind:'modify',path:'src/example.rb',contentHash:hashes[1]!},100);
   await store.append({...base,id:'hidden-rename',sequence:4,timestamp:4,kind:'rename',oldPath:'private/hidden.rb',path:'src/hidden.rb',contentHash:hashes[3]!},100);
   await store.append({...base,id:'hidden-save',sequence:5,timestamp:5,kind:'modify',path:'src/hidden.rb',contentHash:hashes[3]!},100);
   await store.append({...base,id:'delayed-create',sequence:6,timestamp:6,kind:'create',path:'src/hidden.rb',contentHash:hashes[3]!},100);
   await store.append({...base,id:'visible-rename',sequence:7,timestamp:7,kind:'rename',oldPath:'src/example.rb',path:'src/moved.rb'},100);
   const other=await store.startSession();
   await store.append({...base,sessionId:other.id,id:'other',sequence:1,timestamp:1,kind:'create',path:'src/example.rb',contentHash:hashes[2]!},100);
   const reads:string[]=[],read=store.getContentBounded.bind(store);store.getContentBounded=async(...args)=>{reads.push(args[0]);return read(...args);};
   const options={scope:{sessionId:session.id,path:'src/example.rb'},excludePatterns:['private/**'],maxSequenceSlots:1};
   const first=await searchHistoricalContentPage(store,'needle',options);assert.ok(first.nextCursor);
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,scope:{...options.scope,path:'src/example.rb.bak'}},first.nextCursor),/continuation/);
   const results=[...first.results];let cursor:Awaited<ReturnType<typeof searchHistoricalContentPage>>['nextCursor']=first.nextCursor;
   for(let i=0;cursor&&i<12;i++){const page=await searchHistoricalContentPage(store,'needle',options,cursor);results.push(...page.results);cursor=page.nextCursor;}
   assert.equal(cursor,undefined);assert.deepEqual(results.sort((a,b)=>a.sequence-b.sequence).map(r=>[r.sessionId,r.path,r.sequence]),[[session.id,'src/example.rb',2],[session.id,'src/example.rb',3]]);
   assert.deepEqual(new Set(reads),new Set(hashes.slice(0,2)));
   const moved=await searchHistoricalContentPage(store,'needle',{...options,maxSequenceSlots:20,scope:{sessionId:session.id,path:'src/moved.rb'}});
   assert.deepEqual(moved.results.map(r=>[r.path,r.sequence,r.contentHash]),[['src/moved.rb',7,hashes[1]]]);
   const all=await searchHistoricalContentPage(store,'needle',{excludePatterns:['private/**'],maxSequenceSlots:20});
   assert.ok(!all.results.some(r=>r.path==='src/hidden.rb'));assert.ok(!reads.includes(hashes[3]!));
   const hidden=await searchHistoricalContentPage(store,'needle',{...options,scope:{sessionId:session.id,path:'src/hidden.rb'}});
   assert.equal(hidden.results.length,0);assert.ok(hidden.truncated);
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,scope:{sessionId:session.id,path:'private/hidden.rb'}}),/excluded/);
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,scope:{sessionId:session.id,path:'../outside'}}),/Unsafe/);
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,scope:{sessionId:'../other',path:'src/example.rb'}}),/session/);
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,isCancelled:()=>true}),HistorySearchCancelledError);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('marks retained prefixes and missing sequence slots incomplete',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-gaps-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   for(const sequence of [3,5])await store.append({schemaVersion:1,id:`e-${sequence}`,
    workspaceId:'workspace',sessionId:session.id,sequence,timestamp:sequence,kind:'modify',path:'src/a.ts'},100);
   const page=await searchHistoryPage(store,'path:src/a.ts');
   assert.equal(page.incomplete,true);
   assert.deepEqual(page.results.map(r=>r.sequence),[5,3]);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('charges failed content reads against the page budget and resumes without retrying them',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-corrupt-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   for(let sequence=1;sequence<=3;sequence++){
    const contentHash=await store.storeContent(`needle ${sequence}`);
    await store.append({schemaVersion:1,id:`e-${sequence}`,workspaceId:'workspace',sessionId:session.id,
     sequence,timestamp:sequence,kind:'create',path:`src/${sequence}.ts`,contentHash},100);
   }
   let reads=0;store.getContentBounded=async()=>{reads++;throw new Error('corrupt');};
   const options={maxBlobBytes:4,maxTotalBytes:8};
   const first=await searchHistoricalContentPage(store,'needle',options);
   assert.equal(reads,2);assert.equal(first.skippedBlobs,2);assert.ok(first.nextCursor);
   assert.ok(first.limitReached.includes('total-bytes'));
   const second=await searchHistoricalContentPage(store,'needle',options,first.nextCursor);
   assert.equal(reads,3);assert.equal(second.skippedBlobs,1);assert.equal(second.nextCursor,undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('continues metadata across event slots, preserving zero and binding the cursor to query and policy',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-search-resume-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   for(let sequence=0;sequence<8;sequence++)await store.append({schemaVersion:1,id:`event-${sequence}`,
    workspaceId:'workspace',sessionId:session.id,sequence,timestamp:sequence,kind:'modify',path:'src/file.ts'},100);
   const options={maxSequenceSlots:3,maxResults:2,excludePatterns:['private/**']};
   const first=await searchHistoryPage(store,'path:src/file.ts',options);
   assert.deepEqual(first.results.map(r=>r.sequence),[7,6]);assert.ok(first.nextCursor);
   await assert.rejects(searchHistoryPage(store,'path:other',options,first.nextCursor),/continuation/);
   await assert.rejects(searchHistoryPage(store,'path:src/file.ts',{...options,excludePatterns:[]},first.nextCursor),/continuation/);
   await assert.rejects(searchHistoryPage(store,'path:src/file.ts',options,{kind:'history-search-cursor'} as HistorySearchCursor),/continuation/);
   await assert.rejects(searchHistoryPage(store,'path:src/file.ts',{...options,isCancelled:()=>true},first.nextCursor),HistorySearchCancelledError);
   // An append cannot shift the already-open session's upper bound.
   await store.append({schemaVersion:1,id:'new',workspaceId:'workspace',sessionId:session.id,sequence:8,timestamp:8,kind:'modify',path:'src/file.ts'},100);
   const sequences=first.results.map(r=>r.sequence);let cursor:HistorySearchCursor|undefined=first.nextCursor;
   for(let i=0;cursor&&i<10;i++){
    const page=await searchHistoryPage(store,'path:src/file.ts',options,cursor);
    sequences.push(...page.results.map(r=>r.sequence));cursor=page.nextCursor;
   }
   assert.equal(cursor,undefined);assert.deepEqual(sequences,[7,6,5,4,3,2,1,0]);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('traverses catalog pages beyond 5,000 sessions and stops on a nonadvancing cursor',async()=>{
  const sessions=Array.from({length:5205},(_,i)=>({id:`s-${String(i).padStart(5,'0')}`,workspaceId:'workspace',startedAt:6000-i}));
  const store={workspaceId:'workspace',sessionsPage:async(limit:number,cursor?:{id:string})=>{
   const start=cursor?sessions.findIndex(s=>s.id===cursor.id)+1:0,items=sessions.slice(start,start+limit),last=items.at(-1);
   return{items,complete:true,hasMore:start+limit<sessions.length,nextCursor:last?{id:last.id,timestamp:last.startedAt}:undefined};
  },firstEvent:async()=>undefined,checkpointsPage:async()=>({items:[],complete:true,hasMore:false})} as unknown as HistoryStore;
  let cursor:HistorySearchCursor|undefined,found=false;
  for(let i=0;i<40;i++){
   const page=await searchHistoryPage(store,'session:s-05204',{},cursor);
   found||=page.results.some(r=>r.sessionId==='s-05204');cursor=page.nextCursor;if(!cursor)break;
  }
  assert.equal(found,true);assert.equal(cursor,undefined);
  const broken={...store,sessionsPage:async()=>({items:sessions.slice(0,1),complete:true,hasMore:true,
   nextCursor:{id:'s-00000',timestamp:6000}})} as unknown as HistoryStore;
  const page=await searchHistoryPage(broken,'session:absent');
  assert.equal(page.incomplete,true);assert.equal(page.nextCursor,undefined);
 });
 it('continues content over blob and sequence limits while preserving excluded rename provenance',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-content-resume-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   const hidden=await store.storeContent('hidden needle'),one=await store.storeContent('first needle'),two=await store.storeContent('second needle');
   await store.append({...base,id:'start',sequence:1,timestamp:1,kind:'session-start'},100);
   await store.append({...base,id:'baseline',sequence:2,timestamp:2,kind:'workspace-baseline'},100);
   await store.snapshot(session.id,2,{'private/hidden.ts':hidden,'src/one.ts':one},true);
   await store.append({...base,id:'rename',sequence:3,timestamp:3,kind:'rename',oldPath:'private/hidden.ts',path:'src/hidden.ts',contentHash:hidden},100);
   await store.append({...base,id:'hidden-save',sequence:4,timestamp:4,kind:'save',path:'src/hidden.ts',contentHash:hidden},100);
   await store.append({...base,id:'create',sequence:5,timestamp:5,kind:'create',path:'src/two.ts',contentHash:two},100);
   const reads:string[]=[],read=store.getContentBounded.bind(store);store.getContentBounded=async(...args)=>{reads.push(args[0]);return read(...args);};
   const options={excludePatterns:['private/**'],maxSequenceSlots:1,maxBlobs:1,maxResults:1};
   const results:{path:string;sequence:number}[]=[];
   let cursor:Awaited<ReturnType<typeof searchHistoricalContentPage>>['nextCursor'];
   for(let i=0;i<20;i++){
    const page=await searchHistoricalContentPage(store,'needle',options,cursor);
    results.push(...page.results);cursor=page.nextCursor;if(!cursor)break;
   }
   assert.equal(cursor,undefined);
   assert.deepEqual(results.map(r=>[r.path,r.sequence]),[['src/one.ts',2],['src/two.ts',5]]);
   assert.ok(!reads.includes(hidden));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('resumes before an unread blob when a page budget is exhausted and rejects changed policy',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-content-budget-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   for(let sequence=1;sequence<=2;sequence++){
    const hash=await store.storeContent(`needle ${sequence}`);
    await store.append({schemaVersion:1,id:`e-${sequence}`,workspaceId:'workspace',sessionId:session.id,
     sequence,timestamp:sequence,kind:'create',path:`src/${sequence}.ts`,contentHash:hash},100);
   }
   const options={maxBlobs:1},first=await searchHistoricalContentPage(store,'needle',options);
   assert.equal(first.results.length,1);assert.ok(first.nextCursor);assert.ok(first.limitReached.includes('unique-blobs'));
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,excludePatterns:['src/**']},first.nextCursor),/continuation/);
   await assert.rejects(searchHistoricalContentPage(store,'needle',{...options,isCancelled:()=>true},first.nextCursor),HistorySearchCancelledError);
   const second=await searchHistoricalContentPage(store,'needle',options,first.nextCursor);
   assert.deepEqual(second.results.map(r=>r.sequence),[2]);assert.equal(second.nextCursor,undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
