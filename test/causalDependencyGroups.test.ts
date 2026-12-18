import * as assert from 'assert';
import { causalDependencyGroups } from '../src/core/causalDependencyGroups';
import { RegressionChange } from '../src/core/regressionInvestigation';
import { minimizeCausalChanges } from '../src/core/causalMinimizer';

describe('causal dependency hints',()=>{
 const changes=['pkg/a.py','pkg/b.py','pkg/c.py','other.txt'].map((path,i)=>
   ({id:String(i),path,kind:'modified'} as RegressionChange));
 const units=changes.map(change=>({id:change.id,changeId:change.id}));
 it('groups relative and absolute imports across endpoint versions',async()=>{
   const sources=new Map([['0',['from . import b']],['1',['import pkg.c']],['2',['']]]);
   assert.deepEqual(await causalDependencyGroups(changes,units,sources),[['0','1','2']]);
 });
 it('recognizes multiline imports and ignores import-like strings and comments',async()=>{
   const sources=new Map([['0',["# import pkg.c\ntext = '''\nimport pkg.c\n'''\nfrom . import (\n b as alias,\n)\n"]],['1',['']],['2',['']]]);
   assert.deepEqual(await causalDependencyGroups(changes,units,sources),[['0','1']]);
 });
 it('skips ambiguous modules and invalid source',async()=>{
   const ambiguous=[...changes,{id:'4',path:'pkg/b/__init__.py',kind:'modified'} as RegressionChange];
   const all=ambiguous.map(change=>({id:change.id,changeId:change.id}));
   assert.deepEqual(await causalDependencyGroups(ambiguous,all,new Map([['0',['from . import b']],['2',['def (']]])),[]);
 });
 it('yields to cancellation between source parses',async()=>{
   let cancelled=false;
   setImmediate(()=>{cancelled=true;});
   assert.deepEqual(await causalDependencyGroups(changes,units,new Map([['0',['from . import b']],['1',['import pkg.c']]]),()=>cancelled),[]);
   assert.equal(cancelled,true);
 });
 it('does not make dependency groups indivisible',async()=>{
   const result=await minimizeCausalChanges(['0','1','2','3'],async ids=>
     ids.includes('0')&&ids.includes('2')?'target-failure':'pass',
     {dependencyGroups:[['0','1','2']]});
   assert.equal(result.status,'one-minimal');
   assert.deepEqual(result.units,['0','2']);
 });
 it('rejects duplicate and unknown grouping hints',async()=>{
   await assert.rejects(minimizeCausalChanges(['0','1'],async()=> 'pass',
     {dependencyGroups:[['0'],['0']]}),/dependency groups/);
   await assert.rejects(minimizeCausalChanges(['0','1'],async()=> 'pass',
     {dependencyGroups:[['2']]}),/dependency groups/);
 });
});
