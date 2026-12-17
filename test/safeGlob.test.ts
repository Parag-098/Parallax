import * as assert from 'assert';
import { globRegex, isExcluded } from '../src/core/excludes';
import { compileSafeGlob } from '../src/core/safeGlob';

describe('bounded exclusion globs',()=>{
 it('matches the existing glob syntax on small patterns and paths',()=>{
  let seed=17;
  const random=(alphabet:string,length:number):string=>{
   let result='';for(let i=0;i<length;i++){seed=(seed*1664525+1013904223)>>>0;result+=alphabet[seed%alphabet.length];}return result;
  };
  for(let i=0;i<5000;i++){
   const pattern=random('ab/*?',1+i%7),value=random('ab/',i%9);
   assert.strictEqual(compileSafeGlob(pattern)(value),globRegex(pattern).test(value),JSON.stringify({pattern,value}));
  }
 });
 it('bounds adversarial wildcard work and fails closed',()=>{
  const pattern='*'+'a'.repeat(510)+'b*',value='a'.repeat(4090)+'c';
  assert.strictEqual(compileSafeGlob(pattern)(value,{remaining:1000}),true);
  assert.strictEqual(isExcluded(value,[pattern]),true);
 });
});
