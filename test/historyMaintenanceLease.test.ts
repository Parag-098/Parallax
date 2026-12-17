import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { withExclusiveHistoryMaintenance } from '../src/core/historyMaintenanceLease';

describe('exclusive history maintenance lease',()=>{
 let root:string;
 beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-maintenance-'));});
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});

 it('excludes recording and legacy unleased mutations until released',async()=>{
  const recording=new HistoryStore(root,'workspace'),legacy=new HistoryStore(root,'workspace');
  await withExclusiveHistoryMaintenance(root,'workspace',async check=>{
   await check();
   await assert.rejects(recording.acquireWriterLease(),/Another Parallax window/);
   await assert.rejects(legacy.storeContent('concurrent'),/Another Parallax window/);
   await assert.rejects(legacy.startSession(),/Another Parallax window/);
  });
  await recording.acquireWriterLease();await recording.storeContent('after');await recording.releaseWriterLease();
  assert.ok(await legacy.startSession());
 });

 it('refuses maintenance while recording and releases on errors or cancellation',async()=>{
  const writer=new HistoryStore(root,'workspace');await writer.acquireWriterLease();
  await assert.rejects(withExclusiveHistoryMaintenance(root,'workspace',async()=>undefined),/Another Parallax window/);
  await writer.releaseWriterLease();
  await assert.rejects(withExclusiveHistoryMaintenance(root,'workspace',async()=>{throw new Error('failure');}),/failure/);
  let cancelled=false;
  await assert.rejects(withExclusiveHistoryMaintenance(root,'workspace',async check=>{
   cancelled=true;await check();
  },()=>cancelled),/cancelled/);
  await writer.acquireWriterLease();await writer.releaseWriterLease();
 });

 it('detects a replaced lock and preserves the replacement',async()=>{
  const lock=path.join(root,'recorder.lock');
  await assert.rejects(withExclusiveHistoryMaintenance(root,'workspace',async check=>{
   await fs.writeFile(lock,JSON.stringify({token:'replacement'}));await check();
  }),/ownership changed/);
  assert.equal(JSON.parse(await fs.readFile(lock,'utf8')).token,'replacement');
 });

 it('rejects noncanonical paths and cancellation before acquiring',async()=>{
  await assert.rejects(withExclusiveHistoryMaintenance('relative','workspace',async()=>undefined),/location/);
  await assert.rejects(withExclusiveHistoryMaintenance(root,'workspace',async()=>undefined,()=>true),/cancelled/);
  await assert.rejects(fs.access(path.join(root,'recorder.lock')));
 });

 it('closes and removes exclusively created lock files after a write failure',async()=>{
  const implementation=require('fs/promises') as typeof fs;
  const original=implementation.open,lock=path.join(root,'recorder.lock');
  let closed=0,fail=lock;
  implementation.open=(async(...args:Parameters<typeof original>)=>{
   const handle=await original(...args);
   if(String(args[0])!==fail)return handle;
   return {stat:()=>handle.stat({bigint:true}),writeFile:async()=>{throw new Error('injected lock write failure');},
    close:async()=>{closed++;await handle.close();}} as unknown as fs.FileHandle;
  }) as typeof original;
  const store=new HistoryStore(root,'workspace');
  try{
   await assert.rejects(store.acquireWriterLease(),/injected/);
   await assert.rejects(fs.access(lock),{code:'ENOENT'});
   await fs.writeFile(lock,JSON.stringify({token:'stale',pid:2147483647,host:os.hostname(),heartbeat:1}));
   fail=lock+'.reclaim';
   await assert.rejects(store.acquireWriterLease(),/injected/);
   await assert.rejects(fs.access(fail),{code:'ENOENT'});
   assert.equal(closed,2);
  }finally{implementation.open=original;await store.releaseWriterLease();}
  await store.acquireWriterLease();await store.releaseWriterLease();
 });
});
