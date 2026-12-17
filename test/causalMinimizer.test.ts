import * as assert from 'assert';
import { CausalOutcome, minimizeCausalChanges } from '../src/core/causalMinimizer';

describe('bounded causal change minimization',()=>{
 it('finds interacting changes and confirms each removal and the final set',async()=>{
  const calls:string[]=[];
  const result=await minimizeCausalChanges(['a','b','c','d','e'],async units=>{
   calls.push(units.join(','));
   return units.includes('a')&&units.includes('c')?'target-failure':units.includes('b')?'other-failure':'pass';
  });
  assert.strictEqual(result.status,'one-minimal');assert.deepStrictEqual(result.units,['a','c']);
  assert.strictEqual(calls.filter(key=>key==='a,c').length,4,'candidate and final confirmation each run twice');
  assert.strictEqual(calls.filter(key=>key==='a').length,2,'cached removals are not repeated');
  assert.strictEqual(calls.filter(key=>key==='c').length,2);
  assert.strictEqual(result.observations.length,calls.length);
 });

 it('handles nonmonotonic outcomes without claiming a globally smallest set',async()=>{
  const result=await minimizeCausalChanges(['a','b','c','d'],async units=>
   ['a,b,c,d','a,b','c'].includes(units.join(','))?'target-failure':'pass');
  assert.strictEqual(result.status,'one-minimal');
  assert.deepStrictEqual(result.units,['a','b']);
 });

 it('refuses minimality when a single removal is inconclusive or unstable',async()=>{
  let single=0;
  const result=await minimizeCausalChanges(['a','b'],async units=>{
   if(units.length===2)return 'target-failure';
   if(units.length===1&&units[0]==='a')return ++single===1?'pass':'target-failure';
   return 'pass';
  });
  assert.strictEqual(result.status,'inconclusive');assert.strictEqual(result.reason,'unstable');
 });

 it('checks the final reproduction again without the cache',async()=>{
  let full=0;
  const result=await minimizeCausalChanges(['a'],async units=>units.length?(++full<=2?'target-failure':'pass'):'pass');
  assert.strictEqual(result.status,'inconclusive');assert.strictEqual(result.reason,'unstable');
 });

 it('does not treat a different failure as proof that the selected test passes',async()=>{
  const result=await minimizeCausalChanges(['a','b'],async units=>units.length===2?'target-failure':units.length?'other-failure':'pass');
  assert.strictEqual(result.status,'inconclusive');assert.strictEqual(result.reason,'unknown-removal');
 });

 it('requires passing baseline and target reproduction and respects the call budget',async()=>{
  const baseline=await minimizeCausalChanges(['a'],async()=> 'other-failure');
  assert.strictEqual(baseline.reason,'baseline');
  const reproduction=await minimizeCausalChanges(['a'],async()=> 'pass');
  assert.strictEqual(reproduction.reason,'reproduction');
  const budget=await minimizeCausalChanges(['a'],async units=>units.length?'target-failure':'pass',{maxCalls:3});
  assert.strictEqual(budget.reason,'budget');assert.strictEqual(budget.observations.length,3);
 });

 it('stops on cancellation and a cooperative deadline and handles oracle failures',async()=>{
  let cancelled=false;
  const result=await minimizeCausalChanges(['a'],async(_units,shouldStop)=>{cancelled=true;assert.ok(shouldStop());return 'pass';},{isCancelled:()=>cancelled});
  assert.strictEqual(result.reason,'cancelled');
  let clock=0;
  const timed=await minimizeCausalChanges(['a'],async()=>{clock=10;return 'pass';},{now:()=>clock,maxDurationMs:5});
  assert.strictEqual(timed.reason,'deadline');
  const failure=await minimizeCausalChanges(['a'],async():Promise<CausalOutcome>=>{throw new Error('unavailable');});
  assert.strictEqual(failure.reason,'baseline');
 });

 it('rejects duplicate, unsafe, oversized IDs and invalid limits',async()=>{
  const oracle=async():Promise<CausalOutcome>=>'pass';
  for(const units of [[],['a','a'],['../secret'],Array.from({length:129},(_,i)=>String(i))])
   await assert.rejects(minimizeCausalChanges(units,oracle),/Invalid causal change IDs/);
  await assert.rejects(minimizeCausalChanges(['a'],oracle,{maxCalls:201}),/Invalid causal minimization limit/);
 });
});
