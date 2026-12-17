import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { localDayBounds, summarizeDevelopmentDay } from '../src/core/dailyDevelopmentSummary';
import { HistoryStore } from '../src/core/store';
import { VerificationStore, createVerificationState } from '../src/core/verification';

describe('daily development summary',()=>{
 it('validates local calendar days',()=>{
  const {start,end}=localDayBounds('2026-12-16');
  assert.equal(new Date(start).getDate(),16);
  assert.equal(new Date(end).getDate(),17);
  assert.throws(()=>localDayBounds('2026-02-30'));
  assert.throws(()=>localDayBounds('2026-12-16T00:00:00Z'));
 });
 it('counts visible observations across sessions and links recent evidence',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-day-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId);
   const verification=new VerificationStore(path.join(root,'verification'),workspaceId);
   const contentHash=await history.storeContent('a');
   const one=await history.startSession(),two=await history.startSession(),{start,end}=localDayBounds('2026-12-16');
   for(const session of [one,two]){
    const common={schemaVersion:1 as const,workspaceId,sessionId:session.id};
    await history.append({...common,id:randomUUID(),sequence:1,timestamp:start,kind:'session-start'},1000);
    await history.append({...common,id:randomUUID(),sequence:2,timestamp:start+1,kind:'modify',path:'src/a.ts',contentHash},1000);
    await history.append({...common,id:randomUUID(),sequence:3,timestamp:start+2,kind:'rename',oldPath:'private/a.ts',path:'src/b.ts'},1000);
    await history.append({...common,id:randomUUID(),sequence:4,timestamp:end,kind:'save',path:'src/a.ts'},1000);
   }
   const state=createVerificationState({},true,0),runId=randomUUID();
   await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:one.id,profileId:'test',startedAt:start,before:state});
   await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'test',endedAt:start+1,
    durationMs:1,result:'passed',exitCode:0,after:state,stateRelation:'exact'});
   const summary=await summarizeDevelopmentDay(history,verification,'2026-12-16',()=>false,name=>!name.startsWith('private/'));
   assert.equal(summary.counts.modify,2);assert.equal(summary.counts.rename,0);assert.equal(summary.counts.save,0);
   assert.equal(summary.verificationCounts['passed-same-endpoints'],1);assert.equal(summary.recent.length,2);
   assert.equal(summary.incomplete,true);
   await assert.rejects(summarizeDevelopmentDay(history,verification,'2026-12-16',()=>true),/cancelled/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
