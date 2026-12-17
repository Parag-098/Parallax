import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { HistoryStore } from '../src/core/store';
import {
  EXPERIMENT_WORKSPACE_MARKER, ExperimentWorkspaceManager,
  isManagedExperimentWorkspaceRoot, readManagedExperimentWorkspaceMarker, validExperimentName,
} from '../src/core/experimentWorkspaces';

async function fixture(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-universes-test-'));
  const workspaceId=hashContent('workspace'),history=new HistoryStore(path.join(root,'history'),workspaceId);
  const session=await history.startSession(),hash=await history.storeContent('print("historical")\r\n');
  const files={'src/main.py':hash},state=createVerificationState(files,true,0);
  const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
  await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
  await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
  await history.snapshot(session.id,2,files,true);
  const verification=new VerificationStore(path.join(root,'verification'),workspaceId),runId=randomUUID();
  await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:session.id,
    profileId:'unit',startedAt:1,before:state});
  await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'unit',
    endedAt:2,durationMs:1,result:'passed',exitCode:0,after:state,stateRelation:'exact'});
  const link={schemaVersion:1 as const,kind:'endpoint-link' as const,runId,workspaceId,
    sessionId:session.id,sequence:2,rootCount:1,fingerprint:state.fingerprint,linkedAt:1};
  await verification.appendHistoryLink({...link,phase:'before'});
  await verification.appendHistoryLink({...link,phase:'after'});
  const storage=path.join(root,'storage'),manager=new ExperimentWorkspaceManager(storage);
  return {root,storage,manager,history,verification,runId};
}

