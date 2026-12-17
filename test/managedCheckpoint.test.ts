import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { hashContent } from '../src/core/content';
import { manageRecordedCheckpoint } from '../src/core/managedCheckpoint';

describe('offline checkpoint management',()=>{
 it('requires a matching preview and preserves recorded events',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-checkpoint-'));
  try{
   const workspaceId=hashContent('checkpoint-workspace'),store=new HistoryStore(root,workspaceId);
   const session=await store.startSession();
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]};
   const request={sessionId:session.id,sequence:2,name:'Working state'};
   const preview=await manageRecordedCheckpoint(config,request);
   assert.equal(preview.checkpointId,undefined);
   await assert.rejects(manageRecordedCheckpoint(config,request,'wrong'),/confirmation/);
   await assert.rejects(manageRecordedCheckpoint(config,{...request,name:'different'},preview.confirmation),/confirmation/);
   await assert.rejects(manageRecordedCheckpoint(config,{...request,sequence:3}),/unavailable/);
   const result=await manageRecordedCheckpoint(config,request,preview.confirmation);
   assert.ok(result.checkpointId);
   assert.equal((await store.getCheckpoint(result.checkpointId!))?.sequence,2);
   assert.equal((await store.eventPage(session.id)).length,2);
   await assert.rejects(fs.access(path.join(root,'recorder.lock')),{code:'ENOENT'});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
