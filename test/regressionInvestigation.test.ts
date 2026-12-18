import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { buildRegressionInvestigation } from '../src/core/regressionInvestigation';
import { verificationProfileFingerprint } from '../src/core/verificationExecution';

describe('regression investigation',()=>{
  async function fixture(relative='src/a.ts'){
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-investigation-')),workspaceId=hashContent('investigation');
    const history=new HistoryStore(root,workspaceId),session=await history.startSession();
    const old=await history.storeContent('old'),next=await history.storeContent('new');
    await history.append({schemaVersion:1,id:'baseline',workspaceId,sessionId:session.id,sequence:1,timestamp:1,kind:'workspace-baseline'},100);
    await history.snapshot(session.id,1,{[relative]:old},true);
    await history.append({schemaVersion:1,id:'change',workspaceId,sessionId:session.id,sequence:2,timestamp:2,kind:'modify',path:relative,contentHash:next},100);
    const verification=new VerificationStore(path.join(root,'verification'),workspaceId);
    const add=async(sequence:number,hash:string,result:'passed'|'failed',time:number,profileId='tests')=>{
      const runId=randomUUID(),state=createVerificationState({[relative]:hash},true,0);
      const profileFingerprint=verificationProfileFingerprint({id:profileId,label:'Tests',program:'/usr/bin/python3',args:['-m','unittest','test_example.Case.test_one'],cwd:'.',timeoutMs:1000});
      await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:session.id,profileId,...(profileFingerprint?{profileFingerprint}:{}),startedAt:time,before:state});
      await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId,endedAt:time+1,durationMs:1,result,
        exitCode:result==='passed'?0:1,after:state,stateRelation:'exact'});
      const link={schemaVersion:1 as const,kind:'endpoint-link' as const,runId,workspaceId,sessionId:session.id,sequence,rootCount:1,fingerprint:state.fingerprint,linkedAt:time};
      await verification.appendHistoryLink({...link,phase:'before'});await verification.appendHistoryLink({...link,phase:'after'});
      return runId;
    };
    await add(1,old,'passed',10);const failed=await add(2,next,'failed',20);
    return{root,history,verification,failed,old,next};
  }
  it('investigates a literal @hex directory in a verified single-root workspace',async()=>{
    const relative='@012345abcdef/nested/file.py',f=await fixture(relative);
    try{
      const result=await buildRegressionInvestigation(f.history,f.verification,f.failed,[]);
      assert.deepEqual(result.changes.map(c=>[c.path,c.kind,c.beforeHash,c.afterHash]),[[relative,'modified',f.old,f.next]]);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
  it('links matching verified states and reports observed changes with stable identities',async()=>{
    const f=await fixture();
    try{
      const result=await buildRegressionInvestigation(f.history,f.verification,f.failed,[]);
      assert.equal(result.profileMatch,'same');
      assert.equal(result.passingSequence,1);assert.equal(result.failingSequence,2);
      assert.deepEqual(result.changes.map(c=>[c.path,c.kind,c.beforeHash,c.afterHash]),[['src/a.ts','modified',f.old,f.next]]);
      assert.equal((await buildRegressionInvestigation(f.history,f.verification,f.failed,[])).fingerprint,result.fingerprint);
      const hidden=await buildRegressionInvestigation(f.history,f.verification,f.failed,['src/**']);
      assert.deepEqual(hidden.changes,[]);assert.equal(hidden.excludedChanges,1);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
  it('rejects missing runs and reconstructed states that do not match verification',async()=>{
    const f=await fixture();
    try{
      await assert.rejects(buildRegressionInvestigation(f.history,f.verification,randomUUID(),[]),/failed verification/);
      await f.history.snapshot((await f.history.getSession((await f.history.sessionsPage(1)).items[0]!.id))!.id,2,{'src/a.ts':f.old},true);
      await assert.rejects(buildRegressionInvestigation(f.history,f.verification,f.failed,[]),/does not match/);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
});
