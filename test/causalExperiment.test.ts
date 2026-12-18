import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { describeRegressionExperiment, materializeCausalCandidate, readCausalManifest } from '../src/core/causalExperiment';
import { assertCausalEndpointProvenance } from '../src/core/causalProvenance';
import { LinuxExperimentProvider } from '../src/core/linuxExperiment';
import { RegressionInvestigation } from '../src/core/regressionInvestigation';
import { HistoryStore } from '../src/core/store';
import { createVerificationState } from '../src/core/verification';

describe('causal experiment controls',()=>{
  const investigation=(a:string,b:string):RegressionInvestigation=>({
    schemaVersion:1,fingerprint:'a'.repeat(64),sessionId:'session',profileId:'unit',
    passingRunId:'good',failingRunId:'bad',passingSequence:2,failingSequence:3,profileMatch:'same',excludedChanges:0,
    changes:[{id:'change',path:'src/a.py',kind:'modified',beforeHash:a,afterHash:b}],
  });
  it('binds the exact test, profile and budget and rejects alternate commands',()=>{
    const provider=new LinuxExperimentProvider({helperPath:path.join(os.tmpdir(),'helper.py'),
      cgroupPath:'/sys/fs/cgroup/delegated',limits:{diskBytes:16*1024*1024,memoryBytes:128*1024*1024,tasks:32,timeoutMs:10000,maxRuns:20}});
    const target={testId:'test_module.Case.test_value',category:'assertion' as const,
      profile:{id:'unit',label:'Unit',program:'/usr/bin/python3',args:['-m','unittest','test_module.Case.test_value'],cwd:'.',timeoutMs:10000}};
    const options={maxCalls:20,maxDurationMs:60000},inv=investigation('a'.repeat(64),'b'.repeat(64));
    const confirmation=describeRegressionExperiment(inv,provider,target,options);
    assert.match(confirmation,/^[a-f0-9]{64}$/);
    assert.notEqual(confirmation,describeRegressionExperiment(inv,provider,{...target,category:'error'},options));
    assert.notEqual(confirmation,describeRegressionExperiment(inv,provider,target,{...options,maxCalls:10}));
    assert.throws(()=>describeRegressionExperiment(inv,provider,{...target,profile:{...target.profile,program:'sh'}},options));
    assert.throws(()=>describeRegressionExperiment({...inv,excludedChanges:1},provider,target,options));
  });
  it('requires the matching pytest profile and validates its node ID',()=>{
    const provider=new LinuxExperimentProvider({helperPath:path.join(os.tmpdir(),'helper.py'),
      cgroupPath:'/sys/fs/cgroup/delegated',limits:{diskBytes:16*1024*1024,memoryBytes:128*1024*1024,tasks:32,timeoutMs:10000,maxRuns:20}});
    const testId='tests/test_example.py::TestGroup::test_value';
    const target={testId,framework:'pytest' as const,category:'assertion' as const,
      profile:{id:'unit',label:'Pytest',program:'/usr/bin/python3',args:['-m','pytest',testId],cwd:'.',timeoutMs:10000}};
    const inv=investigation('a'.repeat(64),'b'.repeat(64)),options={maxCalls:20,maxDurationMs:60000};
    assert.match(describeRegressionExperiment(inv,provider,target,options),/^[a-f0-9]{64}$/);
    assert.throws(()=>describeRegressionExperiment(inv,provider,{...target,framework:'unittest'},options));
    assert.throws(()=>describeRegressionExperiment(inv,provider,{...target,testId:'../test.py::test_value'},options));
    assert.throws(()=>describeRegressionExperiment(inv,provider,{...target,profile:{...target.profile,args:['-m','pytest','-q',testId]}},options));
  });
  it('binds doctest selection to the exact configured command',()=>{
    const provider=new LinuxExperimentProvider({helperPath:path.join(os.tmpdir(),'helper.py'),
      cgroupPath:'/sys/fs/cgroup/delegated',limits:{diskBytes:16*1024*1024,memoryBytes:128*1024*1024,tasks:32,timeoutMs:10000,maxRuns:20}});
    const target={testId:'example.py',framework:'doctest' as const,category:'assertion' as const,
      profile:{id:'unit',label:'Doctest',program:'/usr/bin/python3',args:['-m','doctest','example.py'],cwd:'.',timeoutMs:10000}};
    const inv=investigation('a'.repeat(64),'b'.repeat(64)),options={maxCalls:20,maxDurationMs:60000};
    assert.match(describeRegressionExperiment(inv,provider,target,options),/^[a-f0-9]{64}$/);
    const nestedId='pkg/sub/example.py';
    assert.match(describeRegressionExperiment(inv,provider,{...target,testId:nestedId,
      profile:{...target.profile,args:['-m','doctest',nestedId]}},options),/^[a-f0-9]{64}$/);
    assert.throws(()=>describeRegressionExperiment(inv,provider,{...target,profile:{...target.profile,args:['-m','doctest','-v','example.py']}},options));
    assert.throws(()=>describeRegressionExperiment(inv,provider,{...target,testId:'../example.py',
      profile:{...target.profile,args:['-m','doctest','../example.py']}},options));
  });
  it('copies only selected changes and verifies source hashes',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-test-'));
    try{
      const good=path.join(root,'good'),bad=path.join(root,'bad'),a=hashContent('good'),b=hashContent('bad');
      await fs.mkdir(path.join(good,'src'),{recursive:true});await fs.mkdir(path.join(bad,'src'),{recursive:true});
      await fs.writeFile(path.join(good,'src','a.py'),'good');await fs.writeFile(path.join(bad,'src','a.py'),'bad');
      const inv=investigation(a,b),before={'src/a.py':a},after={'src/a.py':b};
      for(const selected of [[],['change']]){
        const candidate=await materializeCausalCandidate(good,bad,before,after,inv,selected);
        try{assert.equal(await fs.readFile(path.join(candidate.root,'src','a.py'),'utf8'),selected.length?'bad':'good');}
        finally{await candidate.dispose();}
      }
      await fs.writeFile(path.join(bad,'src','a.py'),'tampered');
      await assert.rejects(materializeCausalCandidate(good,bad,before,after,inv,['change']),/integrity/);
      await assert.rejects(readCausalManifest(bad,createVerificationState(after,true,0).fingerprint),/fingerprint/);
      await assert.rejects(materializeCausalCandidate(good,bad,before,after,inv,['unknown']),/selection/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('rejects excluded rename lineage even after a later edit',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-provenance-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const a=await store.storeContent('private'),b=await store.storeContent('edited');
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
      await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
      await store.snapshot(session.id,2,{'private/a.py':a},true);
      await store.append({...common,id:'rename',sequence:3,kind:'rename',oldPath:'private/a.py',path:'src/a.py'},1000);
      await store.append({...common,id:'edit',sequence:4,kind:'modify',path:'src/a.py',contentHash:b},1000);
      await store.snapshot(session.id,4,{'src/a.py':b},true);
      await assert.rejects(assertCausalEndpointProvenance(store,session.id,4,
        createVerificationState({'src/a.py':b},true,0),['private/**']),/excluded/);
      await assertCausalEndpointProvenance(store,session.id,4,createVerificationState({'src/a.py':b},true,0),[]);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('does not establish causal lineage from metadata content or hashless edits',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-metadata-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const a=await store.storeContent('a'),b=await store.storeContent('b');
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
      await store.append({...common,id:'base',sequence:2,kind:'workspace-baseline'},1000);
      await store.snapshot(session.id,2,{'src/a.py':a,'private/b.py':b},true);
      await store.append({...common,id:'metadata',sequence:3,kind:'checkpoint',path:'src/a.py',contentHash:b},1000);
      await assert.rejects(assertCausalEndpointProvenance(store,session.id,3,
        createVerificationState({'src/a.py':b},true,0),['private/**']),/excluded|match/);
      await store.append({...common,id:'unknown',sequence:4,kind:'modify',path:'src/a.py'},1000);
      await assert.rejects(assertCausalEndpointProvenance(store,session.id,4,
        createVerificationState({'src/a.py':a},true,0),['private/**']),/unavailable/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
