import * as assert from 'assert';
import { RefreshableReadCache } from '../src/core/refreshableReadCache';

describe('Refreshable read cache',()=>{
 it('deduplicates pending reads and refreshes settled values immediately',async()=>{
  let now=0,calls=0,resolve!: (value:number)=>void;
  const cache=new RefreshableReadCache<number>(100,()=>now);
  const load=()=>{calls++;return new Promise<number>(r=>{resolve=r;});};
  const first=cache.read('workspace',false,load),pending=cache.read('workspace',true,load);
  assert.strictEqual(first,pending);await Promise.resolve();resolve(1);assert.strictEqual(await first,1);
  assert.strictEqual(await cache.read('workspace',false,load),1);
  const fresh=cache.read('workspace',true,load);await Promise.resolve();resolve(2);assert.strictEqual(await fresh,2);
  now=101;const expired=cache.read('workspace',false,load);await Promise.resolve();resolve(3);assert.strictEqual(await expired,3);
  assert.strictEqual(calls,3);
 });
 it('isolates keys and retries failed reads',async()=>{
  const cache=new RefreshableReadCache<number>(100);
  await assert.rejects(cache.read('a',false,async()=>{throw new Error('failed');}),/failed/);
  assert.strictEqual(await cache.read('a',false,async()=>1),1);
  assert.strictEqual(await cache.read('b',false,async()=>2),2);
 });
});
