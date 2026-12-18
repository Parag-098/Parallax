import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistorySearchCancelledError } from '../src/core/historySearch';
import { searchHistoricalContent, searchHistoricalContentPage } from '../src/core/historicalContentSearch';
import { reconstructAt } from '../src/core/reconstruct';
import { reconstructInspectionFile } from '../src/core/inspectionReconstruction';
import { visibleHistoricalEventIds } from '../src/core/historicalVisibility';
import { HistoryStore } from '../src/core/store';

describe('event-linked historical content search',()=>{
 it('rejects malformed or duplicate root prefixes instead of treating them as single-root',async()=>{
  const f=await fixture('invalid-roots');
  try{
   for(const search of [searchHistoricalContent,searchHistoricalContentPage])
    for(const roots of [['invalid'],['abcdef123456','invalid'],['ABCDEF123456','abcdef123456']])
     await assert.rejects(()=>search(f.store,'needle',{multiRootPrefixes:roots}),/root prefixes/);
  }finally{await f.close();}
 });
 async function fixture(name:string):Promise<{root:string;store:HistoryStore;close:()=>Promise<void>}>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),`parallax-content-search-${name}-`));
  return{root,store:new HistoryStore(root,'workspace'),close:()=>fs.rm(root,{recursive:true,force:true})};
 }
 async function addVersion(store:HistoryStore,sessionId:string,sequence:number,timestamp:number,content:string,pathValue=`src/file-${sequence}.ts`):Promise<string>{
  const hash=await store.storeContent(content);
  await store.append({schemaVersion:1,id:`event-${sessionId}-${sequence}`,workspaceId:store.workspaceId,sessionId,sequence,timestamp,kind:sequence===1?'create':'modify',path:pathValue,contentHash:hash},1000);
  return hash;
 }

 it('opens literal single-root @hex directories while rejecting unknown multi-root namespaces',async()=>{
  const f=await fixture('literal-namespace');
  try{
   const session=await f.store.startSession(),before=await f.store.storeContent('before'),after=await f.store.storeContent('visible needle');
   const literal='@abcdef123456/src/a.ts',known='@111111111111/src/b.ts';
   const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id,timestamp:1};
   const events=[
    {...base,id:'start',sequence:1,kind:'session-start' as const},
    {...base,id:'baseline',sequence:2,kind:'workspace-baseline' as const},
    {...base,id:'literal',sequence:3,kind:'modify' as const,path:literal,contentHash:after,previousHash:before},
    {...base,id:'known',sequence:4,kind:'modify' as const,path:known,contentHash:after,previousHash:before}];
   for(const event of events)await f.store.append(event,1000);
   await f.store.snapshot(session.id,2,{[literal]:before,[known]:before},true);
   const unknown=await searchHistoricalContent(f.store,'needle kind:modify');
   assert.deepStrictEqual(unknown.results,[]);
   const page=await searchHistoricalContent(f.store,'needle kind:modify',{singleRoot:true});
   const selected=page.results.find(result=>result.path===literal)!;
   assert.ok(selected);
   await assert.rejects(reconstructInspectionFile(f.store,session.id,selected.sequence,selected.path,{patterns:[],rootPrefixes:[]}),/excluded/);
   assert.equal(await reconstructInspectionFile(f.store,session.id,selected.sequence,selected.path,{patterns:[],rootPrefixes:[],singleRoot:true}),'visible needle');
   assert.deepStrictEqual([...await visibleHistoricalEventIds(f.store,session.id,events.slice(2),[],[])].sort(),[]);
   assert.deepStrictEqual([...await visibleHistoricalEventIds(f.store,session.id,events.slice(2),[],[],
    ()=>false,undefined,undefined,undefined,undefined,()=>true)].sort(),['known','literal']);
   const prefixes=['111111111111'];
   assert.deepStrictEqual([...await visibleHistoricalEventIds(f.store,session.id,events.slice(2),[],prefixes)],['known']);
   await assert.rejects(reconstructInspectionFile(f.store,session.id,3,literal,{patterns:[],rootPrefixes:prefixes}),/excluded/);
   assert.equal(await reconstructInspectionFile(f.store,session.id,4,known,{patterns:[],rootPrefixes:prefixes}),'visible needle');
  }finally{await f.close();}
 });

 it('searches baseline-only files at their original inspectable sequence and filters exclusions before reads',async()=>{
  const f=await fixture('baseline');
  try{
   const session=await f.store.startSession(),visible=await f.store.storeContent('baseline needle'),hidden=await f.store.storeContent('private needle');
   const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await f.store.append({...base,id:'start',sequence:1,timestamp:100,kind:'session-start'},1000);
   await f.store.append({...base,id:'baseline',sequence:2,timestamp:200,kind:'workspace-baseline'},1000);
   await f.store.snapshot(session.id,2,{'src/existing.ts':visible,'private/hidden.ts':hidden},true);
   const reads:string[]=[],original=f.store.getContentBounded.bind(f.store);
   f.store.getContentBounded=async(hash,max)=>{reads.push(hash);return original(hash,max);};
   const page=await searchHistoricalContent(f.store,'needle kind:workspace-baseline',{excludePatterns:['private/**']});
   assert.deepStrictEqual(page.results.map(r=>[r.sequence,r.path,r.contentHash]),[[2,'src/existing.ts',visible]]);
   assert.ok(!reads.includes(hidden));assert.equal(page.truncated,false);
   assert.equal(await reconstructInspectionFile(f.store,session.id,2,'src/existing.ts',{patterns:['private/**'],rootPrefixes:[]}),'baseline needle');
  }finally{await f.close();}
 });

 it('does not follow excluded rename origins into later visible paths',async()=>{
  const f=await fixture('baseline-rename');
  try{
   const session=await f.store.startSession(),hidden=await f.store.storeContent('hidden needle');
   const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await f.store.append({...base,id:'start',sequence:1,timestamp:100,kind:'session-start'},1000);
   await f.store.append({...base,id:'baseline',sequence:2,timestamp:200,kind:'workspace-baseline'},1000);
   await f.store.snapshot(session.id,2,{'private/hidden.ts':hidden},true);
   await f.store.append({...base,id:'rename',sequence:3,timestamp:300,kind:'rename',oldPath:'private/hidden.ts',path:'src/visible.ts',contentHash:hidden},1000);
   await f.store.append({...base,id:'save',sequence:4,timestamp:400,kind:'save',path:'src/visible.ts',contentHash:hidden},1000);
   await f.store.append({...base,id:'delayed-create',sequence:5,timestamp:500,kind:'create',path:'src/visible.ts',contentHash:hidden},1000);
   const reads:string[]=[],original=f.store.getContentBounded.bind(f.store);
   f.store.getContentBounded=async(hash,max)=>{reads.push(hash);return original(hash,max);};
   const page=await searchHistoricalContent(f.store,'needle',{excludePatterns:['private/**']});
   assert.deepStrictEqual(page.results,[]);assert.deepStrictEqual(reads,[]);
   assert.ok(page.limitReached.includes('provenance'));assert.equal(page.truncated,true);
  }finally{await f.close();}
 });

 it('does not read a hidden origin when a bounded tail omits its rename',async()=>{
  const f=await fixture('hidden-tail');
  try{
   const session=await f.store.startSession(),hash=await f.store.storeContent('private needle');
   const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await f.store.append({...base,id:'create',sequence:1,timestamp:1,kind:'create',path:'@abcdef123456/private',contentHash:hash},1000);
   await f.store.append({...base,id:'rename',sequence:2,timestamp:2,kind:'rename',oldPath:'@abcdef123456/private',path:'src/visible'},1000);
   await f.store.append({...base,id:'modify',sequence:3,timestamp:3,kind:'modify',path:'src/visible',contentHash:hash},1000);
   let reads=0;const read=f.store.getContentBounded.bind(f.store);f.store.getContentBounded=async(...args)=>{reads++;return read(...args);};
   const page=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:1});
   assert.deepEqual(page.results,[]);assert.equal(reads,0);assert.equal(page.truncated,true);
  }finally{await f.close();}
 });

 it('searches a visible rename at its destination without a new content notification',async()=>{
  const f=await fixture('visible-rename');
  try{
   const session=await f.store.startSession(),hash=await f.store.storeContent('visible needle');
   const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await f.store.append({...base,id:'create',sequence:1,timestamp:1,kind:'create',path:'src/old',contentHash:hash},1000);
   await f.store.append({...base,id:'rename',sequence:2,timestamp:2,kind:'rename',oldPath:'src/old',path:'src/new'},1000);
   const page=await searchHistoricalContent(f.store,'needle kind:rename',{excludePatterns:['private/**']});
   assert.deepEqual(page.results.map(result=>[result.path,result.sequence,result.contentHash]),[['src/new',2,hash]]);
  }finally{await f.close();}
 });

 it('discovers matching sessions beyond an incomplete catalog head with a bounded directory walk',async()=>{
  const f=await fixture('beyond-head');
  try{
   const old=await f.store.startSession(),head=await f.store.startSession();
   await addVersion(f.store,old.id,1,100,'beyond head needle');
   f.store.sessionsPage=async()=>({items:[head],complete:false,hasMore:false});
   const page=await searchHistoricalContent(f.store,`needle session:${old.id}`);
   assert.deepStrictEqual(page.results.map(r=>r.sessionId),[old.id]);
   assert.equal(page.truncated,false);assert.ok(!page.limitReached.includes('catalog'));
  }finally{await f.close();}
 });

 it('marks missing or invalid baseline snapshots incomplete without returning their content',async()=>{
  const f=await fixture('bad-baseline');
  try{
   const session=await f.store.startSession(),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:session.id};
   await f.store.append({...base,id:'start',sequence:1,timestamp:100,kind:'session-start'},1000);
   await f.store.append({...base,id:'baseline',sequence:2,timestamp:200,kind:'workspace-baseline'},1000);
   const missing=await searchHistoricalContent(f.store,'needle');
   assert.deepStrictEqual(missing.results,[]);assert.ok(missing.limitReached.includes('baseline'));
   await fs.writeFile(path.join(f.root,`snapshot-${session.id}-2.json`),'{"files":{"src/a.ts":"invalid"}}');
   const invalid=await searchHistoricalContent(f.store,'needle');
   assert.deepStrictEqual(invalid.results,[]);assert.ok(invalid.limitReached.includes('baseline'));
  }finally{await f.close();}
 });

 it('finds literal text in an old version after deletion and returns its exact point',async()=>{
  const f=await fixture('delete');
  try{
   const session=await f.store.startSession(),content='before cleanup\nThe vintage parser phrase lives here.\n';
   const hash=await f.store.storeContent(content);
   await f.store.append({schemaVersion:1,id:'version-one',workspaceId:'workspace',sessionId:session.id,sequence:1,timestamp:100,kind:'create',path:'src/deleted.ts',contentHash:hash},1000);
   await f.store.append({schemaVersion:1,id:'delete-file',workspaceId:'workspace',sessionId:session.id,sequence:2,timestamp:200,kind:'delete',path:'src/deleted.ts'},1000);
   const page=await searchHistoricalContent(f.store,'"vintage parser" path:src/deleted.ts',{maxSequenceSlots:10});
   assert.strictEqual(page.results.length,1);assert.strictEqual(page.results[0]?.sequence,1);assert.strictEqual(page.results[0]?.path,'src/deleted.ts');assert.match(page.results[0]!.snippet,/vintage parser/i);assert.strictEqual(page.blobsRead,1);
   assert.strictEqual(await reconstructAt(f.store,session.id,page.results[0]!.sequence,page.results[0]!.path),content);
  }finally{await f.close();}
 });

 it('searches case-insensitively and reads a repeated content hash only once',async()=>{
  const f=await fixture('dedupe');
  try{
   const session=await f.store.startSession(),hash=await f.store.storeContent('Résumé: naïve café is historical text.');
   for(const [sequence,timestamp] of [[1,100],[2,200]] as const)await f.store.append({schemaVersion:1,id:`same-${sequence}`,workspaceId:'workspace',sessionId:session.id,sequence,timestamp,kind:sequence===1?'create':'save',path:'src/one.ts',contentHash:hash},1000);
   const page=await searchHistoricalContent(f.store,'"NAÏVE CAFÉ"',{maxSequenceSlots:10});
   assert.deepStrictEqual(page.results.map(result=>result.sequence),[2,1]);assert.strictEqual(page.blobsRead,1);assert.strictEqual(page.truncated,false);
  }finally{await f.close();}
 });

 it('preserves an initial UTF-8 BOM while verifying and searching stored content',async()=>{
  const f=await fixture('bom');
  try{
   const session=await f.store.startSession(),content='\uFEFFNeedle remains after the byte-order mark.',hash=await f.store.storeContent(content),read=await f.store.getContentBounded(hash,1024);
   assert.deepStrictEqual(read,{text:content,byteLength:Buffer.byteLength(content,'utf8')});
   await f.store.append({schemaVersion:1,id:'bom-content',workspaceId:'workspace',sessionId:session.id,sequence:1,timestamp:100,kind:'create',path:'src/bom.ts',contentHash:hash},1000);
   const page=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10});assert.strictEqual(page.results.length,1);assert.match(page.results[0]!.snippet,/Needle/);
  }finally{await f.close();}
 });

 it('keeps snippet offsets aligned when Unicode lowercasing expands a character',async()=>{
  const f=await fixture('unicode-offset');
  try{
   const session=await f.store.startSession();await addVersion(f.store,session.id,1,100,'İstanbul appears before the needle term.');
   const page=await searchHistoricalContent(f.store,'NEEDLE',{maxSequenceSlots:10});
   assert.strictEqual(page.results.length,1);assert.match(page.results[0]!.snippet,/İstanbul/);assert.match(page.results[0]!.snippet,/needle/i);
  }finally{await f.close();}
 });

 it('applies exclusions before reading blobs, including a multi-root prefix',async()=>{
  const f=await fixture('exclude');
  try{
   const session=await f.store.startSession(),hash=await f.store.storeContent('customer password phrase');
   await f.store.append({schemaVersion:1,id:'excluded',workspaceId:'workspace',sessionId:session.id,sequence:1,timestamp:10,kind:'create',path:'@abcd1234efab/secrets/token.txt',contentHash:hash},1000);
   let reads=0;const original=f.store.getContentBounded.bind(f.store);f.store.getContentBounded=async(...args)=>{reads++;return original(...args);};
   const page=await searchHistoricalContent(f.store,'customer password path:secrets/token.txt',{excludePatterns:['secrets/**'],multiRootPrefixes:['abcd1234efab']});
   assert.strictEqual(reads,0);assert.deepStrictEqual(page.results,[]);assert.strictEqual(page.skippedBlobs,0);assert.strictEqual(page.truncated,false);
  }finally{await f.close();}
 });

 it('treats prefix-shaped single-root paths literally in both searches and applies exclusions',async()=>{
  const f=await fixture('exclude-prefix-collision');
  try{
   const session=await f.store.startSession(),hash=await f.store.storeContent('private customer password phrase'),storedPath='@abcd1234efab/secrets/token.txt';
   await f.store.append({schemaVersion:1,id:'single-root-prefixed-path',workspaceId:'workspace',sessionId:session.id,sequence:1,timestamp:10,kind:'create',path:storedPath,contentHash:hash},1000);
   let reads=0;const original=f.store.getContentBounded.bind(f.store);f.store.getContentBounded=async(...args)=>{reads++;return original(...args);};
   for(const search of [searchHistoricalContent,searchHistoricalContentPage]){
    const visible=await search(f.store,'customer password',{excludePatterns:['unrelated/**'],singleRoot:true});
    assert.deepStrictEqual(visible.results.map(result=>result.path),[storedPath]);
   }
   reads=0;
   const page=await searchHistoricalContent(f.store,'customer password',{excludePatterns:['@abcd1234efab/secrets/**'],singleRoot:true});
   assert.strictEqual(reads,0);assert.deepStrictEqual(page.results,[]);assert.strictEqual(page.truncated,false);
  }finally{await f.close();}
 });

 it('applies every configured exclusion before reading, including rules beyond the former limit',async()=>{
  const f=await fixture('all-exclusions');
  try{
   const session=await f.store.startSession();await addVersion(f.store,session.id,1,10,'private needle','private/hidden.ts');
   let reads=0;const original=f.store.getContentBounded.bind(f.store);f.store.getContentBounded=async(...args)=>{reads++;return original(...args);};
   const excludePatterns=[...Array.from({length:300},(_,i)=>`unused-${i}`),'private/**'];
   const page=await searchHistoricalContent(f.store,'needle',{excludePatterns});
   assert.strictEqual(reads,0);assert.deepStrictEqual(page.results,[]);
  }finally{await f.close();}
 });

 it('does not return content from a blob that fails SHA-256 verification',async()=>{
  const f=await fixture('corrupt');
  try{
   const session=await f.store.startSession(),hash=await addVersion(f.store,session.id,1,100,'needle should not survive corruption');
   await fs.writeFile(path.join(f.root,'content',hash),Buffer.from('tampered content'));
   const page=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10});
   assert.deepStrictEqual(page.results,[]);assert.strictEqual(page.blobsRead,0);assert.strictEqual(page.skippedBlobs,1);assert.strictEqual(page.truncated,true);
  }finally{await f.close();}
 });

 it('skips oversized and invalid UTF-8 blobs and marks results incomplete',async()=>{
  const f=await fixture('unreadable');
  try{
   const session=await f.store.startSession(),oversized=await addVersion(f.store,session.id,1,100,'needle in a blob larger than this limit');
   const invalidHash=await f.store.storeContent('expected UTF-8');await f.store.append({schemaVersion:1,id:'invalid-utf8',workspaceId:'workspace',sessionId:session.id,sequence:2,timestamp:200,kind:'modify',path:'src/invalid.ts',contentHash:invalidHash},1000);
   const missingHash=await addVersion(f.store,session.id,3,300,'not currently retained');await fs.unlink(path.join(f.root,'content',missingHash));
   await fs.writeFile(path.join(f.root,'content',invalidHash),Buffer.from([0xc3,0x28]));
   const tooSmall=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10,maxBlobBytes:4});
   assert.deepStrictEqual(tooSmall.results,[]);assert.strictEqual(tooSmall.skippedBlobs,3);assert.strictEqual(tooSmall.truncated,true);assert.deepStrictEqual(tooSmall.limitReached,['blob-bytes']);
   const invalid=await searchHistoricalContent(f.store,'expected',{maxSequenceSlots:10});
   assert.deepStrictEqual(invalid.results,[]);assert.strictEqual(invalid.skippedBlobs,2);assert.strictEqual(invalid.truncated,true);
   assert.ok(oversized);
  }finally{await f.close();}
 });

 it('enforces sequence, blob, byte, and result limits while retaining newest matches',async()=>{
  const f=await fixture('bounds');
  try{
   const session=await f.store.startSession();
   await addVersion(f.store,session.id,1,100,'needle first unique');
   await addVersion(f.store,session.id,2,200,'needle second unique');
   await addVersion(f.store,session.id,3,300,'needle third unique');
   const byBlob=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10,maxBlobs:1});
   assert.strictEqual(byBlob.results.length,1);assert.strictEqual(byBlob.truncated,true);assert.strictEqual(byBlob.blobsRead,1);assert.deepStrictEqual(byBlob.limitReached,['unique-blobs']);
   const byBytes=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10,maxTotalBytes:20});
   assert.strictEqual(byBytes.results.length,1);assert.strictEqual(byBytes.truncated,true);assert.ok(byBytes.bytesRead<=20);assert.deepStrictEqual(byBytes.limitReached,['total-bytes']);
   const byResult=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10,maxResults:1});
   assert.strictEqual(byResult.results.length,1);assert.strictEqual(byResult.results[0]?.sequence,3);assert.strictEqual(byResult.truncated,true);assert.deepStrictEqual(byResult.limitReached,['results']);
   const bySequence=await searchHistoricalContent(f.store,'needle',{maxSequenceSlots:1});
   assert.strictEqual(bySequence.scannedSequenceSlots,1);assert.strictEqual(bySequence.truncated,true);assert.deepStrictEqual(bySequence.limitReached,['sequence-slots']);
  }finally{await f.close();}
 });

 it('throws cancellation between blob reads without returning a partial page',async()=>{
  const f=await fixture('cancel');
  try{
   const session=await f.store.startSession();await addVersion(f.store,session.id,1,100,'needle first blob');await addVersion(f.store,session.id,2,200,'needle second blob');
   let reads=0;const original=f.store.getContentBounded.bind(f.store);f.store.getContentBounded=async(...args)=>{reads++;return original(...args);};
   await assert.rejects(searchHistoricalContent(f.store,'needle',{maxSequenceSlots:10,isCancelled:()=>reads>0}),HistorySearchCancelledError);
   assert.strictEqual(reads,1);assert.strictEqual((await f.store.events(session.id)).length,2);
  }finally{await f.close();}
 });

 it('checks cancellation immediately after an event-page read',async()=>{
  const f=await fixture('cancel-event-page');
  try{
   const session=await f.store.startSession();await addVersion(f.store,session.id,1,100,'needle is available');
   let eventPages=0;const original=f.store.eventsBetween.bind(f.store);f.store.eventsBetween=async(...args)=>{eventPages++;return original(...args);};
   await assert.rejects(searchHistoricalContent(f.store,'needle',{isCancelled:()=>eventPages>0}),HistorySearchCancelledError);
   assert.strictEqual(eventPages,1);
  }finally{await f.close();}
 });

 it('requires content terms and rejects unsupported checkpoint filters',async()=>{
  const f=await fixture('query');
  try{
   await assert.rejects(searchHistoricalContent(f.store,'path:src/a.ts'),/at least one text term/i);
   await assert.rejects(searchHistoricalContent(f.store,'needle checkpoint:release'),/checkpoint filters are not supported/i);
  }finally{await f.close();}
 });

 it('applies session filters across the complete 1,000-row catalog head',async()=>{
  const f=await fixture('session-filter-head');
  try{await f.store.acquireWriterLease();
   const sessions=[];for(let index=0;index<102;index++)sessions.push(await f.store.startSession());
   const oldest=sessions.slice().sort((a,b)=>b.startedAt-a.startedAt||(a.id<b.id?-1:a.id>b.id?1:0)).at(-1)!;
   await addVersion(f.store,oldest.id,1,Date.now(),'needle exists in the oldest indexed session');
   let catalogPage=await f.store.sessionsPage(1000);while(!catalogPage.complete)catalogPage=await f.store.sessionsPage(1000);
   const smallerPage=await f.store.sessionsPage(101);assert.strictEqual(smallerPage.complete,true);assert.strictEqual(smallerPage.hasMore,true);
   const page=await searchHistoricalContent(f.store,`needle session:${oldest.id}`);
   assert.strictEqual(page.truncated,false);assert.deepStrictEqual(page.limitReached,[]);assert.deepStrictEqual(page.results.map(result=>result.sessionId),[oldest.id]);
  }finally{await f.store.releaseWriterLease();await f.close();}
 });

 it('reports the session processing cap separately from catalog incompleteness',async()=>{
  const f=await fixture('session-limit');
  try{
   for(let index=0;index<101;index++)await f.store.startSession();
   let catalogPage=await f.store.sessionsPage(1000);while(!catalogPage.complete)catalogPage=await f.store.sessionsPage(1000);
   const page=await searchHistoricalContent(f.store,'needle');
   assert.strictEqual(page.truncated,true);assert.deepStrictEqual(page.results,[]);assert.deepStrictEqual(page.limitReached,['sessions']);
  }finally{await f.close();}
 });
});
