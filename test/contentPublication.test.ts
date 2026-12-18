import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';

describe('content publication validation',()=>{
 it('cancels snapshot validation and publication when policy changes',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-publish-cancel-'));
  const store=new HistoryStore(root,'workspace');
  try{
   await store.acquireWriterLease();
   const session=await store.startSession(),hash=await store.storeContent('snapshot content');
   for(const [sequence,limit] of [[1,4],[2,6]] as const){
    let checks=0;
    await assert.rejects(store.snapshot(session.id,sequence,{'a.ts':hash},false,[],false,()=>++checks<limit),/Snapshot publication cancelled/);
    await assert.rejects(fs.access(path.join(root,`snapshot-${session.id}-${sequence}.json`)),{code:'ENOENT'});
   }
   assert.strictEqual((await fs.readdir(root)).some(name=>name.endsWith('.tmp')),false);
  }finally{await store.releaseWriterLease();await fs.rm(root,{recursive:true,force:true});}
 });
 it('rehashes on each publication even when file timestamps are unchanged',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-publish-'));
  const store=new HistoryStore(root,'workspace'),nativeFs=require('fs/promises') as typeof fs,open=nativeFs.open;
  try{
   await store.acquireWriterLease();
   const session=await store.startSession(),hash=await store.storeContent('same');
   const file=path.join(root,'content',hash);let reads=0;
   nativeFs.open=async (...args:Parameters<typeof fs.open>)=>{
    if(String(args[0])===file)reads++;
    return open(...args);
   };
   const event={schemaVersion:1 as const,id:'first',workspaceId:'workspace',sessionId:session.id,
    sequence:1,timestamp:1,kind:'create' as const,path:'a.ts',contentHash:hash};
   await store.append(event,100);await store.append({...event,id:'second',sequence:2},100);
   assert.equal(reads,2);
   await fs.unlink(file);
   await assert.rejects(store.append({...event,id:'third',sequence:3,contentHash:undefined,previousHash:hash},100),/Referenced content is missing/);
  }finally{nativeFs.open=open;await store.releaseWriterLease();await fs.rm(root,{recursive:true,force:true});}
 });
 it('does not reject a supported manifest merely for having over 100,000 distinct references',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-publish-manifest-'));
  try{
   const store=new HistoryStore(root,'workspace'),session=await store.startSession();
   const files=Object.fromEntries(Array.from({length:100001},(_,i)=>[
    'file-'+String(i).padStart(6,'0')+'.ts',String(i+1).padStart(64,'0')]));
   await assert.rejects(store.snapshot(session.id,1,files),/Referenced content is missing/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
