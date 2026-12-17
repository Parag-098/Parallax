import * as assert from 'assert';
import { measureExperimentTextChanges } from '../src/core/experimentMetrics';
import { UnsupportedWorkspaceTextError } from '../src/core/workspaceSelectiveRecovery';

describe('experiment text metrics',()=>{
  it('counts actual line and package declaration changes',async()=>{
    const before:Record<string,string>={'a.ts':'one\ntwo\n','package.json':'{"dependencies":{"a":"1","b":"1"}}'};
    const after:Record<string,string>={'a.ts':'one\nthree\n','package.json':'{"dependencies":{"a":"2","c":"1"}}'};
    const result=await measureExperimentTextChanges(Object.keys(before).map(path=>({path})),
      async path=>before[path],async path=>after[path]);
    assert.equal(result.addedLines,2);
    assert.equal(result.removedLines,2);
    assert.equal(result.dependencyChanges,3);
    assert.equal(result.incomplete,false);
  });
  it('marks oversized or invalid manifests and bounded lists as incomplete',async()=>{
    const result=await measureExperimentTextChanges([{path:'package.json'},...Array.from({length:101},(_,i)=>({path:String(i)}))],
      async path=>path==='package.json'?'invalid':'x'.repeat(70000),async()=>undefined);
    assert.equal(result.incomplete,true);
    assert.equal(result.dependencyIncomplete,true);
    assert.equal(result.inspectedFiles,1);
  });
  it('skips unsupported text while preserving integrity failures',async()=>{
    const result=await measureExperimentTextChanges([{path:'image.png'},{path:'a.ts'}],async path=>{
      if(path==='image.png')throw new UnsupportedWorkspaceTextError('binary');
      return 'before\n';
    },async()=> 'after\n');
    assert.equal(result.incomplete,true);
    assert.equal(result.inspectedFiles,1);
    await assert.rejects(measureExperimentTextChanges([{path:'a.ts'}],async()=>{throw new Error('hash changed');},
      async()=>undefined),/hash changed/);
  });
});
