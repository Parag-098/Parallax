import * as assert from 'assert';
import { runBaselineAttempts } from '../src/core/baselineAttempts';

describe('baseline inventory retries',()=>{
 it('stops after a stable attempt and reports exhaustion after three changes',async()=>{
  const attempts:number[]=[];
  assert.strictEqual(await runBaselineAttempts(async index=>{attempts.push(index);return index===1;}),true);
  assert.deepStrictEqual(attempts,[0,1]);
  attempts.length=0;
  assert.strictEqual(await runBaselineAttempts(async index=>{attempts.push(index);return false;}),false);
  assert.deepStrictEqual(attempts,[0,1,2]);
 });
 it('propagates failures instead of treating them as stable',async()=>{
  await assert.rejects(runBaselineAttempts(async()=>{throw new Error('inventory failed');}),/inventory failed/);
 });
});
