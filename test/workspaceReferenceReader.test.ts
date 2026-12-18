import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { reconstructWorkspaceAt } from '../src/core/reconstruct';
import { WorkspaceReferenceCancelledError, WorkspaceReferenceReader } from '../src/core/workspaceReferenceReader';
import { isWorkspaceReferenceResult } from '../src/core/workspaceReferenceProtocol';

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
 it('cancels active work and rejects new work after disposal',async()=>{
  let cancelled=false;const pending=reader.read(store,sessionId,3,()=>cancelled);cancelled=true;
  await assert.rejects(pending,WorkspaceReferenceCancelledError);
  const next=reader.read(store,sessionId,3);reader.dispose();await assert.rejects(next,WorkspaceReferenceCancelledError);
  await assert.rejects(reader.read(store,sessionId,3),WorkspaceReferenceCancelledError);
 });
 it('rejects concurrent work and malformed or unsafe results',async()=>{
  const pending=reader.read(store,sessionId,3);await assert.rejects(reader.read(store,sessionId,3),/already running/);await pending;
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
});
