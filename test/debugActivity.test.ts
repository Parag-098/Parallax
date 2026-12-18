import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { DebugActivityStore, DebugObservation, validateDebugObservation } from '../src/core/debugActivity';

describe('debug activity observations',()=>{
 it('accepts only bounded, metadata-only local boundaries',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-debug-')),workspaceId='a'.repeat(64);
  const row:DebugObservation={schemaVersion:1,kind:'boundary',observationId:randomUUID(),runId:randomUUID(),
   workspaceId,sessionId:randomUUID(),phase:'started',observedAt:10};
  try{
   validateDebugObservation(row);
   for(const value of [{...row,name:'private'},{...row,phase:'running'},{...row,observedAt:-1},{...row,sessionId:'raw'},
    {...row,observedAt:8_640_000_000_000_001}])assert.throws(()=>validateDebugObservation(value));
   const store=new DebugActivityStore(root,workspaceId,{maxEntries:2});
   await store.append(row);await assert.rejects(store.append(row),/Duplicate/);
   await assert.rejects(store.append({...row,workspaceId:'b'.repeat(64)}),/another workspace/);
   await store.append({...row,observationId:randomUUID(),phase:'terminated',observedAt:20});
   await store.append({...row,observationId:randomUUID(),runId:randomUUID(),observedAt:30});
   const rows=await store.observations();assert.equal(rows.length,2);assert.equal(rows[0]?.phase,'terminated');
   assert.ok(!JSON.stringify(rows).includes('private'));
   await fs.appendFile(path.join(root,'debug-observations-v1.jsonl'),'{broken\n');
   await assert.rejects(store.observations());await assert.rejects(store.append({...row,observationId:randomUUID()}));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('refuses redirected storage and suppresses writes after authorization changes',async()=>{
  const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-debug-safety-'))),root=path.join(base,'black-box'),outside=path.join(base,'outside');
  const workspaceId='a'.repeat(64),row:DebugObservation={schemaVersion:1,kind:'boundary',observationId:randomUUID(),runId:randomUUID(),
   workspaceId,sessionId:randomUUID(),phase:'started',observedAt:10};
  try{
   await fs.mkdir(outside);await fs.symlink(outside,root,process.platform==='win32'?'junction':'dir');
   await assert.rejects(new DebugActivityStore(root,workspaceId).append(row),/Unsafe/);
   await assert.rejects(new DebugActivityStore(root,workspaceId).observations(),/Unsafe/);
   assert.deepEqual(await fs.readdir(outside),[]);await fs.unlink(root);await fs.mkdir(root);
   const lock=path.join(root,'debug-observations-v1.jsonl.lock');
   await fs.writeFile(lock,JSON.stringify({token:randomUUID(),pid:process.pid,host:os.hostname()}));
   const nativeFs=require('fs/promises') as typeof fs,originalOpen=nativeFs.open;let staged=0;
   nativeFs.open=async(...args:Parameters<typeof fs.open>)=>{if(String(args[0]).includes('debug-observations-v1.jsonl.')&&String(args[0]).endsWith('.tmp'))staged++;return originalOpen(...args);};
   try{
    let permitted=true;const pending=new DebugActivityStore(root,workspaceId).append(row,async()=>permitted);
    await new Promise(resolve=>setTimeout(resolve,100));permitted=false;await fs.unlink(lock);
    assert.equal(await pending,false);assert.equal(staged,0,'revoked data is never staged');assert.deepEqual(await fs.readdir(root),[]);
   }finally{nativeFs.open=originalOpen;}
  }finally{await fs.rm(base,{recursive:true,force:true});}
 });
});
