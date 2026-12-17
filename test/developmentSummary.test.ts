import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { VerificationStore } from '../src/core/verification';
import { summarizeDevelopmentSession } from '../src/core/developmentSummary';

describe('development session summary',()=>{
 it('counts visible observations separately and respects cancellation and workspace identity',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-summary-'));
  try{
   const id=hashContent('summary'),history=new HistoryStore(root,id),session=await history.startSession();
   const verification=new VerificationStore(path.join(root,'verification'),id);
   const common={schemaVersion:1 as const,workspaceId:id,sessionId:session.id,timestamp:100};
   await history.append({...common,id:'one',sequence:1,kind:'create',path:'src/a.ts'},100);
   await history.append({...common,id:'two',sequence:2,kind:'save',path:'src/a.ts'},100);
   await history.append({...common,id:'three',sequence:3,kind:'modify',path:'private/b.ts'},100);
   await history.append({...common,id:'four',sequence:4,kind:'checkpoint',name:'Working'},100);
   const result=await summarizeDevelopmentSession(history,verification,session.id,()=>false,name=>!name.startsWith('private/'));
   assert.deepEqual(result.eventCounts,{created:1,modified:0,saved:1,deleted:0,renamed:0,checkpoints:1});
   assert.deepEqual(result.checkpoints,[{sequence:4,name:'Working'}]);assert.equal(result.incomplete,true);
   await assert.rejects(summarizeDevelopmentSession(history,verification,session.id,()=>true),/cancelled/);
   await assert.rejects(summarizeDevelopmentSession(history,new VerificationStore(root,hashContent('other')),session.id),/different workspaces/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
