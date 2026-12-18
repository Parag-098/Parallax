import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { PreviewTrackingStore } from '../src/core/previewTrackingStore';

describe('preview tracking store',()=>{
 let root:string;
 beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-preview-tracking-'));});
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('migrates once and shares updates between independent windows',async()=>{
  const first=new PreviewTrackingStore(root),second=new PreviewTrackingStore(root);
  const initial=await first.read({root:'legacy'});
  assert.deepStrictEqual(initial.value,{root:'legacy'});
  const cleared=await second.compareAndSet(initial.revision,null);
  assert.strictEqual((await first.read({root:'stale legacy'})).value,null);
  const next=await first.compareAndSet(cleared.revision,{root:'new'});
  assert.deepStrictEqual((await second.read(undefined)).value,{root:'new'});
  await assert.rejects(second.compareAndSet(initial.revision,null),/changed in another window/);
  assert.strictEqual((await first.read(undefined)).revision,next.revision);
 });
 it('allows only one concurrent update for the same revision',async()=>{
  const stores=[new PreviewTrackingStore(root),new PreviewTrackingStore(root)],state=await stores[0]!.read(undefined);
  const results=await Promise.allSettled(stores.map((store,index)=>store.compareAndSet(state.revision,{index})));
  assert.strictEqual(results.filter(result=>result.status==='fulfilled').length,1);
  assert.strictEqual(results.filter(result=>result.status==='rejected').length,1);
 });
 it('fails closed on corrupt state',async()=>{
  const store=new PreviewTrackingStore(root);
  await store.read(undefined);await fs.writeFile(path.join(root,'lkw-preview-v1.json'),'{}');
  await assert.rejects(store.read(undefined),/Invalid preview tracking state/);
 });
 it('coordinates through a trusted directory alias',async()=>{
  const target=path.join(root,'storage'),alias=path.join(root,'alias');
  await fs.mkdir(target);
  await fs.symlink(target,alias,process.platform==='win32'?'junction':'dir');
  const first=new PreviewTrackingStore(alias),second=new PreviewTrackingStore(target);
  const state=await first.read({root:'legacy'});
  assert.strictEqual((await second.read(undefined)).revision,state.revision);
  const updated=await second.compareAndSet(state.revision,null);
  assert.strictEqual((await first.read(undefined)).revision,updated.revision);
 });
});
