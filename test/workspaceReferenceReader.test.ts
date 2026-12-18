import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { reconstructWorkspaceAt } from '../src/core/reconstruct';
import { WorkspaceReferenceCancelledError, WorkspaceReferenceReader } from '../src/core/workspaceReferenceReader';
import { isWorkspaceReferenceResult, validateWorkspaceReferenceResult } from '../src/core/workspaceReferenceProtocol';

describe('workspace reference worker',()=>{
 let root:string,store:HistoryStore,sessionId:string,reader:WorkspaceReferenceReader;
 beforeEach(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-workspace-reader-'));
  store=new HistoryStore(root,'workspace');reader=new WorkspaceReferenceReader();sessionId=(await store.startSession()).id;
  const hash=await store.storeContent('before'),base={schemaVersion:1 as const,workspaceId:'workspace',sessionId,timestamp:1};
  await store.append({...base,id:'one',sequence:1,kind:'create',path:'a.ts',contentHash:hash},100);
  await store.snapshot(sessionId,1,{'a.ts':hash},true,['omitted.bin']);
  await store.append({...base,id:'two',sequence:2,kind:'rename',oldPath:'a.ts',path:'b.ts'},100);
  await store.append({...base,id:'three',sequence:3,kind:'modify',path:'b.ts',contentHash:await store.storeContent('after')},100);
 });
 afterEach(async()=>{reader.dispose();await fs.rm(root,{recursive:true,force:true});});

 it('matches direct reconstruction and returns only references and omission metadata',async()=>{
  const expected=await reconstructWorkspaceAt(store,sessionId,3,{validateRestorePaths:true,shouldReadContent:()=>false});
  const before=(await fs.readdir(root)).sort(),result=await reader.read(store,sessionId,3);
  assert.deepEqual(new Map(result.entries),expected);assert.deepEqual(result.omittedPaths,['omitted.bin']);
  assert.equal(result.omissionsTruncated,false);assert.deepEqual((await fs.readdir(root)).sort(),before);
 });
 it('streams workspace manifests without the full reader and preserves legacy anchor metadata',async()=>{
  const expected=await reconstructWorkspaceAt(store,sessionId,3,{validateRestorePaths:true,shouldReadContent:()=>false,requireCompleteInventory:true});
  const hash=await store.storeContent('before');
  await store.snapshot(sessionId,2,{'z.ts':hash,'a.ts':hash},true,['legacy-omission.bin'],true);
  const legacyFile=path.join(root,`snapshot-${sessionId}-2.json`),legacy=JSON.parse(await fs.readFile(legacyFile,'utf8')) as {files:Record<string,string>};
  legacy.files=Object.fromEntries(Object.entries(legacy.files).reverse());await fs.writeFile(legacyFile,JSON.stringify(legacy));
  const full=await reconstructWorkspaceAt(store,sessionId,3,{validateRestorePaths:true,shouldReadContent:()=>false,requireCompleteInventory:true});
  store.snapshotCandidates=async function*(){yield* [];throw new Error('Unexpected full snapshot reader');};
  const anchors:number[][]=[];
  const projected=await reconstructWorkspaceAt(store,sessionId,3,{validateRestorePaths:true,shouldReadContent:()=>false,
   requireCompleteInventory:true,maxFiles:10,projectSnapshotPathBytes:1024,onAnchor:anchor=>{
    assert.deepEqual(anchor.omittedPaths,['legacy-omission.bin']);anchors.push([anchor.sequence,Number(anchor.omissionsTruncated)]);
   }});
  assert.deepEqual(projected,full);assert.deepEqual(anchors,[[2,1]]);assert.ok(expected.has('b.ts'));
  await assert.rejects(()=>reconstructWorkspaceAt(store,sessionId,3,{shouldReadContent:()=>false,
   requireCompleteInventory:true,maxFiles:10,projectSnapshotPathBytes:2}),/complete inventory/);
 });
 it('rejects missing complete inventories and invalid requests',async()=>{
  const other=await store.startSession();await assert.rejects(reader.read(store,other.id,0),/complete inventory/);
  await assert.rejects(reader.read(store,sessionId,-1),/Invalid/);
 });
 it('replays from a complete anchor when a newer incomplete snapshot omits files',async()=>{
  await store.snapshot(sessionId,3,{'unrelated.ts':await store.storeContent('partial')},false,['wrong-omission.ts']);
  const result=await reader.read(store,sessionId,3),expected=await reconstructWorkspaceAt(store,sessionId,3,
   {validateRestorePaths:true,shouldReadContent:()=>false,requireCompleteInventory:true});
  assert.deepEqual(new Map(result.entries),expected);assert.deepEqual([...expected.keys()],['b.ts']);
  assert.deepEqual(result.omittedPaths,['omitted.bin']);
 });
 it('enforces narrower verification limits and rejects invalid bounds',async()=>{
  await assert.rejects(reader.read(store,sessionId,3,()=>false,{maxEvents:1}),/exceeds 1 events/);
  await assert.rejects(reader.read(store,sessionId,3,()=>false,{maxSnapshotBytes:1}),/complete inventory/);
  await assert.rejects(reader.read(store,sessionId,3,()=>false,{maxFiles:100_001}),/Invalid/);
  const hash=await store.storeContent('new');await store.append({schemaVersion:1,workspaceId:'workspace',sessionId,id:'four',sequence:4,timestamp:1,kind:'create',path:'new.ts',contentHash:hash},100);
  await assert.rejects(reader.read(store,sessionId,4,()=>false,{maxFiles:1}),/limit/);
 });
 it('cancels active work and rejects new work after disposal',async()=>{
  let cancelled=false;const pending=reader.read(store,sessionId,3,()=>cancelled);cancelled=true;
  await assert.rejects(pending,WorkspaceReferenceCancelledError);
  const next=reader.read(store,sessionId,3);reader.dispose();await assert.rejects(next,WorkspaceReferenceCancelledError);
  await assert.rejects(reader.read(store,sessionId,3),WorkspaceReferenceCancelledError);
 });
 it('serializes concurrent work and cancels queued requests',async()=>{
  let cancelled=false;const first=reader.read(store,sessionId,3),queued=reader.read(store,sessionId,3,()=>cancelled);
  cancelled=true;await assert.rejects(queued,WorkspaceReferenceCancelledError);await first;
  const results=await Promise.all([reader.read(store,sessionId,3),reader.read(store,sessionId,3)]);
  assert.deepEqual(results[0],results[1]);
 });
 it('bounds the queue and rejects malformed or unsafe results',async()=>{
  let cancelled=false;const pending=Array.from({length:8},()=>reader.read(store,sessionId,3,()=>cancelled));
  const settled=Promise.allSettled(pending);await assert.rejects(reader.read(store,sessionId,3),/Too many/);
  cancelled=true;assert.ok((await settled).every(result=>result.status==='rejected'));
  const hash='a'.repeat(64),valid={entries:[['a.ts',hash]],omittedPaths:[],omissionsTruncated:false};
  assert.equal(isWorkspaceReferenceResult(valid),true);
  assert.equal(isWorkspaceReferenceResult({...valid,entries:[['../outside',hash]]}),false);
  assert.equal(isWorkspaceReferenceResult({...valid,entries:[['a.ts',hash],['a.ts',hash]]}),false);
  assert.equal(isWorkspaceReferenceResult({...valid,entries:[['a.ts','bad']]}),false);
 });
 it('reconstructs a large manifest while the host event loop remains available',async()=>{
  const hash=await store.storeContent('shared'),files:Record<string,string>={};
  for(let i=0;i<5000;i++)files[`src/file-${i}.ts`]=hash;
  await store.snapshot(sessionId,3,files,true);
  let hostResponded=false;const pending=reader.read(store,sessionId,3);
  await new Promise<void>(resolve=>setImmediate(()=>{hostResponded=true;resolve();}));
  const result=await pending;assert.equal(hostResponded,true);assert.equal(result.entries.length,5000);
  assert.ok(result.entries.every(([,value])=>value===hash));
 });
 it('yields and can cancel during response validation',async()=>{
  const hash='a'.repeat(64),result={entries:Array.from({length:20_000},(_,index)=>[`src/file-${index}.ts`,hash]),omittedPaths:[],omissionsTruncated:false};
  let cancelled=false;const validation=validateWorkspaceReferenceResult(result,()=>cancelled);
  setImmediate(()=>{cancelled=true;});assert.equal(await validation,false);
  assert.equal(await validateWorkspaceReferenceResult(result,()=>false),true);
 });
});