describe('managed experiment workspaces',()=>{
  it('compares file-to-directory transitions and cancels scans',async()=>{
    const f=await fixture();
    try{
      const a=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      const b=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      await fs.writeFile(path.join(a.root,'entry'),'text');
      await fs.mkdir(path.join(b.root,'entry'));
      await fs.writeFile(path.join(b.root,'entry','child.ts'),'child');
      const comparison=await f.manager.compareBetween(a.id,b.id,()=>true);
      assert.deepStrictEqual(comparison.counts,{added:1,modified:0,removed:1});
      assert.equal(await f.manager.readComparedFile(b.id,'entry',undefined),undefined);
      assert.equal(await f.manager.readComparedFile(a.id,'entry/child.ts',undefined),undefined);
      await assert.rejects(f.manager.compareBetween(a.id,b.id,()=>true,()=>true),/cancelled/);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
  it('compares independently changed copies from the same endpoint',async()=>{
    const f=await fixture();
    try{
      const first=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      const second=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      await fs.writeFile(path.join(first.root,'src','main.py'),'first');
      await fs.writeFile(path.join(second.root,'src','main.py'),'second');
      await fs.writeFile(path.join(second.root,'added.py'),'added');
      const comparison=await f.manager.compareBetween(first.id,second.id,name=>name!=='private.py');
      assert.deepStrictEqual(comparison.counts,{added:1,modified:1,removed:0});
      const changed=comparison.changes.find(item=>item.path==='src/main.py')!;
      assert.equal(await f.manager.readComparedFile(first.id,changed.path,changed.baseHash),'first');
      assert.equal(await f.manager.readComparedFile(second.id,changed.path,changed.experimentHash),'second');
      await assert.rejects(f.manager.compareBetween(first.id,first.id,()=>true),/different/);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
  it('compares visible changes against the creation endpoint and revalidates selected files',async()=>{
    const f=await fixture();
    try{
      assert.equal(validExperimentName('../bad'),false);
      const copy=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[],name:'Trial A'});
      assert.equal((await f.manager.open(copy.id)).name,'Trial A');
      await fs.writeFile(path.join(copy.root,'src','main.py'),'edited');
      await fs.writeFile(path.join(copy.root,'new.py'),'new');
      await fs.writeFile(path.join(copy.root,'private.py'),'private');
      const comparison=await f.manager.compare(copy.id,name=>name!=='private.py');
      assert.deepStrictEqual(comparison.counts,{added:1,modified:1,removed:0});
      const change=comparison.changes.find(item=>item.path==='src/main.py')!;
      assert.equal(await f.manager.readComparedFile(copy.id,change.path,change.experimentHash),'edited');
      await fs.writeFile(path.join(copy.root,'src','main.py'),'changed again');
      await assert.rejects(f.manager.readComparedFile(copy.id,change.path,change.experimentHash),/changed/);
      await fs.unlink(path.join(copy.root,'src','main.py'));
      const removed=await f.manager.compare(copy.id,name=>name!=='private.py');
      assert.equal(removed.counts.removed,1);
      assert.equal(await f.manager.readComparedFile(copy.id,'src/main.py',undefined),undefined);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
  it('creates independent verified copies and requires a fresh cleanup preview',async()=>{
    const f=await fixture();
    try{
      const first=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      const second=await f.manager.create(f.history,f.verification,f.runId,'before',{excludePatterns:[]});
      assert.notEqual(first.root,second.root);
      assert.equal((await f.manager.list()).length,2);
      assert.equal((await f.manager.open(first.id)).root,first.root);
      assert.equal(await fs.readFile(path.join(first.root,'src','main.py'),'utf8'),'print("historical")\r\n');
      assert.ok(isManagedExperimentWorkspaceRoot(path.join(first.root,'src'),f.storage));
      assert.ok(!isManagedExperimentWorkspaceRoot(path.join(f.root,'active'),f.storage));
      assert.equal((await readManagedExperimentWorkspaceMarker(first.root,f.storage))?.id,first.id);
      const original=await f.manager.previewCleanup(first.id);
      await fs.writeFile(path.join(first.root,'src','main.py'),'edited');
      await fs.writeFile(path.join(first.root,'notes.txt'),'new');
      await assert.rejects(f.manager.cleanup(first.id,original.confirmation),/changed/);
      const preview=await f.manager.previewCleanup(first.id);
      assert.equal(preview.modified,1);assert.equal(preview.added,1);assert.equal(preview.removed,0);
      assert.equal(await fs.readFile(path.join(second.root,'src','main.py'),'utf8'),'print("historical")\r\n');
      await f.manager.cleanup(first.id,preview.confirmation);
      assert.equal(await fs.access(first.root).then(()=>true,()=>false),false);
      assert.equal((await f.manager.list()).length,1);
      await f.manager.cleanup(second.id,(await f.manager.previewCleanup(second.id)).confirmation);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('refuses unowned paths, invalid markers and changed source exclusions',async()=>{
    const f=await fixture();
    try{
      await assert.rejects(f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:['src/**']}),/excluded/);
      await assert.rejects(f.manager.open('../active'),/Invalid/);
      const copy=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      assert.equal((await f.manager.setArchived(copy.id,true)).status,'archived');
      await assert.rejects(f.manager.open(copy.id),/not ready/);
      assert.equal((await f.manager.setArchived(copy.id,false)).status,'ready');
      const marker=path.join(copy.root,EXPERIMENT_WORKSPACE_MARKER),contents=await fs.readFile(marker,'utf8');
      const preview=await f.manager.previewCleanup(copy.id);
      await fs.writeFile(marker,'{}');
      assert.equal(await readManagedExperimentWorkspaceMarker(copy.root,f.storage),undefined);
      assert.ok(isManagedExperimentWorkspaceRoot(copy.root,f.storage),'recording stays disabled if a marker is edited');
      await assert.rejects(f.manager.cleanup(copy.id,preview.confirmation),/ownership/);
      assert.equal(await fs.access(copy.root).then(()=>true,()=>false),true);
      await fs.writeFile(marker,contents);
      await f.manager.cleanup(copy.id,(await f.manager.previewCleanup(copy.id)).confirmation);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('does not traverse symbolic links during cleanup preview',async function(){
    const f=await fixture();
    try{
      const copy=await f.manager.create(f.history,f.verification,f.runId,'after',{excludePatterns:[]});
      const external=path.join(f.root,'outside.txt'),link=path.join(copy.root,'link');
      await fs.writeFile(external,'outside');
      try{await fs.symlink(external,link,'file');}
      catch(error){if(['EPERM','EACCES'].includes((error as NodeJS.ErrnoException).code??''))return;throw error;}
      await assert.rejects(f.manager.previewCleanup(copy.id),/symbolic link/);
      assert.equal(await fs.readFile(external,'utf8'),'outside');
      await fs.unlink(link);
      await f.manager.cleanup(copy.id,(await f.manager.previewCleanup(copy.id)).confirmation);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
});
