import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { CausalResultStore } from '../src/core/causalResults';
import type { RegressionInvestigation } from '../src/core/regressionInvestigation';

describe('causal result evidence storage',()=>{
  it('persists bounded evidence without private cleanup paths and supports explicit removal',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-results-'));
    try{
      const workspaceId='a'.repeat(64),id='b'.repeat(64),store=new CausalResultStore(root,workspaceId);
      const investigation={schemaVersion:1,fingerprint:'c'.repeat(64),sessionId:randomUUID(),
        passingRunId:randomUUID(),failingRunId:randomUUID(),profileId:'tests',profileMatch:'same',
        passingSequence:2,failingSequence:3,changes:[{id}],excludedChanges:0} as RegressionInvestigation;
      await store.add(investigation,{status:'one-minimal',units:[id],observations:[
        {units:[],outcome:'pass'},{units:[],outcome:'pass'},
        {units:[id],outcome:'target-failure'},{units:[id],outcome:'target-failure'}],
        cleanup:'incomplete',cleanupPath:'/private/path'});
      const {reports}=await store.list();
      assert.equal(reports.length,1);
      assert.equal(reports[0]!.result.cleanupPath,undefined);
      assert.deepStrictEqual(reports[0]!.result.units,[id]);
      await assert.rejects(store.remove('../escape'),/Invalid/);
      await store.remove(reports[0]!.id);
      assert.equal((await store.list()).reports.length,0);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('rejects invalid evidence before writing it',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-invalid-'));
    try{
      const store=new CausalResultStore(root,'a'.repeat(64));
      const investigation={fingerprint:'b'.repeat(64),sessionId:'session',passingRunId:'pass',failingRunId:'fail',changes:[]} as unknown as RegressionInvestigation;
      await assert.rejects(store.add(investigation,{status:'one-minimal',units:['../bad'],observations:[],cleanup:'complete'}),/unknown change/);
      await assert.rejects(store.add(investigation,{status:'one-minimal',units:[],observations:[],cleanup:'complete'}),/minimality/);
      assert.equal((await store.list()).reports.length,0);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('deletes only confirmed invalid reports through the unreadable path',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-corrupt-'));
    try{
      const store=new CausalResultStore(root,'a'.repeat(64));
      const id=randomUUID(),directory=path.join(root,'causal-results-v1');
      await fs.mkdir(directory);
      await fs.writeFile(path.join(directory,id+'.json'),'{broken');
      assert.deepStrictEqual((await store.list()).unreadableIds,[id]);
      await store.removeUnreadable(id);
      assert.equal((await store.list()).unavailable,0);
      await assert.rejects(store.removeUnreadable(id),/ENOENT/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
