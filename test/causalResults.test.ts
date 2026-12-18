import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { CausalResultStore } from '../src/core/causalResults';
import type { RegressionInvestigation } from '../src/core/regressionInvestigation';
import { createCausalFixtureSession } from './causalSessionFixture';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { assertHistoryActivityWritable } from '../src/core/historyLinkedActivityWriter';

describe('causal result evidence storage',()=>{
  async function fixture(root:string){
    const workspaceId='a'.repeat(64),store=new CausalResultStore(root,workspaceId);
    const investigation={fingerprint:'c'.repeat(64),sessionId:await createCausalFixtureSession(root,workspaceId),
      passingRunId:randomUUID(),failingRunId:randomUUID(),changes:[]} as unknown as RegressionInvestigation;
    await store.add(investigation,{status:'inconclusive',units:[],observations:[],cleanup:'complete',reason:'budget'});
    return {workspaceId,store,investigation,report:(await store.list()).reports[0]!};
  }
  it('refuses deletion of linked reports and fails closed on unreadable memory',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-links-'));
    try{
      const {workspaceId,store,report}=await fixture(root),memory=new DevelopmentMemoryStore(root,workspaceId);
      const note=await memory.add('Linked evidence',{kind:'causal',reportId:report.id},async()=>true);
      await assert.rejects(store.remove(report.id),/referenced/);
      const reportFile=path.join(root,'causal-results-v1',report.id+'.json'),bytes=await fs.readFile(reportFile);
      await fs.writeFile(reportFile,'{broken');
      await assert.rejects(store.removeUnreadable(report.id),/referenced/);
      await memory.remove(note.id);
      const corrupt=path.join(root,'memory-v1',randomUUID()+'.json');await fs.writeFile(corrupt,'{broken');
      await assert.rejects(store.removeUnreadable(report.id),/Unreadable memory/);
      await fs.unlink(corrupt);await fs.writeFile(reportFile,bytes);await store.remove(report.id);
      assert.equal((await store.list()).reports.length,0);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('fences activity writes and staged-file cleanup during each pending history operation',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-fences-'));
    try{
      const {workspaceId,store,report,investigation}=await fixture(root);
      const staged=path.join(root,'causal-results-v1',randomUUID()+'.tmp');await fs.writeFile(staged,'staged');
      for(const marker of ['.parallax-history-import-incomplete','.parallax-history-merge-pending','.parallax-history-deletion-pending']){
        const file=path.join(root,marker);await fs.writeFile(file,'pending');
        await assert.rejects(assertHistoryActivityWritable(root,workspaceId),/History .* (?:incomplete|pending)/);
        await assert.rejects(store.remove(report.id),/History .* (?:incomplete|pending)/);
        await assert.rejects(store.add(investigation,{status:'inconclusive',units:[],observations:[],cleanup:'complete'}),/History .* (?:incomplete|pending)/);
        assert.equal(await fs.readFile(staged,'utf8'),'staged');await fs.unlink(file);
      }
      await store.remove(report.id);await assert.rejects(fs.stat(staged),{code:'ENOENT'});
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('serializes report deletion with memory publication without deadlocking',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-race-'));
    try{
      const {workspaceId,store,report}=await fixture(root),memory=new DevelopmentMemoryStore(root,workspaceId);
      let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(r=>{entered=r;});
      const gate=new Promise<void>(r=>{release=r;});let checks=0;
      const add=memory.add('Linked evidence',{kind:'causal',reportId:report.id},async()=>{
        if(++checks===2){entered();await gate;}return !!await store.get(report.id);
      });
      await ready;const removal=assert.rejects(store.remove(report.id),/referenced/);release();await add;
      await removal;assert.ok(await store.get(report.id));
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('persists bounded evidence without private cleanup paths and supports explicit removal',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-results-'));
    try{
      const workspaceId='a'.repeat(64),id='b'.repeat(64),store=new CausalResultStore(root,workspaceId);
      const investigation={schemaVersion:1,fingerprint:'c'.repeat(64),sessionId:await createCausalFixtureSession(root,workspaceId),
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
