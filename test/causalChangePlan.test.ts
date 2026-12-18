import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { applyCausalHunks, assertCausalPlanInvestigation, CausalChangePlan, createCausalRecoveryTarget, deriveCausalHunks } from '../src/core/causalChangePlan';
import { materializeCausalCandidate } from '../src/core/causalExperiment';
import { CausalResultStore } from '../src/core/causalResults';
import { RegressionChange, RegressionInvestigation } from '../src/core/regressionInvestigation';
import { createCausalFixtureSession } from './causalSessionFixture';

describe('causal text change units', () => {
  const before = ['first = 1', ...Array.from({length:12}, (_,i) => 'stable_' + i), 'last = 1', ''].join('\n');
  const after = before.replace('first = 1', 'first = 2').replace('last = 1', 'last = 2');
  const change:RegressionChange = {id:hashContent('change'), path:'src/test.py', kind:'modified',
    beforeHash:hashContent(before),afterHash:hashContent(after)};
  const investigation:RegressionInvestigation = {schemaVersion:1,fingerprint:hashContent('investigation'),
    sessionId:'session',profileId:'profile',profileMatch:'same',passingRunId:'pass',failingRunId:'fail',
    passingSequence:1,failingSequence:2,changes:[change],excludedChanges:0};

  async function plan():Promise<CausalChangePlan> {
    const units=await deriveCausalHunks(change,before,after);
    return {schemaVersion:1,mode:'hunk',investigationFingerprint:investigation.fingerprint,units,
      fingerprint:hashContent(JSON.stringify([1,'hunk',investigation.fingerprint,units]))};
  }

  it('builds stable independently applicable hunks and reverse recovery targets',async()=>{
    const p=await plan();assertCausalPlanInvestigation(p,investigation);
    assert.equal(p.units.length,2);
    assert.deepEqual(await deriveCausalHunks(change,before,after),p.units);
    const first=p.units[0]!.id,partial=before.replace('first = 1','first = 2');
    assert.equal((await applyCausalHunks(change,Buffer.from(before),Buffer.from(after),p.units,new Set([first]))).toString(),partial);
    const target=await createCausalRecoveryTarget(change,p.units,new Set([first]),Buffer.from(before),Buffer.from(after));
    assert.equal(target.base,after);
    assert.equal(target.desired,before.replace('last = 1','last = 2'));
    await assert.rejects(applyCausalHunks(change,Buffer.from(before+'x'),Buffer.from(after),p.units,new Set([first])),/endpoints/);
    await assert.rejects(createCausalRecoveryTarget(change,p.units,new Set(['unknown']),Buffer.from(before),Buffer.from(after)),/selection/);
    await assert.rejects(applyCausalHunks(change,Buffer.from(before),Buffer.from(after),p.units.slice(1),new Set()),/plan changed/);
    assert.throws(()=>assertCausalPlanInvestigation({...p,fingerprint:hashContent('wrong')},investigation),/fingerprint/);
  });

  it('keeps added and removed files as whole-file recovery targets',async()=>{
    const text=Buffer.from('value = 1\n'),id=hashContent('added'),path='a.py';
    const added:RegressionChange={id,path,kind:'added',afterHash:hashContent(text.toString())};
    const unit={id,changeId:id,path,kind:'file' as const,label:path+' (whole file)'};
    assert.deepEqual(await createCausalRecoveryTarget(added,[unit],new Set([id]),undefined,text),
      {base:text.toString(),desired:undefined});
    const removed:RegressionChange={id,path,kind:'removed',beforeHash:hashContent(text.toString())};
    assert.deepEqual(await createCausalRecoveryTarget(removed,[unit],new Set([id]),text,undefined),
      {base:undefined,desired:text.toString()});
    await assert.rejects(createCausalRecoveryTarget(added,[unit],new Set([id]),undefined,Buffer.from('changed')),/endpoint/);
  });

  it('materializes partial candidates only from verified copies',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-hunks-'));
    try{
      const good=path.join(root,'good'),bad=path.join(root,'bad'),p=await plan();
      await fs.mkdir(path.join(good,'src'),{recursive:true});await fs.mkdir(path.join(bad,'src'),{recursive:true});
      await fs.writeFile(path.join(good,'src','test.py'),before);await fs.writeFile(path.join(bad,'src','test.py'),after);
      const candidate=await materializeCausalCandidate(good,bad,{'src/test.py':change.beforeHash!},
        {'src/test.py':change.afterHash!},investigation,[p.units[0]!.id],()=>false,p);
      try{assert.equal(await fs.readFile(path.join(candidate.root,'src','test.py'),'utf8'),before.replace('first = 1','first = 2'));}
      finally{await candidate.dispose();}
      await fs.writeFile(path.join(bad,'src','test.py'),'tampered');
      await assert.rejects(materializeCausalCandidate(good,bad,{'src/test.py':change.beforeHash!},
        {'src/test.py':change.afterHash!},investigation,[p.units[0]!.id],()=>false,p),/integrity/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });

  it('persists and validates hunk evidence without source text',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-plan-report-'));
    try{
      const p=await plan(),store=new CausalResultStore(root,hashContent('workspace')),id=p.units[0]!.id;
      const linked={...investigation,sessionId:await createCausalFixtureSession(root,hashContent('workspace'))};
      await store.add(linked,{status:'one-minimal',units:[id],cleanup:'complete',observations:[
        {units:[],outcome:'pass'},{units:[],outcome:'pass'},
        {units:[id],outcome:'target-failure'},{units:[id],outcome:'target-failure'}]},p);
      const {reports}=await store.list();assert.equal(reports[0]!.schemaVersion,2);
      assert.deepEqual(reports[0]!.unitPlan,p);
      await assert.rejects(store.add(linked,{status:'inconclusive',units:[hashContent('unknown')],cleanup:'complete',observations:[]},p),/unknown change/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
